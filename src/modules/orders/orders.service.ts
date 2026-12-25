import { HttpStatus, Injectable } from '@nestjs/common';
import { AppError } from '../../common/errors/app-error.js';
import { ErrorCode } from '../../common/errors/error-codes.js';
import { compareMoney } from '../../common/money/etb.js';
import { normalizeEtPhone } from '../../common/phone/normalize-et-phone.js';
import type { Transaction } from '../../database/database.client.js';
import { InventoryService } from '../inventory/inventory.service.js';
import { chapaAmount } from '../payments/chapa-amount.js';
import { isChapaGatewayMethod } from '../payments/gateway-method.js';
import { RefundsService } from '../payments/refunds.service.js';
import type { DeliverBody } from './dto/deliver.body.js';
import type { DispatchBody } from './dto/dispatch.body.js';
import type { EditDeliveryBody } from './dto/edit-delivery.body.js';
import {
  canCancel,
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

@Injectable()
export class OrdersService {
  constructor(
    private readonly orders: OrdersRepository,
    private readonly reads: OrdersReadService,
    private readonly inventory: InventoryService,
    private readonly refunds: RefundsService,
  ) {}

  async confirm(orderNumber: string, meta: StaffWriteMeta) {
    await this.orders.transaction(async (tx) => {
      const order = await this.requireLocked(tx, orderNumber);
      if (
        !canConfirm({
          stage: order.stage,
          paymentStatus: order.paymentStatus,
          paymentMethod: order.paymentMethod,
        })
      ) {
        throw stageError('This order cannot be confirmed.');
      }
      if (isChapaGatewayMethod(order.paymentMethod)) {
        await this.runConfirmChecks(tx, order, meta);
      }
      await this.orders.updateOrder(tx, order.id, {
        stage: 'confirmed',
        confirmedAt: new Date(),
      });
      await this.orders.insertEvent(tx, {
        orderId: order.id,
        type: 'confirmed',
        detail: 'Payment confirmed',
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

  async dispatch(body: DispatchBody, meta: StaffWriteMeta) {
    const unique = uniqueNumbers(body.orderNumbers);
    const courier = await this.orders.findCourier(body.courierId);
    if (!courier) {
      throw new AppError(
        ErrorCode.NOT_FOUND,
        HttpStatus.NOT_FOUND,
        'That courier was not found.',
      );
    }
    if (!courier.active) {
      throw new AppError(
        ErrorCode.COURIER_INACTIVE,
        HttpStatus.CONFLICT,
        'That courier is inactive.',
      );
    }
    await this.orders.transaction(async (tx) => {
      for (const orderNumber of unique) {
        const order = await this.requireLocked(tx, orderNumber);
        if (!canDispatch(order.stage, order.fulfillmentType)) {
          throw stageError(`${orderNumber} cannot be dispatched.`);
        }
        const previous = await this.orders.currentShipment(tx, order.id);
        if (previous) {
          await this.orders.updateShipment(tx, previous.id, {
            isCurrent: false,
          });
        }
        const tail = order.orderNumber.split('-').at(-1) ?? order.orderNumber;
        const reference =
          unique.length === 1 && body.reference?.trim()
            ? body.reference.trim()
            : `DLV-${tail}`;
        const expectedOn = body.expectedOn?.trim() || null;
        const shipment = await this.orders.insertShipment(tx, {
          orderId: order.id,
          courierId: courier.id,
          courierName: courier.name,
          courierPhone: courier.phone,
          reference,
          expectedOn,
          status: 'in_transit',
          isCurrent: true,
          dispatchedAt: new Date(),
          staffUserId: meta.staffUserId,
        });
        await this.orders.insertShipmentEvent(tx, {
          shipmentId: shipment.id,
          orderId: order.id,
          type: 'assigned',
          detail: courier.name,
          staffUserId: meta.staffUserId,
        });
        await this.orders.insertShipmentEvent(tx, {
          shipmentId: shipment.id,
          orderId: order.id,
          type: 'dispatched',
          detail: courier.name,
          staffUserId: meta.staffUserId,
        });
        await this.orders.updateOrder(tx, order.id, {
          stage: 'dispatched',
          dispatchedAt: new Date(),
        });
        await this.orders.insertEvent(tx, {
          orderId: order.id,
          type: 'dispatched',
          detail: courier.name,
          staffUserId: meta.staffUserId,
        });
        await this.orders.insertAudit(tx, {
          staffUserId: meta.staffUserId,
          action: 'order.dispatch',
          entity: 'order',
          entityId: order.id,
          before: { stage: order.stage },
          after: { stage: 'dispatched', courierId: courier.id },
          ip: meta.ip,
        });
        await this.orders.insertOutbox(tx, 'order.dispatched', {
          orderId: order.id,
          courierName: courier.name,
          courierPhone: courier.phone,
        });
      }
    });
    return { dispatched: unique.length };
  }

  async deliver(orderNumber: string, body: DeliverBody, meta: StaffWriteMeta) {
    await this.orders.transaction(async (tx) => {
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
      await this.orders.updateOrder(tx, order.id, {
        stage: 'delivered',
        deliveredAt: new Date(),
        ...(order.paymentMethod === 'COD' && body.cashCollected !== false
          ? {
              codCollectedAt: new Date(),
              codCollectedBy: meta.staffUserId,
            }
          : {}),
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
    });
    return this.reads.getAdmin(orderNumber);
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
    await this.orders.transaction(async (tx) => {
      const order = await this.requireLocked(tx, orderNumber);
      if (!canCancel(order.stage)) {
        throw stageError('This order cannot be cancelled.');
      }
      if (order.paymentStatus === 'success') {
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
        await this.refunds.requestFullOnCancel(tx, orderNumber, reason, meta);
      } else {
        const held = await this.orders.heldReservations(tx, order.id);
        for (const reservation of held) {
          await this.inventory.releaseReservation(tx, reservation);
        }
      }
      await this.orders.updateOrder(tx, order.id, {
        stage: 'cancelled',
        cancelledAt: new Date(),
        cancelReason: reason,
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
    });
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
