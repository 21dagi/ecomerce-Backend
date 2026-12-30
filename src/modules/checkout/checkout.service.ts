import { randomUUID } from 'node:crypto';
import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import type { NodeRequest, NodeResponse } from '@nestjs/platform-node';
import { AppError } from '../../common/errors/app-error.js';
import { describeError } from '../../common/errors/describe-error.js';
import { ErrorCode } from '../../common/errors/error-codes.js';
import {
  addMoney,
  compareMoney,
  subtractMoney,
  toMoney,
} from '../../common/money/etb.js';
import { normalizeEtPhone } from '../../common/phone/normalize-et-phone.js';
import { retryOnDeadlock } from '../../database/retry-on-deadlock.js';
import type { orders, payments } from '../../database/schema/index.js';
import type { CartOwner } from '../cart/cart.types.js';
import { CartService } from '../cart/cart.service.js';
import { DestinationService } from '../delivery/destination.service.js';
import { InventoryService } from '../inventory/inventory.service.js';
import { DiscountsService } from '../marketing/discounts.service.js';
import { PaymentsService } from '../payments/payments.service.js';
import { StockHoldService } from '../stock-holds/stock-hold.service.js';
import { CheckoutIdempotency } from './checkout.idempotency.js';
import { CheckoutRepository } from './checkout.repository.js';
import { isChapaGatewayMethod } from '../payments/gateway-method.js';
import {
  paymentDeadline,
  paymentSessionState,
} from '../payments/payment-session.js';
import type { CheckoutBody } from './dto/checkout.body.js';
import type { CheckoutLine, CheckoutResult } from './checkout.types.js';

type PlacedOrder = {
  order: typeof orders.$inferSelect;
  payment: typeof payments.$inferSelect;
};

@Injectable()
export class CheckoutService {
  private readonly logger = new Logger(CheckoutService.name);

  constructor(
    private readonly carts: CartService,
    private readonly checkout: CheckoutRepository,
    private readonly destinations: DestinationService,
    private readonly discounts: DiscountsService,
    private readonly inventory: InventoryService,
    private readonly holds: StockHoldService,
    private readonly payments: PaymentsService,
    private readonly idempotency: CheckoutIdempotency,
  ) {}

  async place(
    request: NodeRequest,
    response: NodeResponse,
    body: CheckoutBody,
    idempotencyKey: string | undefined,
  ): Promise<CheckoutResult> {
    const key = requireIdempotencyKey(idempotencyKey);
    const cached = await this.idempotency.get(key);
    if (cached) return cached;

    const existing = await this.checkout.findPaymentByIdempotency(key);
    if (existing) {
      const result = await this.finishExisting(existing, body, key);
      return result;
    }

    const locked = await this.idempotency.acquire(key);
    if (!locked) {
      await sleep(150);
      const again = await this.idempotency.get(key);
      if (again) return again;
      throw new AppError(
        ErrorCode.CONFLICT,
        HttpStatus.CONFLICT,
        'This checkout is already being placed. Try again.',
      );
    }

    try {
      const owner = await this.carts.resolveOwner(request, response);
      if (!owner) {
        throw new AppError(
          ErrorCode.BAD_REQUEST,
          HttpStatus.BAD_REQUEST,
          'Your cart is empty.',
        );
      }

      const { lineIds, ...placed } = await retryOnDeadlock(() =>
        this.placeOnce(owner, body, key),
      );
      // The order owns these items now. Keeping them in the cart until payment
      // would let the customer order and hold the same units twice.
      if (!body.buyNow) {
        await this.carts.removeOrderedFromGuest(owner, lineIds);
      }
      if (owner.kind === 'customer') {
        await this.rememberPhone(owner.customerId, placed.order.phone);
      }
      const result = await this.finishPlaced(placed, body);
      await this.idempotency.save(key, result);
      return result;
    } finally {
      await this.idempotency.release(key);
    }
  }

  /** Fills an empty profile only. It must never fail an order that is placed. */
  private async rememberPhone(customerId: string, phone: string) {
    try {
      await this.checkout.fillEmptyPhone(customerId, phone);
    } catch (error) {
      this.logger.warn(`Phone was not saved: ${describeError(error)}`);
    }
  }

  /** The same request again: answer with the order it already created. */
  private async finishExisting(
    existing: NonNullable<
      Awaited<ReturnType<CheckoutRepository['findPaymentByIdempotency']>>
    >,
    body: CheckoutBody,
    key: string,
  ): Promise<CheckoutResult> {
    const result = await this.finishPlaced(existing, body);
    await this.idempotency.save(key, result);
    return result;
  }

  /**
   * Runs after the order is committed. Chapa is only called when the request
   * named a gateway method, and its failure never undoes the order: the
   * customer can pay from the order until the deadline.
   */
  private async finishPlaced(
    placed: PlacedOrder,
    body: CheckoutBody,
  ): Promise<CheckoutResult> {
    const { order, payment } = placed;
    let checkoutUrl = payment.checkoutUrl ?? '';
    if (
      !checkoutUrl &&
      body.paymentMethod &&
      isChapaGatewayMethod(body.paymentMethod) &&
      paymentSessionState(order) === 'payable'
    ) {
      try {
        const customer = order.customerId
          ? await this.checkout.findCustomerById(order.customerId)
          : null;
        checkoutUrl = await this.payments.startCheckout({
          paymentId: payment.id,
          orderId: order.id,
          orderNumber: order.orderNumber,
          txRef: payment.txRef,
          amountEtb: order.totalEtb,
          name: order.customerName,
          phone: order.phone,
          email: customer?.email,
        });
      } catch (error) {
        this.logger.warn(
          `Chapa did not open for ${order.orderNumber}: ${describeError(error)}`,
        );
      }
    }
    return {
      orderNumber: order.orderNumber,
      txRef: payment.txRef,
      checkoutUrl,
      totalEtb: order.totalEtb,
      paymentStatus: order.paymentStatus,
      paymentMethod: order.paymentMethod,
      paymentTiming: order.paymentTiming,
      ...paymentDeadline(order),
    };
  }

  private async placeOnce(
    owner: CartOwner,
    body: CheckoutBody,
    key: string,
  ): Promise<PlacedOrder & { lineIds: string[] }> {
    const timing =
      body.paymentTiming ?? (body.paymentMethod === 'COD' ? 'post' : 'pre');
    const method = timing === 'post' ? 'COD' : (body.paymentMethod ?? 'CHAPA');
    const phone = normalizeEtPhone(body.phone);
    if (!phone) {
      throw new AppError(
        ErrorCode.VALIDATION_FAILED,
        HttpStatus.BAD_REQUEST,
        'Use an Ethiopian mobile, for example 0911234567.',
      );
    }

    const destination = await this.destinations.resolve(body);
    if (timing === 'post' && !destination.codAllowed) {
      throw new AppError(
        ErrorCode.BAD_REQUEST,
        HttpStatus.BAD_REQUEST,
        'Pay on delivery is not available there. Choose to pay before delivery.',
      );
    }

    const { buyNow } = body;
    const cartLines = buyNow ? [] : await this.carts.selectedLines(owner);
    const stored = buyNow ? [buyNow] : cartLines;
    if (stored.length === 0) {
      throw new AppError(
        ErrorCode.BAD_REQUEST,
        HttpStatus.BAD_REQUEST,
        'Select at least one item to check out.',
      );
    }
    // "Buy now" takes nothing out of the cart.
    const lineIds = cartLines.map((line) => line.id);

    const minutes = await this.carts.paymentMinutes(
      stored.map((line) => line.productId),
    );
    const campaign = body.attribution?.campaign
      ? await this.checkout.findCampaign(body.attribution.campaign)
      : null;
    const sessionCustomer =
      owner.kind === 'customer'
        ? await this.checkout.findCustomerById(owner.customerId)
        : null;
    if (owner.kind === 'customer') {
      if (!sessionCustomer) {
        throw new AppError(
          ErrorCode.AUTH_REQUIRED,
          HttpStatus.UNAUTHORIZED,
          'Please sign in to continue.',
        );
      }
      if (sessionCustomer.blocked) {
        throw new AppError(
          ErrorCode.CUSTOMER_BLOCKED,
          HttpStatus.FORBIDDEN,
          'This account cannot place orders.',
        );
      }
      const typedPhone = await this.checkout.findCustomerByPhone(phone);
      if (typedPhone?.blocked) {
        throw new AppError(
          ErrorCode.CUSTOMER_BLOCKED,
          HttpStatus.FORBIDDEN,
          'This account cannot place orders.',
        );
      }
    }
    const discountRow = body.discountCode?.trim()
      ? await this.discounts.findRow(body.discountCode)
      : null;
    if (body.discountCode?.trim() && !discountRow) {
      throw new AppError(
        ErrorCode.BAD_REQUEST,
        HttpStatus.BAD_REQUEST,
        'This code is not available',
      );
    }

    const { changed, ...placed } = await this.checkout.transaction(
      async (tx) => {
        if (owner.kind === 'customer') {
          await this.holds.requireAllowed(tx, owner.customerId);
        }
        const lines: CheckoutLine[] = [];
        for (const line of stored) {
          const offer = await this.checkout.loadOffer(
            tx,
            line.productId,
            line.variantId,
          );
          if ('missing' in offer) {
            throw new AppError(
              ErrorCode.NOT_FOUND,
              HttpStatus.NOT_FOUND,
              'A product in your cart is no longer available.',
            );
          }
          const quantity = line.quantity;
          lines.push({
            ...offer,
            quantity,
            lineTotalEtb: this.checkout.lineTotal(offer.unitPriceEtb, quantity),
          });
        }

        if (body.expectedItems?.length) {
          const changed =
            body.expectedItems.length !== lines.length ||
            body.expectedItems.some((expected) => {
              const live = lines.find(
                (line) =>
                  line.productId === expected.productId &&
                  (line.variantId ?? null) === (expected.variantId ?? null),
              );
              if (!live) return true;
              return (
                live.quantity !== expected.quantity ||
                compareMoney(
                  live.unitPriceEtb,
                  toMoney(expected.unitPriceEtb),
                ) !== 0
              );
            });
          if (changed) {
            throw new AppError(
              ErrorCode.PRICE_CHANGED,
              HttpStatus.CONFLICT,
              'Your cart or its prices changed. Check them and confirm again.',
              {
                cart: {
                  items: lines.map((line) => ({
                    productId: line.productId,
                    variantId: line.variantId,
                    quantity: line.quantity,
                    unitPriceEtb: line.unitPriceEtb,
                    lineTotalEtb: line.lineTotalEtb,
                    name: line.name,
                    sku: line.sku,
                  })),
                  subtotalEtb: lines.reduce(
                    (sum, line) => addMoney(sum, line.lineTotalEtb),
                    '0.00',
                  ),
                },
              },
            );
          }
        }

        if (timing === 'post') {
          const prepay = lines.filter((line) => line.prepayOnly);
          if (prepay.length > 0) {
            throw new AppError(
              ErrorCode.PREPAYMENT_REQUIRED,
              HttpStatus.CONFLICT,
              `${prepay.map((line) => line.name).join(', ')} must be paid before delivery.`,
              { productIds: prepay.map((line) => line.productId) },
            );
          }
        }

        let subtotalEtb = '0.00';
        for (const line of lines) {
          subtotalEtb = addMoney(subtotalEtb, line.lineTotalEtb);
        }
        let discountEtb = '0.00';
        let discountId: string | null = null;
        let discountCode: string | null = null;
        if (discountRow) {
          const applied = this.discounts.evaluateRow(discountRow, subtotalEtb);
          discountEtb = applied.amountEtb;
          discountId = applied.id;
          discountCode = applied.code;
        }
        const totalEtb = subtractMoney(
          addMoney(subtotalEtb, destination.order.deliveryFeeEtb),
          discountEtb,
        );
        if (compareMoney(totalEtb, '0.00') <= 0) {
          throw new AppError(
            ErrorCode.BAD_REQUEST,
            HttpStatus.BAD_REQUEST,
            'The order total must be greater than zero.',
          );
        }

        let customerId: string | null = null;
        if (owner.kind === 'customer') {
          customerId = sessionCustomer!.id;
        } else {
          const existingPhone = await this.checkout.findCustomerByPhoneTx(
            tx,
            phone,
          );
          if (existingPhone?.blocked) {
            throw new AppError(
              ErrorCode.CUSTOMER_BLOCKED,
              HttpStatus.FORBIDDEN,
              'This account cannot place orders.',
            );
          }
          const customer = await this.checkout.upsertGuestCustomer(tx, {
            phone,
            fullName: body.name.trim(),
          });
          customerId = customer.id;
          await this.checkout.linkGuest(tx, owner.guestId, customer.id);
        }

        const year = addisYear();
        const orderNumber = await this.checkout.nextOrderNumber(tx, year);
        // The customer pays before it, or staff confirm a pay on delivery order.
        const expiresAt = new Date(Date.now() + minutes * 60_000);
        const txRef = `gibe-${randomUUID()}`;

        const order = await this.checkout.insertOrder(tx, {
          orderNumber,
          customerId,
          guestId: owner.kind === 'guest' ? owner.guestId : null,
          customerName: body.name.trim(),
          phone,
          ...destination.order,
          subtotalEtb,
          discountEtb,
          discountCode,
          discountId,
          totalEtb,
          paymentMethod: method,
          paymentTiming: timing,
          paymentStatus: 'pending',
          reservationExpiresAt: expiresAt,
          paymentMinutes: minutes,
          locale: body.locale ?? 'en',
        });

        const items = await this.checkout.insertItems(tx, order.id, lines);
        await this.checkout.insertPlacedEvent(tx, order.id);
        const payment = await this.checkout.insertPayment(tx, {
          orderId: order.id,
          method,
          txRef,
          amountEtb: totalEtb,
          idempotencyKey: key,
          mode: isChapaGatewayMethod(method) ? 'test' : null,
          status: 'pending',
        });

        const changed = await this.holds.takeForOrder(tx, {
          customerId,
          ownsHolds: owner.kind === 'customer',
          orderId: order.id,
          expiresAt,
          lines: lines.map((line, index) => ({
            productId: line.productId,
            variantId: line.variantId,
            quantity: line.quantity,
            name: line.variantName
              ? `${line.name}, ${line.variantName}`
              : line.name,
            allowBackorder: line.allowBackorder,
            orderItemId: items[index]!.id,
          })),
        });

        if (owner.kind === 'customer' && !buyNow) {
          const taken = await this.checkout.takeFromCart(
            tx,
            owner.customerId,
            lineIds,
          );
          if (!taken) {
            throw new AppError(
              ErrorCode.CONFLICT,
              HttpStatus.CONFLICT,
              'Your cart changed while you were ordering. Check it and try again.',
            );
          }
        }
        if (customerId) {
          await this.checkout.touchCustomerOrder(
            tx,
            customerId,
            destination.order.deliveryZoneName,
          );
        }
        if (body.attribution) {
          await this.checkout.insertAttribution(tx, {
            orderId: order.id,
            campaignId: campaign?.id ?? null,
            utmSource: body.attribution.source ?? campaign?.source ?? null,
            utmMedium: body.attribution.medium ?? campaign?.medium ?? null,
            utmCampaign: body.attribution.campaign ?? null,
            utmContent: body.attribution.content ?? null,
            landingUrl: body.attribution.landing ?? null,
          });
        }

        await this.checkout.insertOutbox(tx, 'order.placed', {
          orderId: order.id,
          orderNumber,
          expiresAt: expiresAt.toISOString(),
          paymentTiming: timing,
        });

        return { order, payment, changed };
      },
    );
    this.inventory.announce(changed);
    return { ...placed, lineIds };
  }
}

function requireIdempotencyKey(value: string | undefined): string {
  const key = value?.trim() ?? '';
  if (key.length < 8 || key.length > 128) {
    throw new AppError(
      ErrorCode.BAD_REQUEST,
      HttpStatus.BAD_REQUEST,
      'Idempotency-Key is required.',
    );
  }
  return key;
}

function addisYear(now = new Date()): number {
  return Number(
    new Intl.DateTimeFormat('en', {
      timeZone: 'Africa/Addis_Ababa',
      year: 'numeric',
    }).format(now),
  );
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
