import { randomUUID } from 'node:crypto';
import { HttpStatus, Injectable } from '@nestjs/common';
import type { NodeRequest, NodeResponse } from '@nestjs/platform-node';
import { AppError } from '../../common/errors/app-error.js';
import { ErrorCode } from '../../common/errors/error-codes.js';
import { findPostgresError } from '../../common/errors/postgres-error.js';
import {
  addMoney,
  compareMoney,
  subtractMoney,
  toMoney,
} from '../../common/money/etb.js';
import { normalizeEtPhone } from '../../common/phone/normalize-et-phone.js';
import type { CartOwner } from '../cart/cart.types.js';
import { CartService } from '../cart/cart.service.js';
import { DeliveryRepository } from '../delivery/delivery.repository.js';
import { InventoryService } from '../inventory/inventory.service.js';
import { DiscountsService } from '../marketing/discounts.service.js';
import { PaymentsService } from '../payments/payments.service.js';
import { CheckoutIdempotency } from './checkout.idempotency.js';
import { CheckoutRepository } from './checkout.repository.js';
import { isChapaGatewayMethod } from '../payments/gateway-method.js';
import type { CheckoutBody } from './dto/checkout.body.js';
import type { CheckoutLine, CheckoutResult } from './checkout.types.js';

const RETRYABLE = new Set(['40001', '40P01']);

@Injectable()
export class CheckoutService {
  constructor(
    private readonly carts: CartService,
    private readonly checkout: CheckoutRepository,
    private readonly zones: DeliveryRepository,
    private readonly discounts: DiscountsService,
    private readonly inventory: InventoryService,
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
      const result = await this.finishExisting(existing, key);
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

      const placed = await this.placeWithRetry(owner, body, key);
      if (!isChapaGatewayMethod(body.paymentMethod)) {
        await this.carts.clearOwner(owner);
      }
      const result = await this.finishPlaced(placed, body);
      await this.idempotency.save(key, result);
      return result;
    } finally {
      await this.idempotency.release(key);
    }
  }

  private async finishExisting(
    existing: NonNullable<
      Awaited<ReturnType<CheckoutRepository['findPaymentByIdempotency']>>
    >,
    key: string,
  ): Promise<CheckoutResult> {
    const result = await this.finishPlaced(
      {
        paymentId: existing.payment.id,
        orderId: existing.order.id,
        orderNumber: existing.order.orderNumber,
        txRef: existing.payment.txRef,
        totalEtb: existing.order.totalEtb,
        phone: existing.order.phone,
        paymentMethod: existing.order.paymentMethod,
        checkoutUrl: existing.payment.checkoutUrl,
        paymentStatus: existing.payment.status,
        customerId: existing.order.customerId,
        customerName: existing.order.customerName,
      },
      { name: existing.order.customerName } as CheckoutBody,
    );
    await this.idempotency.save(key, result);
    return result;
  }

  private async finishPlaced(
    placed: {
      paymentId: string;
      orderId: string;
      orderNumber: string;
      txRef: string;
      totalEtb: string;
      phone: string;
      paymentMethod: CheckoutBody['paymentMethod'];
      checkoutUrl?: string | null;
      paymentStatus?: string;
      customerId?: string | null;
      customerName?: string;
    },
    body: Pick<CheckoutBody, 'name'>,
  ): Promise<CheckoutResult> {
    const method = placed.paymentMethod;
    if (method === 'COD') {
      if (placed.paymentStatus !== 'success') {
        await this.payments.settleOffline(placed.paymentId, {
          gatewayMethod: 'cod',
        });
      }
      return {
        orderNumber: placed.orderNumber,
        txRef: placed.txRef,
        checkoutUrl: '',
        totalEtb: placed.totalEtb,
        paymentStatus: 'success',
        paymentMethod: 'COD',
      };
    }
    if (method === 'BANK_TRANSFER') {
      if (
        placed.paymentStatus !== 'awaiting_verification' &&
        placed.paymentStatus !== 'success'
      ) {
        await this.payments.markAwaiting(placed.paymentId, placed.orderId);
      }
      return {
        orderNumber: placed.orderNumber,
        txRef: placed.txRef,
        checkoutUrl: '',
        totalEtb: placed.totalEtb,
        paymentStatus: placed.paymentStatus === 'success' ? 'success' : 'awaiting_verification',
        paymentMethod: 'BANK_TRANSFER',
      };
    }
    const customer = placed.customerId
      ? await this.checkout.findCustomerById(placed.customerId)
      : null;
    let checkoutUrl = placed.checkoutUrl ?? '';
    if (!checkoutUrl) {
      checkoutUrl = await this.payments.startCheckout({
        paymentId: placed.paymentId,
        orderId: placed.orderId,
        orderNumber: placed.orderNumber,
        txRef: placed.txRef,
        amountEtb: placed.totalEtb,
        name: body.name,
        phone: placed.phone,
        email: customer?.email,
      });
    }
    return {
      orderNumber: placed.orderNumber,
      txRef: placed.txRef,
      checkoutUrl,
      totalEtb: placed.totalEtb,
      paymentStatus: placed.paymentStatus ?? 'pending',
      paymentMethod: isChapaGatewayMethod(method) ? method : 'CHAPA',
    };
  }

  private async placeWithRetry(
    owner: CartOwner,
    body: CheckoutBody,
    key: string,
  ) {
    let lastError: unknown;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        return await this.placeOnce(owner, body, key);
      } catch (error) {
        lastError = error;
        const code = findPostgresError(error)?.code;
        if (!code || !RETRYABLE.has(code) || attempt === 2) throw error;
        await sleep(40 + Math.floor(Math.random() * 80));
      }
    }
    throw lastError;
  }

  private async placeOnce(
    owner: CartOwner,
    body: CheckoutBody,
    key: string,
  ) {
    const phone = normalizeEtPhone(body.phone);
    if (!phone) {
      throw new AppError(
        ErrorCode.VALIDATION_FAILED,
        HttpStatus.BAD_REQUEST,
        'Use an Ethiopian mobile, for example 0911234567.',
      );
    }

    const zone = await this.zones.findActive(body.zoneId);
    if (!zone) {
      throw new AppError(
        ErrorCode.BAD_REQUEST,
        HttpStatus.BAD_REQUEST,
        'Choose a delivery area or pickup desk.',
      );
    }
    const address = body.address?.trim() || (zone.isPickup ? zone.name : '');
    if (!zone.isPickup && !address) {
      throw new AppError(
        ErrorCode.BAD_REQUEST,
        HttpStatus.BAD_REQUEST,
        'Enter the delivery address.',
      );
    }
    if (body.paymentMethod === 'COD' && !zone.codAllowed) {
      throw new AppError(
        ErrorCode.BAD_REQUEST,
        HttpStatus.BAD_REQUEST,
        'Cash on delivery is not available for this zone.',
      );
    }

    const stored = await this.carts.storedLines(owner);
    if (stored.length === 0) {
      throw new AppError(
        ErrorCode.BAD_REQUEST,
        HttpStatus.BAD_REQUEST,
        'Your cart is empty.',
      );
    }

    const minutes =
      body.paymentMethod === 'BANK_TRANSFER'
        ? 7 * 24 * 60
        : await this.checkout.reservationMinutes();
    const campaign =
      body.attribution?.campaign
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

    return this.checkout.transaction(async (tx) => {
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
              compareMoney(live.unitPriceEtb, toMoney(expected.unitPriceEtb)) !==
                0
            );
          });
        if (changed) {
          throw new AppError(
            ErrorCode.PRICE_CHANGED,
            HttpStatus.CONFLICT,
            'Prices or stock changed. Review your cart.',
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

      let subtotalEtb = '0.00';
      for (const line of lines) {
        subtotalEtb = addMoney(subtotalEtb, line.lineTotalEtb);
      }
      const deliveryFeeEtb = zone.isPickup ? '0.00' : toMoney(zone.feeEtb);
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
        addMoney(subtotalEtb, deliveryFeeEtb),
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
      const expiresAt = new Date(Date.now() + minutes * 60_000);
      const txRef = `gibe-${randomUUID()}`;

      const order = await this.checkout.insertOrder(tx, {
        orderNumber,
        customerId,
        guestId: owner.kind === 'guest' ? owner.guestId : null,
        customerName: body.name.trim(),
        phone,
        zoneId: zone.id,
        deliveryZoneName: zone.name,
        deliveryRegion: zone.region,
        deliveryAddress: address,
        fulfillmentType: zone.isPickup ? 'In-store pickup' : 'Delivery',
        subtotalEtb,
        deliveryFeeEtb,
        discountEtb,
        discountCode,
        discountId,
        totalEtb,
        paymentMethod: body.paymentMethod,
        paymentStatus:
          body.paymentMethod === 'BANK_TRANSFER'
            ? 'awaiting_verification'
            : 'pending',
        reservationExpiresAt: expiresAt,
        locale: body.locale ?? 'en',
      });

      const items = await this.checkout.insertItems(tx, order.id, lines);
      await this.checkout.insertPlacedEvent(tx, order.id);
      const payment = await this.checkout.insertPayment(tx, {
        orderId: order.id,
        method: body.paymentMethod,
        txRef,
        amountEtb: totalEtb,
        idempotencyKey: key,
        mode: isChapaGatewayMethod(body.paymentMethod) ? 'test' : null,
        status:
          body.paymentMethod === 'BANK_TRANSFER'
            ? 'awaiting_verification'
            : 'pending',
      });

      const reserveOrder = [...lines]
        .map((line, index) => ({ line, item: items[index]! }))
        .sort((left, right) => {
          const product = left.line.productId.localeCompare(right.line.productId);
          if (product !== 0) return product;
          return (left.line.variantId ?? '').localeCompare(
            right.line.variantId ?? '',
          );
        });

      for (const { line, item } of reserveOrder) {
        const reserved = await this.inventory.reserve(tx, {
          productId: line.productId,
          variantId: line.variantId,
          quantity: line.quantity,
          allowBackorder: line.allowBackorder,
        });
        if (!reserved) {
          const available = await this.inventory.availableQty(
            tx,
            line.productId,
            line.variantId,
          );
          throw new AppError(
            ErrorCode.STOCK_UNAVAILABLE,
            HttpStatus.CONFLICT,
            available > 0
              ? `Only ${available} units are available.`
              : 'This product is out of stock.',
            { availableQty: available, productId: line.productId },
          );
        }
        await this.checkout.insertReservation(tx, {
          orderId: order.id,
          orderItemId: item.id,
          productId: line.productId,
          variantId: line.variantId,
          quantity: line.quantity,
          expiresAt,
        });
      }

      if (
        owner.kind === 'customer' &&
        !isChapaGatewayMethod(body.paymentMethod)
      ) {
        await this.checkout.clearCustomerCart(tx, owner.customerId);
      }
      if (customerId) {
        await this.checkout.touchCustomerOrder(tx, customerId, zone.name);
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
      });

      return {
        orderId: order.id,
        paymentId: payment.id,
        orderNumber,
        txRef,
        totalEtb,
        phone,
        paymentMethod: body.paymentMethod,
        customerId,
        customerName: body.name.trim(),
      };
    });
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
