import { randomUUID } from 'node:crypto';
import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { writeAudit } from '../../common/audit/write-audit.js';
import { sha256Hex } from '../../common/crypto/tokens.js';
import { AppError } from '../../common/errors/app-error.js';
import { ErrorCode } from '../../common/errors/error-codes.js';
import { addisToday } from '../../common/time/addis-today.js';
import { ENV } from '../../config/env.js';
import type { Env } from '../../config/env.schema.js';
import type { Transaction } from '../../database/database.client.js';
import { fieldError, notFound } from '../drivers/driver-errors.js';
import { mapDriver } from '../drivers/drivers.mapper.js';
import { DriversRepository } from '../drivers/drivers.repository.js';
import { canDispatch } from '../orders/order-stage.js';
import type { StaffWriteMeta } from '../orders/orders.types.js';
import {
  DeliveryRequestsRepository,
  type LockedRequest,
  type RequestRow,
} from './delivery-requests.repository.js';
import { effectiveStatus, secondsToAnswer } from './delivery-status.js';
import {
  driverLink,
  linkCode,
  linkOutlived,
  newLinkCode,
} from './driver-link.js';
import { whyUnavailable } from './driver-availability.js';
import type {
  AssignableQuery,
  CreateRequestBody,
} from './dto/delivery-request.body.js';
import { addDays, isoWeekday } from './request-dates.js';
import {
  alreadyEnded,
  closed,
  driverUnavailable,
  requestNotFound,
  requestOpen,
} from './request-errors.js';
import { RequestExpiryService } from './request-expiry.service.js';
import { smsState } from './request.mapper.js';

const DEFAULT_RESPONSE_MINUTES = 60;
const MAX_DAYS_AHEAD = 60;
const RESEND_AFTER_MS = 60_000;

/** What staff do: ask a driver, resend, confirm by phone, cancel. */
@Injectable()
export class DeliveryRequestsService {
  constructor(
    private readonly requests: DeliveryRequestsRepository,
    private readonly drivers: DriversRepository,
    private readonly expiry: RequestExpiryService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  /** Drivers who can take the orders come first, the least busy on top. */
  async assignable(query: AssignableQuery) {
    const [{ items, total }, refusals] = await Promise.all([
      this.drivers.listAssignable(query, isoWeekday(query.date)),
      this.requests.refusals(query.orders),
    ]);
    return {
      items: items.map((row) => {
        const driver = mapDriver(row);
        return {
          id: driver.id,
          name: driver.name,
          phone: driver.phone,
          company: driver.company,
          vehicle: driver.vehicle,
          availableDays: driver.availableDays,
          liveOrders: driver.liveOrders,
          /** Null: can be chosen. */
          unavailable: whyUnavailable(
            { ...driver, hasVehicle: driver.vehicle !== null },
            query.date,
          ),
          /** Set when they already refused one of these orders. A warning only. */
          previousAnswer: refusals.get(driver.id) ?? null,
        };
      }),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  async get(id: string) {
    const request = await this.requests.find(id);
    if (!request) throw requestNotFound();
    const [rows, sms] = await Promise.all([
      this.requests.ordersOf(id),
      this.requests.latestSms([id]),
    ]);
    const status = effectiveStatus(request);
    const open = status === 'waiting' || status === 'accepted';
    const code =
      open && !linkOutlived(request) ? linkCode(this.env, request) : null;
    return {
      id: request.id,
      status,
      driver: {
        id: request.driverId,
        name: request.driverName,
        phone: request.driverPhone,
        companyName: request.companyName,
      },
      deliveryDate: request.deliveryDate,
      note: request.note,
      expiresAt: request.expiresAt,
      secondsLeft: secondsToAnswer(request),
      respondedAt: request.respondedAt,
      confirmedByPhone: request.confirmedBy !== null,
      reason: request.reason,
      createdAt: request.createdAt,
      /** For "Copy link", and the only way to try it while SMS is in test mode. */
      link: code && driverLink(this.env, code),
      sms: smsState(sms.get(id)),
      orders: rows.map(({ link, order }) => ({
        orderNumber: order.orderNumber,
        zone: order.deliveryZoneName,
        stage: order.stage,
        isCurrent: link.isCurrent,
        handedOverAt: link.handedOverAt,
      })),
    };
  }

  async create(body: CreateRequestBody, meta: StaffWriteMeta) {
    const today = addisToday();
    if (body.deliveryDate < today) {
      throw fieldError('deliveryDate', 'Choose today or a later day.');
    }
    if (body.deliveryDate > addDays(today, MAX_DAYS_AHEAD)) {
      throw fieldError('deliveryDate', 'Choose a day in the next two months.');
    }
    const numbers = [...new Set(body.orderNumbers)];
    await this.expiry.expireForOrders(numbers);
    const settings = await this.requests.settings();
    const minutes = settings?.driverResponseMinutes ?? DEFAULT_RESPONSE_MINUTES;
    const id = randomUUID();

    await this.requests.transaction(async (tx) => {
      const orders = await this.requests.lockOrders(tx, numbers);
      for (const number of numbers) {
        const order = orders.find((row) => row.orderNumber === number);
        if (!order) {
          throw new AppError(
            ErrorCode.NOT_FOUND,
            HttpStatus.NOT_FOUND,
            `${number} was not found.`,
          );
        }
        if (!canDispatch(order.stage, order.fulfillmentType)) {
          throw new AppError(
            ErrorCode.ORDER_STAGE_INVALID,
            HttpStatus.CONFLICT,
            `${number} is not packed for delivery.`,
          );
        }
      }
      const orderIds = orders.map((order) => order.id);
      if (body.replace) await this.replace(tx, body.replace, orders, meta);
      await this.requireFree(tx, orders);

      const found = await this.requests.lockDriver(tx, body.driverId);
      if (!found) throw notFound('driver');
      const { driver, company } = found;
      const reason = whyUnavailable(
        {
          ...driver,
          companyActive: company?.active ?? true,
          hasVehicle: found.vehicleId !== null,
        },
        body.deliveryDate,
      );
      if (reason) throw driverUnavailable(driver.name, reason);

      await this.requests.insert(
        tx,
        {
          id,
          driverId: driver.id,
          driverName: driver.name,
          driverPhone: driver.phone,
          companyName: company?.name ?? null,
          deliveryDate: body.deliveryDate,
          note: body.note ?? null,
          tokenHash: sha256Hex(newLinkCode(this.env, id)),
          expiresAt: new Date(Date.now() + minutes * 60_000),
          staffUserId: meta.staffUserId,
        },
        orderIds,
      );
      await this.requests.addOrderEvents(
        tx,
        orderIds,
        'driver-requested',
        driver.name,
        meta.staffUserId,
      );
      await writeAudit(tx, {
        staffUserId: meta.staffUserId,
        action: 'delivery_request.create',
        entity: 'delivery_request',
        entityId: id,
        after: {
          driverId: driver.id,
          deliveryDate: body.deliveryDate,
          orderNumbers: numbers,
          replaces: body.replace?.requestId,
        },
        ip: meta.ip,
      });
      await this.requests.addOutbox(tx, 'driver.requested', { requestId: id });
    });
    return this.get(id);
  }

  /** The same link again. The time to answer stays as it was. */
  async resend(id: string, meta: StaffWriteMeta) {
    await this.change(id, meta, 'resend', async (tx, { request }) => {
      requireWaiting(request);
      if (Date.now() - request.updatedAt.getTime() < RESEND_AFTER_MS) {
        throw closed('The SMS was just sent. Try again in a minute.');
      }
      await this.requests.update(tx, id, {});
      await this.requests.addOutbox(tx, 'driver.requested', { requestId: id });
    });
    return this.get(id);
  }

  /** For a driver who says yes on the phone. */
  async confirmByPhone(id: string, meta: StaffWriteMeta) {
    await this.change(id, meta, 'confirm', async (tx, locked) => {
      requireWaiting(locked.request);
      await this.accept(tx, locked, meta.staffUserId);
    });
    return this.get(id);
  }

  /** Packages the driver already has are not taken back by this. */
  async cancel(id: string, reason: string, meta: StaffWriteMeta) {
    await this.change(id, meta, 'cancel', async (tx, { request, links }) => {
      const status = effectiveStatus(request);
      if (status !== 'waiting' && status !== 'accepted') {
        throw alreadyEnded(status);
      }
      const waiting = links.filter(
        ({ link }) => link.isCurrent && !link.handedOverAt,
      );
      if (waiting.length === 0) {
        throw closed('The driver already has these packages.');
      }
      await this.release(tx, request, waiting, reason, meta.staffUserId);
    });
    return this.get(id);
  }

  /** Call with the request locked and waiting. `staffUserId`: confirmed by phone. */
  async accept(
    tx: Transaction,
    { request, links }: LockedRequest,
    staffUserId: string | null,
  ) {
    const driver = await this.requests.lockDriver(tx, request.driverId);
    if (!driver?.driver.active || driver.company?.active === false) {
      throw closed('This driver is no longer active.');
    }
    const current = links.filter(({ link }) => link.isCurrent);
    await this.requests.update(tx, request.id, {
      status: 'accepted',
      respondedAt: new Date(),
      confirmedBy: staffUserId,
    });
    await this.requests.addOrderEvents(
      tx,
      current.map(({ link }) => link.orderId),
      'driver-confirmed',
      staffUserId ? `${request.driverName}, by phone` : request.driverName,
      staffUserId,
    );
    if (staffUserId) return;
    await this.requests.addOutbox(tx, 'driver.answered', {
      requestId: request.id,
      outcome: 'accepted',
      driverName: request.driverName,
      reason: null,
      orderNumbers: current.map(({ orderNumber }) => orderNumber),
    });
  }

  // Called by the orders module, with the order already locked.

  /** Two drivers must never be sent for the same order. */
  async requireFree(
    tx: Transaction,
    orders: { id: string; orderNumber: string }[],
  ) {
    const [busy] = await this.requests.currentFor(
      tx,
      orders.map((order) => order.id),
    );
    if (!busy) return;
    const order = orders.find((row) => row.id === busy.link.orderId)!;
    throw requestOpen(order.orderNumber, busy.request.driverName);
  }

  /** The drivers who confirmed, by order id. Fails when one has none. */
  async requireConfirmed(
    tx: Transaction,
    orders: { id: string; orderNumber: string }[],
  ) {
    const rows = await this.requests.currentFor(
      tx,
      orders.map((order) => order.id),
    );
    const byOrder = new Map(rows.map((row) => [row.link.orderId, row]));
    for (const order of orders) {
      if (byOrder.get(order.id)?.request.status !== 'accepted') {
        throw closed(`No driver has confirmed ${order.orderNumber} yet.`);
      }
    }
    return byOrder;
  }

  markHandedOver(tx: Transaction, linkId: string) {
    return this.requests.markHandedOver(tx, linkId);
  }

  /** The order was delivered, or came back to the shop. */
  finishOrder(tx: Transaction, orderId: string) {
    return this.requests.endLinkOfOrder(tx, orderId);
  }

  /** The order was cancelled. The rest of the driver's orders stay with them. */
  async dropOrder(
    tx: Transaction,
    order: { id: string; orderNumber: string },
    staffUserId: string,
  ) {
    const [current] = await this.requests.currentFor(tx, [order.id]);
    if (!current) return;
    // Another order of the same request may be cancelled at this moment.
    const request = await this.requests.lockRow(tx, current.request.id);
    await this.release(
      tx,
      request!,
      [{ link: current.link, orderNumber: order.orderNumber }],
      'Order cancelled',
      staffUserId,
    );
  }

  /** "Change driver": frees the orders and asks the next one in one step. */
  private async replace(
    tx: Transaction,
    old: NonNullable<CreateRequestBody['replace']>,
    orders: { id: string; orderNumber: string }[],
    meta: StaffWriteMeta,
  ) {
    const held = (
      await this.requests.currentFor(
        tx,
        orders.map((order) => order.id),
      )
    ).filter((row) => row.request.id === old.requestId);
    // Expired or refused in the meantime: nothing to take back.
    if (held.length === 0) return;
    const request = (await this.requests.lockRow(tx, old.requestId))!;
    if (request.status === 'accepted' && old.status === 'waiting') {
      throw closed(
        `${request.driverName} just accepted. Change the driver again if you still want someone else.`,
      );
    }
    await this.release(
      tx,
      request,
      held.map(({ link }) => ({
        link,
        orderNumber: orders.find((order) => order.id === link.orderId)!
          .orderNumber,
      })),
      'Another driver was chosen',
      meta.staffUserId,
    );
  }

  /** Takes these orders back. Any others of the request stay with the driver. */
  private async release(
    tx: Transaction,
    request: RequestRow,
    freed: LockedRequest['links'],
    reason: string,
    staffUserId: string,
  ) {
    await this.requests.endLinks(
      tx,
      freed.map(({ link }) => link.id),
    );
    const links = await this.requests.linksTx(tx, request.id);
    if (links.every((link) => !link.isCurrent && !link.handedOverAt)) {
      await this.requests.update(tx, request.id, {
        status: 'cancelled',
        reason,
      });
    }
    await this.requests.addOrderEvents(
      tx,
      freed.map(({ link }) => link.orderId),
      'driver-cancelled',
      `${request.driverName}: ${reason}`,
      staffUserId,
    );
    // Someone who never said yes has nothing to forget.
    if (request.status !== 'accepted') return;
    await this.requests.addOutbox(tx, 'driver.released', {
      requestId: request.id,
      orderNumbers: freed.map(({ orderNumber }) => orderNumber),
    });
  }

  private async change(
    id: string,
    meta: StaffWriteMeta,
    action: 'resend' | 'confirm' | 'cancel',
    work: (tx: Transaction, locked: LockedRequest) => Promise<void>,
  ) {
    await this.requests.transaction(async (tx) => {
      const locked = await this.requests.lockRequest(tx, id);
      if (!locked) throw requestNotFound();
      await work(tx, locked);
      await writeAudit(tx, {
        staffUserId: meta.staffUserId,
        action: `delivery_request.${action}`,
        entity: 'delivery_request',
        entityId: id,
        before: { status: locked.request.status },
        ip: meta.ip,
      });
    });
  }
}

function requireWaiting(request: RequestRow) {
  const status = effectiveStatus(request);
  if (status !== 'waiting') throw alreadyEnded(status);
}
