import { Injectable } from '@nestjs/common';
import { moneyNumber, toMoney } from '../../common/money/etb.js';
import { addisDay } from '../../common/time/addis-today.js';
import { OrdersReadService } from '../orders/orders-read.service.js';
import { SupportChatRepository } from '../support-chat/support-chat.repository.js';
import { dashboardWindow, type DashboardWindow } from './dashboard-window.js';
import { DashboardRepository, type MetricRow } from './dashboard.repository.js';
import type { DashboardRange } from './dto/dashboard.query.js';

const DAY = 86_400_000;

/** What the store owner needs to see first: money, waiting work and stock. */
@Injectable()
export class DashboardService {
  constructor(
    private readonly data: DashboardRepository,
    private readonly orders: OrdersReadService,
    private readonly chats: SupportChatRepository,
  ) {}

  /**
   * How many items wait on each page the staff member may open. An order whose
   * driver still has time to answer is not work for staff.
   */
  async work(permissions: ReadonlySet<string>) {
    const [queue, applications, feedback, chats] = await Promise.all([
      this.data.queue(),
      permissions.has('drivers.approve') ? this.data.applications() : 0,
      permissions.has('feedback.manage') ? this.data.newFeedback() : 0,
      permissions.has('support.manage') ? this.chats.staffUnread() : null,
    ]);
    const only = (permission: string, count: number) =>
      permissions.has(permission) ? count : 0;
    return {
      confirm: only('orders.read', queue.confirm),
      receipts: only('payments.read', queue.proofs),
      dispatch: only(
        'orders.pack',
        queue.pack +
          queue.needsDriver +
          queue.smsFailed +
          queue.handOver +
          queue.pickup,
      ),
      refunds: only('refunds.request', queue.refunds),
      messages: chats?.messages ?? 0,
      applications,
      feedback,
    };
  }

  async get(range: DashboardRange, permissions: ReadonlySet<string>) {
    const window = dashboardWindow(range);
    const [
      totals,
      series,
      testOrders,
      outcomes,
      paymentMethods,
      categories,
      zones,
      products,
      stock,
      busyHours,
      steps,
      queue,
      applications,
      feedback,
      chats,
      recent,
    ] = await Promise.all([
      this.data.totals(window),
      this.data.series(window),
      this.data.testOrders(window),
      this.data.outcomes(window),
      this.data.paymentMethods(window),
      this.data.categories(window),
      this.data.zones(window),
      this.data.products(window),
      this.data.stock(),
      this.data.busyHours(window),
      this.data.steps(window),
      this.data.queue(),
      permissions.has('drivers.approve') ? this.data.applications() : null,
      permissions.has('feedback.manage') ? this.data.newFeedback() : null,
      permissions.has('support.manage') ? this.chats.staffUnread() : null,
      permissions.has('orders.read') ? this.orders.listRecent(6) : null,
    ]);
    const now = totals.find((row) => row.current);
    const before = totals.find((row) => !row.current);
    const pair = (pick: (row: MetricRow) => number) => ({
      value: now ? pick(now) : 0,
      previous: before ? pick(before) : 0,
    });

    return {
      range,
      today: addisDay(window.end),
      from: addisDay(window.start),
      previousFrom: addisDay(window.previousStart),
      previousTo: addisDay(window.previousEnd),
      unit: window.unit,
      metrics: {
        sales: pair((row) => moneyNumber(row.salesEtb)),
        orders: pair((row) => row.orders),
        average: pair(average),
        buyers: pair((row) => row.buyers),
      },
      returningBuyers: now?.returningBuyers ?? 0,
      testOrders,
      series: points(window, series),
      queue: {
        ...queue,
        confirmOldestAt: iso(queue.confirmOldestAt),
        confirmDueAt: iso(queue.confirmDueAt),
        proofsOldestAt: iso(queue.proofsOldestAt),
        unpaidDueAt: iso(queue.unpaidDueAt),
        packOldestAt: iso(queue.packOldestAt),
        needsDriverOldestAt: iso(queue.needsDriverOldestAt),
        waitingDriverDueAt: iso(queue.waitingDriverDueAt),
        handOverOldestAt: iso(queue.handOverOldestAt),
        pickupOldestAt: iso(queue.pickupOldestAt),
        onTheWayOldestAt: iso(queue.onTheWayOldestAt),
        applications,
        feedback,
        chats: chats && {
          messages: chats.messages,
          chats: chats.chats,
          oldestAt: iso(chats.oldestAt),
        },
      },
      outcomes,
      paymentMethods,
      categories,
      zones,
      products: products.map((row) => ({ ...row, image: row.image ?? '' })),
      stock: {
        outCount: stock[0]?.outCount ?? 0,
        lowCount: stock[0]?.lowCount ?? 0,
        items: stock.map(({ outCount: _, lowCount: __, ...row }) => ({
          ...row,
          image: row.image ?? '',
          daysLeft:
            row.sold30 > 0 && row.available > 0
              ? Math.floor(row.available / (row.sold30 / 30))
              : null,
        })),
      },
      busyHours,
      steps,
      recentOrders: recent?.items ?? null,
    };
  }
}

function average(row: MetricRow) {
  return row.paidOrders === 0
    ? 0
    : Number(toMoney(moneyNumber(row.salesEtb) / row.paidOrders));
}

/** One point per hour or day. Hours that have not come yet have no value. */
function points(
  window: DashboardWindow,
  rows: (MetricRow & { bucket: number })[],
) {
  const at = (bucket: number, current: boolean) => {
    const row = rows.find(
      (item) => item.bucket === bucket && item.current === current,
    );
    return {
      sales: row ? moneyNumber(row.salesEtb) : 0,
      orders: row?.orders ?? 0,
      average: row ? average(row) : 0,
      buyers: row?.buyers ?? 0,
    };
  };
  const step = window.unit === 'hour' ? 3_600_000 : DAY;
  return Array.from({ length: window.points }, (_, bucket) => {
    const start = new Date(window.start.getTime() + bucket * step);
    return {
      at: start.toISOString(),
      previousAt: new Date(
        window.previousStart.getTime() + bucket * step,
      ).toISOString(),
      current: start > window.end ? null : at(bucket, true),
      previous: at(bucket, false),
    };
  });
}

/** Raw queries give dates as text or as `Date`, depending on the column. */
function iso(value: string | Date | null) {
  return value === null ? null : new Date(value).toISOString();
}
