import { HttpStatus, Injectable } from '@nestjs/common';
import { AppError } from '../../common/errors/app-error.js';
import { ErrorCode } from '../../common/errors/error-codes.js';
import { normalizeEtPhone } from '../../common/phone/normalize-et-phone.js';
import { orders } from '../../database/schema/index.js';
import { DeliveryRequestsRepository } from '../delivery-requests/delivery-requests.repository.js';
import { mapOrderDelivery } from '../delivery-requests/request.mapper.js';
import { refundOptions } from '../payments/refund-options.js';
import { isTrackable } from './order-stage.js';
import {
  currentShipment,
  mapOrder,
  type MappedOrder,
} from './orders.mapper.js';
import { OrdersRepository } from './orders.repository.js';

@Injectable()
export class OrdersReadService {
  constructor(
    private readonly orders: OrdersRepository,
    private readonly requests: DeliveryRequestsRepository,
  ) {}

  async listAdmin(): Promise<{ items: MappedOrder[] }> {
    const rows = await this.orders.listOrders();
    return { items: await this.hydrate(rows, true) };
  }

  /** The newest orders, without loading the details of all the others. */
  async listRecent(limit: number): Promise<{ items: MappedOrder[] }> {
    const rows = await this.orders.listOrders(limit);
    return { items: await this.hydrate(rows, true) };
  }

  async getAdmin(orderNumber: string): Promise<MappedOrder> {
    const order = await this.orders.findByNumber(orderNumber);
    if (!order) throw notFound();
    const [mapped] = await this.hydrate([order], true);
    return mapped!;
  }

  async listCustomer(customerId: string): Promise<{ items: MappedOrder[] }> {
    const rows = await this.orders.listCustomerOrders(customerId);
    return { items: await this.hydrate(rows, false, customerId) };
  }

  async getCustomer(
    customerId: string,
    orderNumber: string,
  ): Promise<MappedOrder> {
    const order = await this.orders.findByNumber(orderNumber);
    if (!order || order.customerId !== customerId) throw notFound();
    const [mapped] = await this.hydrate([order], false, customerId);
    return mapped!;
  }

  async lookup(orderNumber: string, phoneRaw: string): Promise<MappedOrder> {
    const phone = normalizeEtPhone(phoneRaw);
    const order = await this.orders.findByNumber(orderNumber);
    if (!order || !phone || order.phone !== phone) throw notFound();
    if (
      !isTrackable({
        paymentStatus: order.paymentStatus,
        paymentTiming: order.paymentTiming,
        stage: order.stage,
      })
    ) {
      throw notFound();
    }
    const [mapped] = await this.hydrate([order], false);
    return mapped!;
  }

  async getPublic(
    orderNumber: string,
    phoneRaw: string | undefined,
    customerId: string | null,
  ): Promise<MappedOrder> {
    const order = await this.orders.findByNumber(orderNumber);
    if (!order) throw notFound();
    const phone = phoneRaw ? normalizeEtPhone(phoneRaw) : null;
    const owner = Boolean(customerId && order.customerId === customerId);
    const phoneMatch = Boolean(phone && order.phone === phone);
    if (!owner && !phoneMatch) throw notFound();
    if (
      !isTrackable({
        paymentStatus: order.paymentStatus,
        paymentTiming: order.paymentTiming,
        stage: order.stage,
      })
    ) {
      throw notFound();
    }
    const [mapped] = await this.hydrate([order], false);
    return mapped!;
  }

  private async hydrate(
    rows: Array<typeof orders.$inferSelect>,
    includePrivate: boolean,
    /** Set when the signed-in owner looks at their orders. */
    customerId?: string,
  ): Promise<MappedOrder[]> {
    const orderIds = rows.map((row) => row.id);
    const [items, events, paymentRows, shipmentRows, refundRows] =
      await Promise.all([
        this.orders.itemsFor(orderIds),
        this.orders.eventsFor(orderIds, includePrivate),
        this.orders.paymentsFor(orderIds),
        this.orders.shipmentsFor(orderIds),
        this.orders.refundsFor(orderIds),
      ]);
    const paymentIds = [...new Set(paymentRows.map((row) => row.id))];
    const snapshots = await this.orders.snapshotsFor(paymentIds);
    const productIds = [...new Set(items.map((item) => item.productId))];
    const images = await this.orders.imagesFor(productIds);
    const unreviewed = customerId
      ? await this.orders.unreviewedProducts(customerId, productIds)
      : new Set<string>();
    const refundItems = customerId
      ? await this.orders.refundItemsFor(refundRows.map((row) => row.id))
      : [];
    // Customers do not see how a driver was found.
    const requests = await this.requests.requestsFor(
      includePrivate
        ? rows.filter((row) => row.stage === 'packed').map((row) => row.id)
        : [],
    );
    const sms = await this.requests.latestSms(
      requests
        .filter(({ request }) => request.status === 'waiting')
        .map(({ request }) => request.id),
    );
    const imageMap = new Map<string, string>();
    for (const image of images) {
      if (!imageMap.has(image.productId) && image.url) {
        imageMap.set(image.productId, image.url);
      }
    }

    return rows.map((order) => {
      const orderPayments = paymentRows.filter(
        (row) => row.orderId === order.id,
      );
      const payment =
        orderPayments.find((row) => row.status === 'success') ??
        orderPayments[0] ??
        null;
      const orderItems = items.filter((item) => item.orderId === order.id);
      const orderRefunds = refundRows.filter((row) => row.orderId === order.id);
      const snapshot = payment
        ? (snapshots.find(
            (row) => row.paymentId === payment.id && row.status === 'success',
          ) ??
          snapshots.find((row) => row.paymentId === payment.id) ??
          null)
        : null;
      return mapOrder({
        order,
        items: orderItems,
        events: events.filter((event) => event.orderId === order.id),
        payment,
        snapshot,
        shipment: currentShipment(
          shipmentRows.filter((row) => row.orderId === order.id),
        ),
        refunds: orderRefunds,
        refundable: customerId
          ? refundOptions({
              order,
              items: orderItems,
              refunds: orderRefunds,
              refundItems,
              paidEtb: payment?.status === 'success' ? payment.amountEtb : null,
            })
          : new Map(),
        images: imageMap,
        unreviewed,
        delivery: includePrivate
          ? mapOrderDelivery({
              order,
              requests: requests.filter(
                ({ link }) => link.orderId === order.id,
              ),
              sms,
              editedAt:
                events.findLast(
                  (event) =>
                    event.orderId === order.id && event.type === 'edited',
                )?.createdAt ?? null,
            })
          : null,
        includePrivate,
      });
    });
  }
}

function notFound() {
  return new AppError(
    ErrorCode.NOT_FOUND,
    HttpStatus.NOT_FOUND,
    'That order was not found.',
  );
}
