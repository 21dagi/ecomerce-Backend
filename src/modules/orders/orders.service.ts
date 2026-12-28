import { HttpStatus, Injectable } from '@nestjs/common';
import { AppError } from '../../common/errors/app-error.js';
import { ErrorCode } from '../../common/errors/error-codes.js';
import { compareMoney } from '../../common/money/etb.js';
import { normalizeEtPhone } from '../../common/phone/normalize-et-phone.js';
import type { Transaction } from '../../database/database.client.js';
import type { orders } from '../../database/schema/index.js';
import { DeliveryRequestsService } from '../delivery-requests/delivery-requests.service.js';
import { InventoryService } from '../inventory/inventory.service.js';
import { chapaAmount } from '../payments/chapa-amount.js';
import { isChapaGatewayMethod } from '../payments/gateway-method.js';
import { PaymentsService } from '../payments/payments.service.js';
import { RefundsService } from '../payments/refunds.service.js';
import type { DeliverBody } from './dto/deliver.body.js';
import type { EditDeliveryBody } from './dto/edit-delivery.body.js';
import {
  canCancel,
  canCollectCash,
  canConfirm,
  canDeliver,
  canDispatch,
  canEditDelivery,
  canMarkNotDelivered,
  canPack,
} from './order-stage.js';
import { OrdersReadService } from './orders-read.service.js';
import { OrdersRepository } from './orders.repository.js';
import type { StaffWriteMeta } from './orders.types.js';

type LockedOrder = typeof orders.$inferSelect;

@Injectable()
export class OrdersService {
  constructor(
    private readonly orders: OrdersRepository,
    private readonly reads: OrdersReadService,
    private readonly inventory: InventoryService,
    private readonly refunds: RefundsService,
    private readonly payments: PaymentsService,
    private readonly requests: DeliveryRequestsService,
  ) {}

  async confirm(orderNumber: string, meta: StaffWriteMeta) {
    await this.orders.transaction(async (tx) => {
      const order = await this.requireLocked(tx, orderNumber);
      if (
        !canConfirm({
          stage: order.stage,
          paymentStatus: order.paymentStatus,
          paymentTiming: order.paymentTiming,
        })
      ) {
        throw stageError('This order cannot be confirmed.');
      }
      if (order.paymentTiming === 'post') {
        // Staff accept to deliver before payment, so the units leave stock now.
        await this.inventory.consumeForOrder(tx, order);
      } else if (isChapaGatewayMethod(order.paymentMethod)) {
        await this.runConfirmChecks(tx, order, meta);
      }
      await this.orders.updateOrder(tx, order.id, {
        stage: 'confirmed',
        confirmedAt: new Date(),
      });
      await this.orders.insertEvent(tx, {
        orderId: order.id,
        type: 'confirmed',
        detail:
          order.paymentStatus === 'success'
            ? 'Payment confirmed'
            : 'Order accepted, payment on delivery',
        staffUserId: meta.staffUserId,
      });
      await this.orders.insertAudit(tx, {
        staffUserId: meta.staffUserId,
        action: 'order.confirm',
        entity: 'order',
        entityId: order.id,
        before: { stage: order.stage },
        after: { stage: 'confirmed' },
        ip: meta.ip,
      });
    });
    return this.reads.getAdmin(orderNumber);
  }

  async pack(orderNumbers: string[], meta: StaffWriteMeta) {
    const unique = uniqueNumbers(orderNumbers);
    await this.orders.transaction(async (tx) => {
      for (const orderNumber of unique) {
        const order = await this.requireLocked(tx, orderNumber);
        if (!canPack(order.stage)) {
          throw stageError(`${orderNumber} cannot be packed.`);
        }
        await this.orders.updateOrder(tx, order.id, {
          stage: 'packed',
          packedAt: new Date(),
        });
        await this.orders.insertEvent(tx, {
          orderId: order.id,
          type: 'packed',
          staffUserId: meta.staffUserId,
        });
        await this.orders.insertAudit(tx, {
          staffUserId: meta.staffUserId,
          action: 'order.pack',
          entity: 'order',
          entityId: order.id,
          before: { stage: order.stage },
          after: { stage: 'packed' },
          ip: meta.ip,
        });
      }
    });
    return { packed: unique.length };
  }

  /** Gives packages to the drivers who confirmed. The customers get their SMS now. */
  async handOver(orderNumbers: string[], meta: StaffWriteMeta) {
    const unique = uniqueNumbers(orderNumbers);
    await this.orders.transaction(async (tx) => {
      const locked = await this.lockForDispatch(tx, unique);
      const confirmed = await this.requests.requireConfirmed(tx, locked);
      for (const order of locked) {
        const { link, request } = confirmed.get(order.id)!;
        await this.startShipment(
          tx,
          order,
          {
            courierId: request.driverId,
            courierName: request.driverName,
            courierPhone: request.driverPhone,
            expectedOn: request.deliveryDate,
            deliveryRequestId: request.id,
          },
          meta,
        );
        await this.requests.markHandedOver(tx, link.id);
      }
    });
    return { handedOver: unique.length };
  }

  /** Every order first: the driver's request comes after all of its orders. */
  private async lockForDispatch(tx: Transaction, orderNumbers: string[]) {
    const locked: LockedOrder[] = [];
    for (const orderNumber of orderNumbers) {
      const order = await this.requireLocked(tx, orderNumber);
      if (!canDispatch(order.stage, order.fulfillmentType)) {
        throw stageError(`${orderNumber} cannot be dispatched.`);
      }
      locked.push(order);
    }
    return locked;
  }

  private async startShipment(
    tx: Transaction,
    order: LockedOrder,
    input: {
      courierId: string;
      courierName: string;
      courierPhone: string;
      expectedOn: string;
      deliveryRequestId: string;
    },
    meta: StaffWriteMeta,
  ) {
    const previous = await this.orders.currentShipment(tx, order.id);
    if (previous) {
      await this.orders.updateShipment(tx, previous.id, { isCurrent: false });
    }
    const tail = order.orderNumber.split('-').at(-1) ?? order.orderNumber;
    const shipment = await this.orders.insertShipment(tx, {
      ...input,
      orderId: order.id,
      reference: `DLV-${tail}`,
      status: 'in_transit',
      isCurrent: true,
      dispatchedAt: new Date(),
      staffUserId: meta.staffUserId,
    });
    for (const type of ['assigned', 'dispatched'] as const) {
      await this.orders.insertShipmentEvent(tx, {
        shipmentId: shipment.id,
        orderId: order.id,
        type,
        detail: input.courierName,
        staffUserId: meta.staffUserId,
      });
    }
    await this.orders.updateOrder(tx, order.id, {
      stage: 'dispatched',
      dispatchedAt: new Date(),
    });
    await this.orders.insertEvent(tx, {
      orderId: order.id,
      type: 'dispatched',
      detail: input.courierName,
      staffUserId: meta.staffUserId,
    });
    await this.orders.insertAudit(tx, {
      staffUserId: meta.staffUserId,
      action: 'order.dispatch',
      entity: 'order',
      entityId: order.id,
      before: { stage: order.stage },
      after: { stage: 'dispatched', courierId: input.courierId },
      ip: meta.ip,
    });
    await this.orders.insertOutbox(tx, 'order.dispatched', {
      orderId: order.id,
      courierName: input.courierName,
      courierPhone: input.courierPhone,
    });
  }

  async deliver(orderNumber: string, body: DeliverBody, meta: StaffWriteMeta) {
    const paymentId = await this.orders.transaction(async (tx) => {
      const order = await this.requireLocked(tx, orderNumber);
      if (!canDeliver(order.stage, order.fulfillmentType)) {
        throw stageError('This order cannot be marked delivered.');
      }
      const receivedBy = body.receivedBy?.trim() || order.customerName;
      const shipment = await this.orders.currentShipment(tx, order.id);
      if (shipment) {
        await this.orders.updateShipment(tx, shipment.id, {
          status: 'delivered',
          deliveredAt: new Date(),
          receivedBy,
        });
        await this.orders.insertShipmentEvent(tx, {
          shipmentId: shipment.id,
          orderId: order.id,
          type: 'delivered',
          detail: receivedBy,
          staffUserId: meta.staffUserId,
        });
      }
      await this.requests.finishOrder(tx, order.id);
      await this.orders.updateOrder(tx, order.id, {
        stage: 'delivered',
        deliveredAt: new Date(),
      });
      await this.orders.insertEvent(tx, {
        orderId: order.id,
        type: 'delivered',
        detail: receivedBy ? `Received by ${receivedBy}` : '',
        staffUserId: meta.staffUserId,
      });
      await this.orders.insertAudit(tx, {
        staffUserId: meta.staffUserId,
        action: 'order.deliver',
        entity: 'order',
        entityId: order.id,
        before: { stage: order.stage },
        after: { stage: 'delivered' },
        ip: meta.ip,
      });
      if (order.paymentTiming !== 'post' || body.cashCollected === false) {
        return null;
      }
      return this.recordCash(tx, order, meta);
    });
    if (paymentId) this.payments.announceSettled(paymentId);
    return this.reads.getAdmin(orderNumber);
  }

  /** Records cash that was not collected, or not recorded, at handover. */
  async collect(orderNumber: string, meta: StaffWriteMeta) {
    const paymentId = await this.orders.transaction(async (tx) => {
      const order = await this.requireLocked(tx, orderNumber);
      if (!canCollectCash(order)) {
        throw stageError('There is no cash to record for this order.');
      }
      return this.recordCash(tx, order, meta);
    });
    if (paymentId) this.payments.announceSettled(paymentId);
    return this.reads.getAdmin(orderNumber);
  }

  private async recordCash(
    tx: Transaction,
    order: LockedOrder,
    meta: StaffWriteMeta,
  ): Promise<string | null> {
    if (!order.codCollectedAt) {
      await this.orders.updateOrder(tx, order.id, {
        codCollectedAt: new Date(),
        codCollectedBy: meta.staffUserId,
      });
    }
    const paymentId = await this.payments.settleCash(
      tx,
      order,
      meta.staffUserId,
    );
    if (!paymentId) return null;
    await this.orders.insertAudit(tx, {
      staffUserId: meta.staffUserId,
      action: 'order.collect',
      entity: 'order',
      entityId: order.id,
      before: { paymentStatus: order.paymentStatus },
      after: { paymentStatus: 'success', amountEtb: order.totalEtb },
      ip: meta.ip,
    });
    return paymentId;
  }

  async notDelivered(
    orderNumber: string,
    reason: string,
    meta: StaffWriteMeta,
  ) {
    await this.orders.transaction(async (tx) => {
      const order = await this.requireLocked(tx, orderNumber);
      if (!canMarkNotDelivered(order.stage)) {
        throw stageError('This order is not out for delivery.');
      }
      const shipment = await this.orders.currentShipment(tx, order.id);
      if (shipment) {
        await this.orders.updateShipment(tx, shipment.id, {
          status: 'failed',
          isCurrent: false,
          failedAt: new Date(),
          failureReason: reason,
        });
        await this.orders.insertShipmentEvent(tx, {
          shipmentId: shipment.id,
          orderId: order.id,
          type: 'failed',
          detail: reason,
          staffUserId: meta.staffUserId,
        });
        await this.orders.insertShipmentEvent(tx, {
          shipmentId: shipment.id,
          orderId: order.id,
          type: 'returned_to_packed',
          detail: reason,
          staffUserId: meta.staffUserId,
        });
      }
      await this.requests.finishOrder(tx, order.id);
      await this.orders.updateOrder(tx, order.id, {
        stage: 'packed',
        dispatchedAt: null,
      });
      await this.orders.insertEvent(tx, {
        orderId: order.id,
        type: 'not-delivered',
        detail: reason,
        staffUserId: meta.staffUserId,
      });
      await this.orders.insertAudit(tx, {
        staffUserId: meta.staffUserId,
        action: 'order.not_delivered',
        entity: 'order',
        entityId: order.id,
        before: { stage: order.stage },
        after: { stage: 'packed' },
        ip: meta.ip,
      });
    });
    return this.reads.getAdmin(orderNumber);
  }

  async cancel(orderNumber: string, reason: string, meta: StaffWriteMeta) {
    const freed = await this.orders.transaction(async (tx) => {
      const order = await this.requireLocked(tx, orderNumber);
      if (!canCancel(order.stage)) {
        throw stageError('This order cannot be cancelled.');
      }
      // Units already taken and units still held are separate facts from
      // payment: a pay on delivery order can be deducted and still unpaid.
      const items = await this.orders.itemsTx(tx, order.id);
      for (const item of items) {
        if (item.stockTaken <= 0) continue;
        await this.inventory.returnStock(
          tx,
          {
            productId: item.productId,
            variantId: item.variantId,
            quantity: item.stockTaken,
          },
          order.orderNumber,
          order.id,
          meta.staffUserId,
        );
      }
      await this.orders.clearStockTaken(tx, order.id);
      const released = await this.inventory.releaseForOrder(tx, order.id);
      const paid = order.paymentStatus === 'success';
      if (paid) {
        await this.refunds.requestFullOnCancel(tx, orderNumber, reason, meta);
      } else {
        await this.orders.failOpenPayments(tx, order.id, 'Order cancelled');
      }
      await this.requests.dropOrder(tx, order, meta.staffUserId);
      await this.orders.updateOrder(tx, order.id, {
        stage: 'cancelled',
        cancelledAt: new Date(),
        cancelReason: reason,
        ...(paid ? {} : { paymentStatus: 'failed' as const }),
      });
      await this.orders.insertEvent(tx, {
        orderId: order.id,
        type: 'cancelled',
        detail: reason,
        staffUserId: meta.staffUserId,
      });
      await this.orders.insertAudit(tx, {
        staffUserId: meta.staffUserId,
        action: 'order.cancel',
        entity: 'order',
        entityId: order.id,
        before: { stage: order.stage },
        after: { stage: 'cancelled' },
        ip: meta.ip,
      });
      return [...released, ...items.map((item) => item.productId)];
    });
    this.inventory.announce(freed);
    return this.reads.getAdmin(orderNumber);
  }

  async editDelivery(
    orderNumber: string,
    body: EditDeliveryBody,
    meta: StaffWriteMeta,
  ) {
    const phone = normalizeEtPhone(body.phone);
    if (!phone) {
      throw new AppError(
        ErrorCode.VALIDATION_FAILED,
        HttpStatus.BAD_REQUEST,
        'Enter a phone number like 0911234567.',
      );
    }
    await this.orders.transaction(async (tx) => {
      const order = await this.requireLocked(tx, orderNumber);
      if (!canEditDelivery(order.stage)) {
        throw stageError('Delivery details can no longer be edited.');
      }
      const before = {
        customerName: order.customerName,
        phone: order.phone,
        deliveryAddress: order.deliveryAddress,
      };
      const after = {
        customerName: body.customerName,
        phone,
        deliveryAddress: body.deliveryAddress,
      };
      await this.orders.updateOrder(tx, order.id, after);
      await this.orders.insertEditHistory(tx, {
        orderId: order.id,
        staffUserId: meta.staffUserId,
        before,
        after,
      });
      await this.orders.insertEvent(tx, {
        orderId: order.id,
        type: 'edited',
        detail: body.deliveryAddress,
        staffUserId: meta.staffUserId,
      });
      await this.orders.insertAudit(tx, {
        staffUserId: meta.staffUserId,
        action: 'order.edit',
        entity: 'order',
        entityId: order.id,
        before,
        after,
        ip: meta.ip,
      });
    });
    return this.reads.getAdmin(orderNumber);
  }

  async addNote(orderNumber: string, text: string, meta: StaffWriteMeta) {
    await this.orders.transaction(async (tx) => {
      const order = await this.requireLocked(tx, orderNumber);
      await this.orders.insertEvent(tx, {
        orderId: order.id,
        type: 'note',
        detail: text,
        isPrivate: true,
        staffUserId: meta.staffUserId,
      });
    });
    return this.reads.getAdmin(orderNumber);
  }

  private async requireLocked(tx: Transaction, orderNumber: string) {
    const order = await this.orders.lockByNumber(tx, orderNumber);
    if (!order) {
      throw new AppError(
        ErrorCode.NOT_FOUND,
        HttpStatus.NOT_FOUND,
        'That order was not found.',
      );
    }
    return order;
  }

  private async runConfirmChecks(
    tx: Transaction,
    order: { id: string; totalEtb: string },
    meta: StaffWriteMeta,
  ) {
    const payment = await this.orders.latestPaymentTx(tx, order.id);
    const snapshot = payment
      ? await this.orders.latestSnapshotTx(tx, payment.id)
      : null;
    const amount =
      snapshot?.amountEtb ?? chapaAmount(snapshot?.amount) ?? '';
    const chapaSuccess = snapshot?.status === 'success';
    const amountMatches =
      amount !== '' &&
      Boolean(payment) &&
      compareMoney(amount, payment!.amountEtb) === 0 &&
      compareMoney(payment!.amountEtb, order.totalEtb) === 0;
    const currencyEtb = (snapshot?.currency ?? payment?.currency) === 'ETB';
    const txRefMatches = Boolean(
      payment && snapshot && (snapshot.txRef ?? payment.txRef) === payment.txRef,
    );
    const reference = snapshot?.reference ?? payment?.gatewayReference ?? null;
    const referenceUnique = Boolean(
      payment &&
        reference &&
        !(await this.orders.referenceTaken(tx, reference, payment.id)),
    );
    const allPassed =
      Boolean(payment) &&
      chapaSuccess &&
      amountMatches &&
      currencyEtb &&
      txRefMatches &&
      referenceUnique;
    if (payment) {
      await this.orders.insertChecks(tx, {
        paymentId: payment.id,
        orderId: order.id,
        staffUserId: meta.staffUserId,
        chapaSuccess,
        amountMatches,
        currencyEtb,
        txRefMatches,
        referenceUnique,
        allPassed,
        detail: {
          amount,
          expected: order.totalEtb,
          currency: snapshot?.currency ?? payment.currency,
          txRef: snapshot?.txRef ?? payment.txRef,
          reference,
        },
      });
    }
    if (!allPassed) {
      throw new AppError(
        ErrorCode.PAYMENT_CHECK_FAILED,
        HttpStatus.CONFLICT,
        'Payment checks did not pass.',
      );
    }
  }
}

function uniqueNumbers(orderNumbers: string[]): string[] {
  return [...new Set(orderNumbers)].sort();
}

function stageError(message: string) {
  return new AppError(
    ErrorCode.ORDER_STAGE_INVALID,
    HttpStatus.CONFLICT,
    message,
  );
}
