import { Injectable } from '@nestjs/common';
import { sha256Hex } from '../../common/crypto/tokens.js';
import { moneyNumber } from '../../common/money/etb.js';
import type { Transaction } from '../../database/database.client.js';
import {
  DeliveryRequestsRepository,
  type LockedRequest,
  type RequestRow,
} from './delivery-requests.repository.js';
import { DeliveryRequestsService } from './delivery-requests.service.js';
import { effectiveStatus } from './delivery-status.js';
import { linkOutlived } from './driver-link.js';
import { alreadyEnded, closed, requestNotFound } from './request-errors.js';

/** What a driver sees and does through the SMS link, without signing in. */
@Injectable()
export class DriverLinkService {
  constructor(
    private readonly requests: DeliveryRequestsRepository,
    private readonly staff: DeliveryRequestsService,
  ) {}

  /**
   * Reading never answers: phones open links on their own to preview them.
   * Customer details appear only while the driver has the order.
   */
  async view(code: string) {
    const request = await this.byCode(code);
    const [settings, rows] = await Promise.all([
      this.requests.settings(),
      this.requests.ordersOf(request.id),
    ]);
    const status = effectiveStatus(request);
    const current = rows.filter(({ link }) => link.isCurrent);
    const base = {
      driverName: request.driverName,
      deliveryDate: request.deliveryDate,
      storeName: settings?.storeName ?? 'Gibe',
      supportPhone: settings?.supportPhone ?? '',
    };
    const open = status === 'waiting' || status === 'accepted';
    if (!open) return { ...base, status };
    if (current.length === 0) return { ...base, status: 'done' as const };

    const items = await this.requests.itemsOf(
      current.map(({ order }) => order.id),
    );
    const shared = {
      ...base,
      note: request.note,
      pickupAddress: settings?.pickupAddress ?? settings?.pickupNote ?? '',
      orderCount: current.length,
      itemCount: items.reduce((sum, item) => sum + item.quantity, 0),
    };
    if (status === 'waiting') {
      const areas = new Map<string, { orders: number; km: number | null }>();
      for (const { order } of current) {
        const area = areas.get(order.deliveryZoneName);
        areas.set(order.deliveryZoneName, {
          orders: (area?.orders ?? 0) + 1,
          // The farthest order there. Null when no distance is known.
          km:
            order.deliveryKm === null
              ? (area?.km ?? null)
              : Math.max(area?.km ?? 0, order.deliveryKm),
        });
      }
      return {
        ...shared,
        status: 'waiting' as const,
        expiresAt: request.expiresAt,
        /** Counted here, so a wrong phone clock does not matter. */
        secondsLeft: Math.max(
          0,
          Math.floor((request.expiresAt.getTime() - Date.now()) / 1000),
        ),
        areas: [...areas].map(([name, area]) => ({ name, ...area })),
      };
    }
    return {
      ...shared,
      status: 'accepted' as const,
      canWithdraw: rows.every(({ link }) => !link.handedOverAt),
      orders: current.map(({ link, order }) => ({
        orderNumber: order.orderNumber,
        customerName: order.customerName,
        phone: order.phone,
        zone: order.deliveryZoneName,
        address: order.deliveryAddress,
        place:
          order.placeName !== null
            ? {
                name: order.placeName,
                lat: order.placeLat!,
                lng: order.placeLng!,
                km: order.deliveryKm!,
              }
            : null,
        items: items
          .filter((item) => item.orderId === order.id)
          .map(({ productName, variantName, quantity }) => ({
            productName,
            variantName,
            quantity,
          })),
        /** 0 when it is already paid. */
        cashToCollectEtb:
          order.paymentTiming === 'post' && order.paymentStatus !== 'success'
            ? moneyNumber(order.totalEtb)
            : 0,
        handedOver: link.handedOverAt !== null,
      })),
    };
  }

  accept(code: string) {
    return this.answer(code, 'accepted', (tx, locked) =>
      this.staff.accept(tx, locked, null),
    );
  }

  decline(code: string, reason: string | null) {
    return this.answer(code, 'declined', (tx, locked) =>
      this.leave(tx, locked, 'declined', reason),
    );
  }

  /** After accepting, and only while the shop still has every package. */
  withdraw(code: string, reason: string) {
    return this.answer(code, 'withdrawn', async (tx, locked) => {
      if (locked.links.some(({ link }) => link.handedOverAt)) {
        throw closed('You already have the packages. Please call the shop.');
      }
      await this.leave(tx, locked, 'withdrawn', reason);
    });
  }

  /** Decides once: whoever locks the request first wins. */
  private async answer(
    code: string,
    outcome: 'accepted' | 'declined' | 'withdrawn',
    work: (tx: Transaction, locked: LockedRequest) => Promise<void>,
  ) {
    const { id } = await this.byCode(code);
    await this.requests.transaction(async (tx) => {
      const locked = await this.requests.lockRequest(tx, id);
      if (!locked) throw requestNotFound();
      const status = effectiveStatus(locked.request);
      // A second tap on the same button is not an error.
      if (status === outcome) return;
      const from = outcome === 'withdrawn' ? 'accepted' : 'waiting';
      if (status !== from) throw alreadyEnded(status);
      if (!locked.links.some(({ link }) => link.isCurrent)) {
        throw closed('These orders are already finished.');
      }
      await work(tx, locked);
    });
    return this.view(code);
  }

  private async leave(
    tx: Transaction,
    { request, links }: LockedRequest,
    outcome: 'declined' | 'withdrawn',
    reason: string | null,
  ) {
    const current = links.filter(({ link }) => link.isCurrent);
    await this.requests.update(tx, request.id, {
      status: outcome,
      respondedAt: new Date(),
      reason,
    });
    await this.requests.endLinks(
      tx,
      current.map(({ link }) => link.id),
    );
    const what = outcome === 'declined' ? 'declined' : 'cannot make it';
    await this.requests.addOrderEvents(
      tx,
      current.map(({ link }) => link.orderId),
      'driver-problem',
      `${request.driverName} ${what}${reason ? `: ${reason}` : ''}`,
      null,
    );
    await this.requests.addOutbox(tx, 'driver.answered', {
      requestId: request.id,
      outcome,
      driverName: request.driverName,
      reason,
      orderNumbers: current.map(({ orderNumber }) => orderNumber),
    });
  }

  private async byCode(code: string): Promise<RequestRow> {
    const request = await this.requests.findByTokenHash(sha256Hex(code));
    if (!request || linkOutlived(request)) throw requestNotFound();
    return request;
  }
}
