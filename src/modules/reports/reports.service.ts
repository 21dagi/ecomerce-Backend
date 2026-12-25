import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, inArray, isNull, ne, or, sql } from 'drizzle-orm';
import { addisDay, addisToday } from '../../common/time/addis-today.js';
import { toMoney } from '../../common/money/etb.js';
import type { Database } from '../../database/database.client.js';
import { DB } from '../../database/database.tokens.js';
import {
  campaignVisits,
  campaigns,
  categories,
  discountRedemptions,
  orderAttributions,
  orderEvents,
  orderItems,
  orders,
  payments,
  products,
  productVariants,
  refunds,
} from '../../database/schema/index.js';
import { OrdersReadService } from '../orders/orders-read.service.js';

@Injectable()
export class ReportsService {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly reads: OrdersReadService,
  ) {}

  async dashboard() {
    const today = addisToday();
    const all = await this.db.select().from(orders);
    const testOrders = await this.testOrderIds();
    const paidToday = all.filter(
      (row) =>
        row.paymentStatus === 'success' &&
        addisDay(row.placedAt) === today &&
        !testOrders.has(row.id),
    );
    const placedToday = all.filter((row) => addisDay(row.placedAt) === today);
    const toConfirm = all.filter(
      (row) => row.stage === 'new' && row.paymentStatus === 'success',
    );
    const salesChart = lastDays(7).map((day) => ({
      day: day.slice(5),
      salesEtb: Number(
        toMoney(
          all
            .filter(
              (row) =>
                row.paymentStatus === 'success' &&
                addisDay(row.placedAt) === day &&
                !testOrders.has(row.id),
            )
            .reduce((sum, row) => sum + Number(row.totalEtb), 0),
        ),
      ),
    }));
    const events = await this.db
      .select({
        event: orderEvents,
        orderNumber: orders.orderNumber,
        customerName: orders.customerName,
      })
      .from(orderEvents)
      .innerJoin(orders, eq(orders.id, orderEvents.orderId))
      .orderBy(desc(orderEvents.createdAt))
      .limit(8);
    const recent = (await this.reads.listAdmin()).items.slice(0, 5);
    const lowStock = await this.lowStock();
    return {
      today,
      dailySalesEtb: toMoney(
        paidToday.reduce((sum, row) => sum + Number(row.totalEtb), 0),
      ),
      paymentsToConfirm: toConfirm.length,
      lowStockCount: lowStock.length,
      ordersToday: placedToday.length,
      salesChart,
      recentActivity: events.map((row) => ({
        id: row.event.id,
        type: row.event.type,
        detail: row.event.detail ?? '',
        at: row.event.createdAt.toISOString(),
        orderNumber: row.orderNumber,
        customerName: row.customerName,
      })),
      recentOrders: recent,
      lowStock,
    };
  }

  async activity(q?: string) {
    const rows = await this.db
      .select({
        event: orderEvents,
        orderNumber: orders.orderNumber,
        customerName: orders.customerName,
        phone: orders.phone,
      })
      .from(orderEvents)
      .innerJoin(orders, eq(orders.id, orderEvents.orderId))
      .orderBy(desc(orderEvents.createdAt))
      .limit(500);
    const needle = q?.trim().toLowerCase();
    const items = rows
      .map((row) => ({
        id: row.event.id,
        type: row.event.type,
        detail: row.event.detail ?? '',
        at: row.event.createdAt.toISOString(),
        private: row.event.isPrivate,
        orderNumber: row.orderNumber,
        customerName: row.customerName,
        phone: row.phone,
      }))
      .filter((row) => {
        if (!needle) return true;
        return (
          row.orderNumber.toLowerCase().includes(needle) ||
          row.customerName.toLowerCase().includes(needle) ||
          row.phone.toLowerCase().includes(needle) ||
          row.type.includes(needle)
        );
      });
    return { items };
  }

  async sales(from?: string, to?: string) {
    const start = from || addisToday();
    const end = to || addisToday();
    const testOrders = await this.testOrderIds();
    const paid = (await this.db.select().from(orders)).filter((row) => {
      const day = addisDay(row.placedAt);
      return (
        row.paymentStatus === 'success' &&
        day >= start &&
        day <= end &&
        !testOrders.has(row.id)
      );
    });
    const paidIds = paid.map((row) => row.id);
    const byDay = new Map<string, { orders: number; salesEtb: number }>();
    for (const row of paid) {
      const day = addisDay(row.placedAt);
      const current = byDay.get(day) ?? { orders: 0, salesEtb: 0 };
      current.orders += 1;
      current.salesEtb += Number(row.totalEtb);
      byDay.set(day, current);
    }
    const methodRows = await this.db
      .select({
        method: payments.method,
        gatewayMethod: payments.gatewayMethod,
        orders: sql<number>`count(*)::int`,
        amountEtb: sql<string>`coalesce(sum(${payments.amountEtb}), 0)`,
      })
      .from(payments)
      .innerJoin(orders, eq(orders.id, payments.orderId))
      .where(
        and(
          eq(payments.status, 'success'),
          or(
            inArray(payments.method, ['BANK_TRANSFER', 'COD']),
            isNull(payments.mode),
            ne(payments.mode, 'test'),
          ),
          paidIds.length ? inArray(orders.id, paidIds) : sql`false`,
        ),
      )
      .groupBy(payments.method, payments.gatewayMethod);
    const productRows = await this.db
      .select({
        productId: orderItems.productId,
        name: orderItems.productName,
        quantity: sql<number>`coalesce(sum(${orderItems.quantity}), 0)::int`,
        salesEtb: sql<string>`coalesce(sum(${orderItems.lineTotalEtb}), 0)`,
        categoryId: products.categoryId,
        categoryName: categories.name,
      })
      .from(orderItems)
      .innerJoin(orders, eq(orders.id, orderItems.orderId))
      .leftJoin(products, eq(products.id, orderItems.productId))
      .leftJoin(categories, eq(categories.id, products.categoryId))
      .where(
        and(
          eq(orders.paymentStatus, 'success'),
          sql`${orders.stage} <> 'cancelled'`,
          paidIds.length ? inArray(orders.id, paidIds) : sql`false`,
        ),
      )
      .groupBy(
        orderItems.productId,
        orderItems.productName,
        products.categoryId,
        categories.name,
      );
    const campaignRows = await this.db.select().from(campaigns);
    const visitRows = await this.db
      .select({
        campaignId: campaignVisits.campaignId,
        createdAt: campaignVisits.createdAt,
      })
      .from(campaignVisits);
    const visits = new Map<string, number>();
    for (const row of visitRows) {
      if (!row.campaignId) continue;
      const day = addisDay(row.createdAt);
      if (day < start || day > end) continue;
      visits.set(row.campaignId, (visits.get(row.campaignId) ?? 0) + 1);
    }
    const attributed = await this.db
      .select({
        campaignId: orderAttributions.campaignId,
        orders: sql<number>`count(*)::int`,
        salesEtb: sql<string>`coalesce(sum(${orders.totalEtb}), 0)`,
      })
      .from(orderAttributions)
      .innerJoin(orders, eq(orders.id, orderAttributions.orderId))
      .where(
        and(
          eq(orders.paymentStatus, 'success'),
          paidIds.length ? inArray(orders.id, paidIds) : sql`false`,
        ),
      )
      .groupBy(orderAttributions.campaignId);
    const discounts = await this.db
      .select({
        uses: sql<number>`count(*)::int`,
        amountEtb: sql<string>`coalesce(sum(${discountRedemptions.amountEtb}), 0)`,
      })
      .from(discountRedemptions)
      .innerJoin(orders, eq(orders.id, discountRedemptions.orderId))
      .where(paidIds.length ? inArray(orders.id, paidIds) : sql`false`);
    const refundRows = (await this.db.select().from(refunds)).filter((row) => {
      const day = addisDay(row.requestedAt);
      return day >= start && day <= end;
    });
    const waiting = (await this.db.select().from(orders)).filter(
      (row) =>
        (row.stage === 'new' && row.paymentStatus === 'success') ||
        row.stage === 'confirmed' ||
        row.stage === 'packed',
    );
    const customers = await this.db
      .select({
        phone: orders.phone,
        orders: sql<number>`count(*)::int`,
        spentEtb: sql<string>`coalesce(sum(${orders.totalEtb}), 0)`,
      })
      .from(orders)
      .where(
        and(
          eq(orders.paymentStatus, 'success'),
          paidIds.length ? inArray(orders.id, paidIds) : sql`false`,
        ),
      )
      .groupBy(orders.phone);
    const listed = await this.reads.listAdmin();
    return {
      from: start,
      to: end,
      days: [...byDay.entries()].map(([day, value]) => ({
        day,
        orders: value.orders,
        salesEtb: toMoney(value.salesEtb),
      })),
      paymentMethods: methodRows.map((row) => ({
        method: row.method,
        gatewayMethod: row.gatewayMethod ?? '',
        orders: row.orders,
        amountEtb: toMoney(row.amountEtb),
      })),
      products: productRows.map((row) => ({
        productId: row.productId,
        name: row.name,
        quantity: row.quantity,
        salesEtb: toMoney(row.salesEtb),
      })),
      categories: Object.values(
        productRows.reduce<Record<string, { name: string; quantity: number; salesEtb: number }>>(
          (acc, row) => {
            const key = row.categoryId ?? 'none';
            const current = acc[key] ?? {
              name: row.categoryName ?? 'Uncategorised',
              quantity: 0,
              salesEtb: 0,
            };
            current.quantity += row.quantity;
            current.salesEtb += Number(row.salesEtb);
            acc[key] = current;
            return acc;
          },
          {},
        ),
      ).map((row) => ({ ...row, salesEtb: toMoney(row.salesEtb) })),
      campaigns: campaignRows.map((row) => ({
        id: row.id,
        name: row.name,
        code: row.code,
        visits: visits.get(row.id) ?? 0,
        orders: attributed.find((item) => item.campaignId === row.id)?.orders ?? 0,
        salesEtb: toMoney(
          attributed.find((item) => item.campaignId === row.id)?.salesEtb ?? '0',
        ),
      })),
      discounts: {
        uses: discounts[0]?.uses ?? 0,
        amountEtb: toMoney(discounts[0]?.amountEtb ?? '0'),
      },
      refunds: {
        requested: refundRows.filter((row) => row.status === 'requested').length,
        completed: refundRows.filter((row) => row.status === 'refunded').length,
      },
      waiting: {
        confirm: waiting.filter(
          (row) => row.stage === 'new' && row.paymentStatus === 'success',
        ).length,
        pack: waiting.filter((row) => row.stage === 'confirmed').length,
        dispatch: waiting.filter((row) => row.stage === 'packed').length,
      },
      repeatCustomers: customers
        .filter((row) => row.orders > 1)
        .map((row) => ({
          phone: row.phone,
          orders: row.orders,
          spentEtb: toMoney(row.spentEtb),
        })),
      orders: listed.items.filter((order) => {
        const day = addisDay(new Date(order.createdAt));
        return day >= start && day <= end;
      }),
      lowStock: await this.lowStock(),
    };
  }

  async exportCsv() {
    const listed = (await this.reads.listAdmin()).items;
    const header = [
      'Order',
      'Date',
      'Status',
      'Customer',
      'Phone',
      'Zone',
      'Address',
      'Items',
      'Subtotal ETB',
      'Delivery ETB',
      'Total ETB',
      'Payment method',
      'Payment status',
      'Chapa reference',
      'Transaction',
      'Chapa fee ETB',
      'Courier',
      'Tracking',
    ];
    const lines = [
      header.join(','),
      ...listed.map((order) =>
        [
          order.orderNumber,
          order.createdAt,
          order.stage,
          csv(order.customerName),
          order.phone,
          csv(order.deliveryZone),
          csv(order.deliveryAddress),
          csv(order.items.map((item) => `${item.productName} x${item.quantity}`).join('; ')),
          order.subtotalEtb,
          order.deliveryFeeEtb,
          order.totalEtb,
          order.paymentMethod,
          order.paymentStatus,
          csv(order.payment.reference),
          csv(order.txRef),
          order.payment.charge,
          csv(order.shipment?.courierName ?? ''),
          csv(order.shipment?.reference ?? ''),
        ].join(','),
      ),
    ];
    return lines.join('\n');
  }

  private async testOrderIds() {
    const rows = await this.db
      .select({ orderId: payments.orderId })
      .from(payments)
      .where(and(eq(payments.mode, 'test'), eq(payments.method, 'CHAPA')));
    return new Set(rows.map((row) => row.orderId));
  }

  private async lowStock() {
    const productRows = await this.db
      .select()
      .from(products)
      .where(eq(products.status, 'active'));
    const variants = await this.db.select().from(productVariants);
    const items: Array<{
      productId: string;
      variantId: string | null;
      name: string;
      sku: string;
      availableQty: number;
      lowStockAt: number;
    }> = [];
    for (const product of productRows) {
      const own = variants.filter(
        (row) => row.productId === product.id && row.isActive,
      );
      if (own.length > 0) {
        for (const variant of own) {
          const available = variant.stockQty - variant.reservedQty;
          if (available > 0 && available <= product.lowStockAt) {
            items.push({
              productId: product.id,
              variantId: variant.id,
              name: `${product.name}, ${variant.name}`,
              sku: variant.sku,
              availableQty: available,
              lowStockAt: product.lowStockAt,
            });
          }
        }
      } else {
        const available = product.stockQty - product.reservedQty;
        if (available > 0 && available <= product.lowStockAt) {
          items.push({
            productId: product.id,
            variantId: null,
            name: product.name,
            sku: product.sku,
            availableQty: available,
            lowStockAt: product.lowStockAt,
          });
        }
      }
    }
    return items;
  }
}

function lastDays(count: number): string[] {
  const days: string[] = [];
  const now = Date.now();
  for (let index = count - 1; index >= 0; index--) {
    days.push(addisDay(new Date(now - index * 86_400_000)));
  }
  return days;
}

function csv(value: string) {
  if (/[",\n]/.test(value)) return `"${value.replaceAll('"', '""')}"`;
  return value;
}
