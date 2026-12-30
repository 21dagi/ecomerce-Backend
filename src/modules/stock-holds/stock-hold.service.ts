import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { writeAudit } from '../../common/audit/write-audit.js';
import { AppError } from '../../common/errors/app-error.js';
import { describeError } from '../../common/errors/describe-error.js';
import { ErrorCode } from '../../common/errors/error-codes.js';
import type { Transaction } from '../../database/database.client.js';
import { retryOnDeadlock } from '../../database/retry-on-deadlock.js';
import {
  InventoryService,
  type StockWriteMeta,
} from '../inventory/inventory.service.js';
import {
  type CartStockLine,
  type CheckoutHoldRow,
  StockHoldRepository,
} from './stock-hold.repository.js';
import {
  holdDeadline,
  inLockOrder,
  isExpired,
  planHold,
  secondsLeft,
  stockKey,
  type StockLine,
} from './stock-hold.rules.js';
import type {
  CheckoutHold,
  HoldResult,
  OrderHoldLine,
  StockShortage,
} from './stock-hold.types.js';

const ADMIN_LIST_LIMIT = 500;

/**
 * Keeps stock for a buyer from the click on "Checkout" or "Buy now" until the
 * order is confirmed or the time ends. Rules: docs/product/10-stock-holds.md.
 *
 * Every change locks the customer, then the products by id, and only then
 * reads. So the numbers cannot move between the check and the write.
 */
@Injectable()
export class StockHoldService {
  private readonly logger = new Logger(StockHoldService.name);

  constructor(
    private readonly holds: StockHoldRepository,
    private readonly inventory: InventoryService,
  ) {}

  /** An order with several categories gets the shortest of their times. */
  async paymentMinutes(
    productIds: string[],
    tx?: Transaction,
  ): Promise<number> {
    return Math.min(...(await this.holds.paymentMinutes(productIds, tx)));
  }

  async get(customerId: string): Promise<HoldResult> {
    return { hold: await this.view(customerId) };
  }

  /**
   * Holds every selected cart item, or only the "Buy now" item, or nothing.
   * Safe to call again: it only takes or gives back the difference and keeps
   * the running deadline.
   */
  async begin(
    customerId: string,
    options: { acceptAvailable: boolean; buyNow?: StockLine },
  ): Promise<HoldResult> {
    const { buyNow } = options;
    const changed = await this.run(async (tx, changed) => {
      await this.requireAllowed(tx, customerId);
      const now = new Date();
      const held = await this.lockAndFree(
        tx,
        {
          customerId,
          products: buyNow
            ? [buyNow.productId]
            : await this.holds.cartProductIds(tx, customerId),
          now,
          freeOwn: true,
        },
        changed,
      );
      let lines = buyNow
        ? await this.holds.buyNowLines(tx, buyNow)
        : await this.holds.cartLines(tx, customerId);
      if (buyNow && lines.length === 0) {
        throw new AppError(
          ErrorCode.NOT_FOUND,
          HttpStatus.NOT_FOUND,
          'That product is not available.',
        );
      }
      const shortages = await this.findShortages(tx, customerId, lines, held);
      if (shortages.length > 0) {
        if (!options.acceptAvailable) throw stockShort(shortages);
        lines = await this.lowerCart(tx, lines, shortages);
      }

      const { holdMinutes } = await this.holds.limits(tx);
      const minutes =
        holdMinutes ??
        (await this.paymentMinutes(
          lines.map((line) => line.productId),
          tx,
        ));
      const expiresAt = holdDeadline(held, minutes, now);
      const plan = planHold(lines, held);
      for (const { held: row, quantity } of plan.giveBack) {
        await this.holds.giveBack(tx, row, quantity);
        changed.add(row.productId);
      }
      for (const { line, held: row, quantity } of plan.take) {
        await this.reserve(tx, customerId, line, quantity);
        changed.add(line.productId);
        if (row) await this.holds.setQuantity(tx, row.id, line.quantity);
        else {
          await this.holds.insert(tx, {
            customerId,
            productId: line.productId,
            variantId: line.variantId,
            quantity: line.quantity,
            expiresAt,
          });
        }
      }
      await this.holds.markBuyNow(tx, customerId, buyNow !== undefined);
    });
    this.inventory.announce(changed);
    return this.get(customerId);
  }

  /** The customer gives up, or staff free the units. Returns the units freed. */
  async release(customerId: string, staff?: StockWriteMeta): Promise<number> {
    let units = 0;
    const changed = await this.run(async (tx, changed) => {
      units = 0;
      await this.holds.lockCustomer(tx, customerId);
      for (const row of await this.lockHeld(tx, customerId)) {
        await this.holds.giveBack(tx, row, row.quantity);
        changed.add(row.productId);
        units += row.quantity;
      }
      if (staff && units > 0) {
        await writeAudit(tx, {
          staffUserId: staff.staffUserId,
          action: 'stock_hold.release',
          entity: 'customer',
          entityId: customerId,
          after: { units },
          ip: staff.ip,
        });
      }
    });
    this.inventory.announce(changed);
    return units;
  }

  /**
   * Removing, lowering or unselecting a cart line frees those units at once. It
   * never takes more: that only happens at checkout. A failure is left to the
   * deadline. Units held for "Buy now" have nothing to do with the cart.
   */
  async trimToCart(customerId: string): Promise<void> {
    if ((await this.holds.listForCustomer(customerId)).length === 0) return;
    try {
      const changed = await this.run(async (tx, changed) => {
        await this.holds.lockCustomer(tx, customerId);
        const held = await this.lockHeld(tx, customerId);
        if (held.some((row) => row.buyNow)) return;
        const lines = await this.holds.cartLines(tx, customerId);
        for (const { held: row, quantity } of planHold(lines, held).giveBack) {
          await this.holds.giveBack(tx, row, quantity);
          changed.add(row.productId);
        }
      });
      this.inventory.announce(changed);
    } catch (error) {
      this.logger.warn(
        `Could not trim the hold of ${customerId}: ${describeError(error)}`,
      );
    }
  }

  /** Units this customer holds, by `stockKey`. They count as available to them. */
  async heldByCustomer(customerId: string): Promise<Map<string, number>> {
    const rows = await this.holds.listForCustomer(customerId);
    return new Map(rows.map((row) => [stockKey(row), row.quantity]));
  }

  /**
   * First step of placing an order, before any other lock. Refuses a blocked
   * customer and one with too many unfinished orders.
   */
  async requireAllowed(tx: Transaction, customerId: string): Promise<void> {
    const customer = await this.holds.lockCustomer(tx, customerId);
    if (!customer) {
      throw new AppError(
        ErrorCode.AUTH_REQUIRED,
        HttpStatus.UNAUTHORIZED,
        'Please sign in to continue.',
      );
    }
    if (customer.blocked) {
      throw new AppError(
        ErrorCode.CUSTOMER_BLOCKED,
        HttpStatus.FORBIDDEN,
        'This account cannot place orders.',
      );
    }
    const { maxUnpaidOrders } = await this.holds.limits(tx);
    const open = await this.holds.countUnpaidOrders(tx, customerId);
    if (open >= maxUnpaidOrders) {
      throw new AppError(
        ErrorCode.UNPAID_ORDER_LIMIT,
        HttpStatus.CONFLICT,
        `You have ${open} unfinished ${open === 1 ? 'order' : 'orders'}. Pay for or cancel one before you order more.`,
        { openOrders: open, limit: maxUnpaidOrders },
      );
    }
  }

  /**
   * Turns the checkout hold into the order's hold in the order's transaction.
   * Units that were not held, because the hold ended, are taken now if they
   * are still free. Returns the products to announce after commit.
   */
  async takeForOrder(
    tx: Transaction,
    input: {
      customerId: string | null;
      /** False for a guest order: its customer row was only matched by phone. */
      ownsHolds: boolean;
      orderId: string;
      expiresAt: Date;
      lines: OrderHoldLine[];
    },
  ): Promise<Set<string>> {
    const changed = new Set<string>();
    const { customerId, orderId, expiresAt, lines } = input;
    const holder = input.ownsHolds ? customerId : null;
    const held = await this.lockAndFree(
      tx,
      {
        customerId: holder,
        products: lines.map((line) => line.productId),
        now: new Date(),
        // Confirming a moment after the end still works if nobody was faster.
        freeOwn: false,
      },
      changed,
    );
    const shortages = await this.findShortages(
      tx,
      holder,
      lines.map((line) => ({ ...line, sellable: true })),
      held,
    );
    if (shortages.length > 0) throw stockShort(shortages);

    const plan = planHold(lines, held);
    for (const { held: row, quantity } of plan.giveBack) {
      await this.holds.giveBack(tx, row, quantity);
      changed.add(row.productId);
    }
    for (const { line, held: row, quantity } of plan.take) {
      await this.reserve(tx, customerId, line, quantity);
      changed.add(line.productId);
      if (row) await this.holds.setQuantity(tx, row.id, line.quantity);
    }
    const heldByKey = new Map(held.map((row) => [stockKey(row), row]));
    for (const line of lines) {
      const row = heldByKey.get(stockKey(line));
      const { orderItemId } = line;
      if (row) {
        await this.holds.moveToOrder(tx, row.id, {
          orderId,
          orderItemId,
          expiresAt,
        });
      } else {
        await this.holds.insert(tx, {
          customerId,
          orderId,
          orderItemId,
          productId: line.productId,
          variantId: line.variantId,
          quantity: line.quantity,
          expiresAt,
        });
      }
    }
    return changed;
  }

  /** Frees every checkout hold whose time is over. One customer at a time. */
  async sweepExpired(limit = 200): Promise<number> {
    let freed = 0;
    for (const customerId of await this.holds.customersWithExpiredHolds(
      limit,
    )) {
      try {
        const changed = await this.run(async (tx, changed) => {
          await this.holds.lockCustomer(tx, customerId);
          const now = new Date();
          for (const row of await this.lockHeld(tx, customerId)) {
            if (!isExpired(row, now)) continue;
            await this.holds.giveBack(tx, row, row.quantity);
            changed.add(row.productId);
          }
        });
        if (changed.size > 0) freed += 1;
        this.inventory.announce(changed);
      } catch (error) {
        // The next sweep tries again.
        this.logger.warn(
          `Could not free the hold of ${customerId}: ${describeError(error)}`,
        );
      }
    }
    return freed;
  }

  /** Safety net: the reserved counter must equal the sum of the holds. */
  async reconcile(): Promise<number> {
    let repaired = 0;
    for (const item of await this.holds.findDrift()) {
      const fixed = await this.holds.transaction(async (tx) => {
        await this.holds.lockProducts(tx, [item.productId]);
        return this.holds.repairReserved(tx, item);
      });
      if (!fixed) continue;
      repaired += 1;
      this.logger.warn(
        `Reserved stock of ${stockKey(item)} was ${fixed.before}, holds say ${fixed.after}. Repaired.`,
      );
      this.inventory.announce([item.productId]);
    }
    return repaired;
  }

  async listActive() {
    const rows = await this.holds.listActive(ADMIN_LIST_LIMIT);
    const now = new Date();
    return {
      items: rows.map((row) => ({
        ...row,
        stage: row.orderNumber ? ('order' as const) : ('checkout' as const),
        heldSince: row.heldSince.toISOString(),
        expiresAt: row.expiresAt?.toISOString() ?? null,
        secondsLeft: row.expiresAt ? secondsLeft(row.expiresAt, now) : null,
      })),
    };
  }

  private async view(customerId: string): Promise<CheckoutHold | null> {
    const now = new Date();
    const rows = await this.holds.listForCustomer(customerId);
    const deadline = rows[0]?.expiresAt;
    if (!deadline || isExpired(rows[0]!, now)) return null;
    return {
      expiresAt: deadline.toISOString(),
      secondsLeft: secondsLeft(deadline, now),
      buyNow: rows[0]!.buyNow
        ? {
            productId: rows[0]!.productId,
            variantId: rows[0]!.variantId,
            quantity: rows[0]!.quantity,
          }
        : null,
      items: await this.holds.describe(customerId),
    };
  }

  /** Runs in one transaction and collects the products whose stock moved. */
  private run(
    work: (tx: Transaction, changed: Set<string>) => Promise<void>,
  ): Promise<Set<string>> {
    return retryOnDeadlock(() =>
      this.holds.transaction(async (tx) => {
        const changed = new Set<string>();
        await work(tx, changed);
        return changed;
      }),
    );
  }

  private async lockHeld(tx: Transaction, customerId: string) {
    const before = await this.holds.ofCustomer(tx, customerId);
    await this.holds.lockProducts(
      tx,
      before.map((row) => row.productId),
    );
    return inLockOrder(await this.holds.ofCustomer(tx, customerId));
  }

  /**
   * Locks the wanted and the held products, then frees holds whose time is
   * over, so a buyer never waits for the sweep. Returns the customer's holds.
   */
  private async lockAndFree(
    tx: Transaction,
    input: {
      customerId: string | null;
      products: string[];
      now: Date;
      freeOwn: boolean;
    },
    changed: Set<string>,
  ): Promise<CheckoutHoldRow[]> {
    const { customerId, now, freeOwn } = input;
    const before = customerId
      ? await this.holds.ofCustomer(tx, customerId)
      : [];
    const products = [...input.products, ...before.map((row) => row.productId)];
    if (products.length === 0) return [];
    await this.holds.lockProducts(tx, products);
    const ended = await this.holds.expiredForProducts(tx, products, now);
    for (const row of inLockOrder(ended)) {
      if (row.customerId === customerId && !freeOwn) continue;
      await this.holds.giveBack(tx, row, row.quantity);
      changed.add(row.productId);
    }
    if (!customerId) return [];
    return this.holds.ofCustomer(tx, customerId);
  }

  private async findShortages(
    tx: Transaction,
    customerId: string | null,
    lines: Omit<CartStockLine, 'cartItemId'>[],
    held: CheckoutHoldRow[],
  ): Promise<StockShortage[]> {
    const own = new Map(held.map((row) => [stockKey(row), row.quantity]));
    const shortages: StockShortage[] = [];
    for (const line of inLockOrder(lines)) {
      if (line.sellable && line.allowBackorder) continue;
      const mine = own.get(stockKey(line)) ?? 0;
      const available = line.sellable
        ? (await this.holds.freeUnits(tx, line)) + mine
        : 0;
      if (available >= line.quantity) continue;
      const elsewhere = line.sellable
        ? await this.holds.heldElsewhere(tx, customerId, line)
        : { others: 0, returnsAt: null, yourOrder: null };
      shortages.push({
        productId: line.productId,
        variantId: line.variantId,
        name: line.name,
        requestedQty: line.quantity,
        availableQty: available,
        gone: !line.sellable,
        heldByOthers: elsewhere.others > 0,
        mayReturnAt: elsewhere.returnsAt?.toISOString() ?? null,
        yourOrderNumber: elsewhere.yourOrder,
      });
    }
    return shortages;
  }

  private async lowerCart(
    tx: Transaction,
    lines: CartStockLine[],
    shortages: StockShortage[],
  ): Promise<CartStockLine[]> {
    const left = new Map(
      shortages.map((item) => [stockKey(item), item.availableQty]),
    );
    const kept: CartStockLine[] = [];
    for (const line of lines) {
      const quantity = left.get(stockKey(line)) ?? line.quantity;
      if (line.cartItemId && quantity !== line.quantity) {
        await this.holds.setCartQuantity(tx, line.cartItemId, quantity);
      }
      if (quantity > 0) kept.push({ ...line, quantity });
    }
    return kept;
  }

  /** The conditional update stays the last word, even though the row is locked. */
  private async reserve(
    tx: Transaction,
    customerId: string | null,
    line: OrderHoldLine | CartStockLine,
    quantity: number,
  ) {
    const reserved = await this.inventory.reserve(tx, {
      productId: line.productId,
      variantId: line.variantId,
      quantity,
      allowBackorder: line.allowBackorder,
    });
    if (reserved) return;
    this.logger.warn(
      `Reserve lost for ${stockKey(line)}, customer ${customerId ?? 'guest'}`,
    );
    throw stockShort([
      {
        productId: line.productId,
        variantId: line.variantId,
        name: line.name,
        requestedQty: line.quantity,
        availableQty: await this.holds.freeUnits(tx, line),
        gone: false,
        heldByOthers: false,
        mayReturnAt: null,
        yourOrderNumber: null,
      },
    ]);
  }
}

function stockShort(items: StockShortage[]): AppError {
  const first = items[0]!;
  const message =
    items.length > 1
      ? 'Some items are not available in that quantity.'
      : first.availableQty > 0
        ? `Only ${first.availableQty} ${first.availableQty === 1 ? 'unit' : 'units'} of ${first.name} left.`
        : `${first.name} is not available right now.`;
  return new AppError(
    ErrorCode.STOCK_UNAVAILABLE,
    HttpStatus.CONFLICT,
    message,
    {
      availableQty: first.availableQty,
      productId: first.productId,
      items,
    },
  );
}
