import { sql, type SQL } from 'drizzle-orm';
import type { PermissionCode } from '../../database/seed/permissions.data.js';
import type { ReportFilters, ReportName } from './dto/report.query.js';
import { narrowsProducts, salesColumns } from './report-scope.js';
import { iso, isTest, localDay, timestamp } from './report-sql.js';
import type { ReportWindow } from './report-window.js';

export type ColumnKind =
  'text' | 'number' | 'money' | 'percent' | 'date' | 'datetime';

export interface ReportColumn {
  /** The name the query gives this column. Also what a caller sorts by. */
  key: string;
  label: string;
  kind: ColumnKind;
  /** Added up under the table. */
  total?: boolean;
  /** In the Excel file, but not on the page. */
  exportOnly?: boolean;
}

export interface ReportContext {
  window: ReportWindow;
  filters: ReportFilters;
  show: 'all' | 'sold' | 'unsold';
  /** Customer names and phones need the permission to read orders. */
  showCustomers: boolean;
}

export interface ReportDefinition {
  title: string;
  columns: ReportColumn[];
  sort: { key: string; dir: 'asc' | 'desc' };
  permission?: PermissionCode;
  /** False when products cannot narrow this report. */
  byProduct: boolean;
  /**
   * Reads the tables of `reportScope`. Gives every column of the list, a unique
   * `key` per row, and whatever else the page needs to show the row.
   */
  query: (context: ReportContext) => SQL;
}

const text = (key: string, label: string, more: Partial<ReportColumn> = {}) =>
  ({ key, label, kind: 'text', ...more }) as ReportColumn;
const number = (key: string, label: string, total = true): ReportColumn => ({
  key,
  label,
  kind: 'number',
  total,
});
const money = (
  key: string,
  label: string,
  total = true,
  more: Partial<ReportColumn> = {},
): ReportColumn => ({ key, label, kind: 'money', total, ...more });
const share: ReportColumn = {
  key: 'share',
  label: 'Share of sales',
  kind: 'percent',
};
const day = (key: string, label: string): ReportColumn => ({
  key,
  label,
  kind: 'date',
});
const moment = (
  key: string,
  label: string,
  more: Partial<ReportColumn> = {},
): ReportColumn => ({ key, label, kind: 'datetime', ...more });

/** The words staff see, in the page and in the file. */
function words(expression: string, labels: Record<string, string>): SQL {
  const cases = Object.entries(labels).map(
    ([value, label]) => sql`when ${value} then ${label}`,
  );
  const of = sql.raw(expression);
  return sql`(case ${of} ${sql.join(cases, sql` `)} else ${of} end)`;
}

const METHODS = {
  chapa: 'Chapa',
  telebirr: 'Telebirr',
  cbe: 'CBE',
  cbebirr: 'CBE Birr',
  mpesa: 'M-Pesa',
  test: 'Test payment',
  cod: 'Cash on delivery',
  bank_transfer: 'Manual payment',
};
const STAGES = {
  new: 'New',
  confirmed: 'To pack',
  packed: 'Packed',
  dispatched: 'On the way',
  delivered: 'Delivered',
  cancelled: 'Cancelled',
};
const PAYMENT_STATES = {
  pending: 'Not paid',
  success: 'Paid',
  failed: 'Failed',
  awaiting_verification: 'Receipt to check',
  refunded: 'Refunded',
  reversed: 'Reversed',
};
const REFUND_STATES = {
  requested: 'Requested',
  accepted: 'To pay',
  refunded: 'Refunded',
  rejected: 'Rejected',
};
const DELIVERY_STATES = {
  assigned: 'Assigned',
  in_transit: 'On the way',
  delivered: 'Delivered',
  failed: 'Not delivered',
  cancelled: 'Cancelled',
};
const PRODUCT_STATES = {
  active: 'Active',
  draft: 'Draft',
  hidden: 'Hidden',
  archived: 'Archived',
};

/** Whole days since the last paid sale, or since the product was added. */
const idleDays = sql`floor(extract(epoch from now() - coalesce((
    select max(so.placed_at) from order_items si join orders so on so.id = si.order_id
    where si.product_id = p.id and so.payment_status = 'success'
      and not ${isTest('so')}
  ), p.created_at)) / 86400)::int`;

const shareOf = (column: string) =>
  sql.raw(
    `coalesce(100 * ${column} / nullif(sum(${column}) over (), 0), 0)::float8 as share`,
  );

/** Packages that left with a driver in the period, as `sh`. */
const sentIn = (window: ReportWindow) =>
  sql`coalesce(sh.dispatched_at, sh.created_at) >= ${timestamp(window.start)}
    and coalesce(sh.dispatched_at, sh.created_at) < ${timestamp(window.end)}`;

/** Categories and brands: the same figures for a different group. */
function groupQuery(group: {
  id: string;
  name: string;
  slug: string;
  empty: string;
}): SQL {
  const id = sql.raw(group.id);
  return sql`
    select coalesce(g.id::text, 'none') as key, g.id as "groupId", g.slug,
      coalesce(g.name, ${group.empty}) as name, g.products, g.unsold,
      coalesce(t.orders, 0) as orders, coalesce(t.ordered, 0) as ordered,
      coalesce(t.sold, 0) as sold, coalesce(t.sales, 0) as sales,
      ${shareOf('t.sales')}, coalesce(t.previous, 0) as previous,
      t.profit, g.in_stock as "inStock", g.value as "stockValue"
    from (
      select ${id} as id, ${sql.raw(group.name)} as name,
        ${sql.raw(group.slug)} as slug,
        (count(*) filter (where p.status = 'active'))::int as products,
        (count(*) filter (where p.status = 'active' and coalesce(s.sold, 0) = 0))::int as unsold,
        coalesce(sum(greatest(p.available, 0)) filter (where p.status = 'active'), 0)::int as in_stock,
        coalesce(sum(greatest(p.available, 0) * p.price_etb) filter (where p.status = 'active'), 0) as value
      from p left join s on s.product_id = p.id
      group by 1, 2, 3
      having count(*) filter (where p.status = 'active') > 0
        or coalesce(sum(s.ordered), 0) > 0
    ) g
    left join (
      select ${sql.raw(group.id.replace('p.', 'l.'))} as id, ${salesColumns}
      from l group by 1
    ) t on t.id is not distinct from g.id`;
}

const GROUP_COLUMNS = [
  number('products', 'Active products'),
  number('unsold', 'Sold nothing'),
  number('orders', 'Orders', false),
  number('ordered', 'Units ordered'),
  number('sold', 'Units sold'),
  money('sales', 'Sales ETB'),
  share,
  money('previous', 'Period before ETB'),
  money('profit', 'Profit ETB'),
  number('inStock', 'In stock'),
  money('stockValue', 'Stock value ETB'),
];

export const REPORT_TABLES: Record<ReportName, ReportDefinition> = {
  products: {
    title: 'Products',
    byProduct: true,
    sort: { key: 'sales', dir: 'desc' },
    columns: [
      text('name', 'Product'),
      text('sku', 'SKU', { exportOnly: true }),
      text('category', 'Category'),
      text('brand', 'Brand'),
      text('status', 'Status', { exportOnly: true }),
      day('registeredOn', 'Registered'),
      number('orders', 'Orders', false),
      number('ordered', 'Units ordered'),
      number('sold', 'Units sold'),
      money('sales', 'Sales ETB'),
      share,
      money('previous', 'Period before ETB'),
      money('profit', 'Profit ETB'),
      number('inStock', 'In stock'),
      number('idleDays', 'Days without a sale', false),
    ],
    query: ({ show }) => sql`
      select p.id::text as key, p.id as "productId", p.image, p.name, p.sku,
        p.category, p.brand, ${words('p.status', PRODUCT_STATES)} as status,
        ${localDay('p.created_at')} as "registeredOn",
        coalesce(s.orders, 0) as orders, coalesce(s.ordered, 0) as ordered,
        coalesce(s.sold, 0) as sold, coalesce(s.sales, 0) as sales,
        ${shareOf('s.sales')}, coalesce(s.previous, 0) as previous,
        s.profit, p.available as "inStock", ${idleDays} as "idleDays"
      from p left join s on s.product_id = p.id
      where (p.status = 'active' or s.ordered > 0)
        ${
          show === 'sold'
            ? sql`and s.sold > 0`
            : show === 'unsold'
              ? sql`and coalesce(s.sold, 0) = 0`
              : sql``
        }`,
  },

  categories: {
    title: 'Categories',
    byProduct: true,
    sort: { key: 'sales', dir: 'desc' },
    columns: [text('name', 'Category'), ...GROUP_COLUMNS],
    // Inside a chosen category, its subcategories.
    query: ({ filters }) =>
      groupQuery({
        id: filters.category ? 'p.category_id' : 'p.root_id',
        name: filters.category ? 'p.category' : 'p.root',
        slug: filters.category ? 'p.category_slug' : 'p.root_slug',
        empty: 'No category',
      }),
  },

  brands: {
    title: 'Brands',
    byProduct: true,
    sort: { key: 'sales', dir: 'desc' },
    columns: [text('name', 'Brand'), ...GROUP_COLUMNS],
    query: () =>
      groupQuery({
        id: 'p.brand_id',
        name: 'p.brand',
        slug: 'null::text',
        empty: 'No brand',
      }),
  },

  stock: {
    title: 'Stock',
    byProduct: true,
    sort: { key: 'daysLeft', dir: 'asc' },
    columns: [
      text('name', 'Product'),
      text('sku', 'SKU'),
      text('category', 'Category', { exportOnly: true }),
      text('brand', 'Brand', { exportOnly: true }),
      text('state', 'State'),
      number('inStock', 'Can be sold'),
      number('onHold', 'On hold'),
      number('lowAt', 'Low at', false),
      number('sold', 'Units sold'),
      number('daysLeft', 'Days left', false),
      money('value', 'Value ETB'),
      money('cost', 'Cost ETB'),
      moment('receivedAt', 'Last received'),
    ],
    // Paid orders and the ones that pay on delivery take stock.
    query: ({ window }) => sql`
      select u.id::text || coalesce(u.variant_id::text, '') as key,
        u.id as "productId", u.image, u.name, u.sku, u.category, u.brand,
        case when u.available <= 0 then 'Sold out'
          when u.available <= u.low_stock_at then 'Low' else 'In stock' end as state,
        u.available as "inStock", u.reserved as "onHold",
        u.low_stock_at as "lowAt", coalesce(x.units, 0)::int as sold,
        case when u.available <= 0 then 0
          else floor(u.available::numeric * ${window.days}::int / nullif(x.units, 0))::int
        end as "daysLeft",
        greatest(u.available, 0) * u.price as value,
        greatest(u.available, 0) * u.cost_etb as cost,
        ${iso('u.received_at')} as "receivedAt"
      from (
        select p.id, v.id as variant_id, p.image, p.category, p.brand,
          p.name || coalesce(', ' || v.name, '') as name,
          coalesce(v.sku, p.sku) as sku, p.low_stock_at, p.cost_etb,
          coalesce(v.stock_qty - v.reserved_qty, p.available)::int as available,
          coalesce(v.reserved_qty, p.reserved)::int as reserved,
          p.price_etb + coalesce(v.extra_etb, 0) as price,
          (select max(m.created_at) from stock_movements m
            where m.product_id = p.id and m.reason = 'Received'
              and (v.id is null or m.variant_id = v.id)) as received_at
        from p left join product_variants v on v.product_id = p.id and v.is_active
        where p.status = 'active'
      ) u
      left join (
        select product_id, variant_id, sum(quantity) as units from l
        where current and stage <> 'cancelled' and (paid or payment_timing = 'post')
        group by 1, 2
      ) x on x.product_id = u.id and x.variant_id is not distinct from u.variant_id`,
  },

  history: {
    title: 'Product history',
    byProduct: true,
    sort: { key: 'at', dir: 'desc' },
    columns: [
      moment('at', 'When'),
      text('name', 'Product'),
      text('sku', 'SKU', { exportOnly: true }),
      text('reason', 'What happened'),
      number('change', 'Change'),
      number('after', 'Stock after', false),
      text('reference', 'Order or receipt'),
      text('customer', 'Customer'),
      text('staff', 'By'),
      text('note', 'Note'),
    ],
    query: ({ window, showCustomers }) => sql`
      select m.id::text as key, m.product_id as "productId", p.image,
        ${iso('m.created_at')} as at, m.product_name as name, m.sku,
        m.reason::text as reason, m.delta as change, m.quantity_after as after,
        coalesce(ho.order_number, 'RCV-' || r.receipt_number) as reference,
        ho.order_number as "orderNumber",
        ${showCustomers ? sql.raw('ho.customer_name') : sql.raw('null::text')} as customer,
        st.full_name as staff,
        case when m.order_id is null then m.note end as note
      from stock_movements m join p on p.id = m.product_id
      left join orders ho on ho.id = m.order_id
      left join stock_receipts r on r.id = m.receipt_id
      left join staff_users st on st.id = m.staff_user_id
      where m.created_at >= ${timestamp(window.start)}
        and m.created_at < ${timestamp(window.end)}`,
  },

  prices: {
    title: 'Price changes',
    byProduct: true,
    sort: { key: 'at', dir: 'desc' },
    columns: [
      moment('at', 'When'),
      text('name', 'Product'),
      text('sku', 'SKU', { exportOnly: true }),
      money('before', 'Price before ETB', false),
      money('price', 'New price ETB', false),
      money('compare', 'Crossed-out price ETB', false),
      money('cost', 'Cost ETB', false),
      text('staff', 'By'),
    ],
    query: ({ window }) => sql`
      select h.id::text as key, h.product_id as "productId", p.image,
        ${iso('h.created_at')} as at,
        p.name || coalesce(', ' || v.name, '') as name, coalesce(v.sku, p.sku) as sku,
        h.before, h.price_etb as price, nullif(h.compare_etb, 0) as compare,
        h.cost_etb as cost, st.full_name as staff
      from (
        select *, lag(price_etb) over (
          partition by product_id, variant_id order by created_at, id) as before
        from product_price_history
      ) h join p on p.id = h.product_id
      left join product_variants v on v.id = h.variant_id
      left join staff_users st on st.id = h.staff_user_id
      where h.created_at >= ${timestamp(window.start)}
        and h.created_at < ${timestamp(window.end)}`,
  },

  orders: {
    title: 'Orders',
    byProduct: true,
    permission: 'orders.read',
    sort: { key: 'placedAt', dir: 'desc' },
    columns: [
      text('orderNumber', 'Order'),
      moment('placedAt', 'Placed'),
      text('customer', 'Customer'),
      text('phone', 'Phone', { exportOnly: true }),
      text('products', 'Products'),
      number('units', 'Units'),
      text('zone', 'Delivery area'),
      text('place', 'Place', { exportOnly: true }),
      text('address', 'Address', { exportOnly: true }),
      { ...number('km', 'Distance km', false), exportOnly: true },
      text('map', 'Map', { exportOnly: true }),
      text('method', 'Payment method'),
      text('timing', 'Pays', { exportOnly: true }),
      text('payment', 'Payment'),
      text('stage', 'Order status'),
      money('subtotal', 'Products ETB', true, { exportOnly: true }),
      money('discount', 'Discount ETB', true, { exportOnly: true }),
      money('delivery', 'Delivery ETB', true, { exportOnly: true }),
      money('total', 'Total ETB'),
      text('courier', 'Driver', { exportOnly: true }),
      text('tracking', 'Tracking', { exportOnly: true }),
      moment('deliveredAt', 'Delivered', { exportOnly: true }),
    ],
    query: () => sql`
      select od.id::text as key, od.order_number as "orderNumber",
        ${iso('od.placed_at')} as "placedAt", od.customer_name as customer, od.phone,
        (select string_agg(i.product_name || coalesce(', ' || i.variant_name, '')
            || ' x' || i.quantity, '; ' order by i.created_at, i.id)
          from order_items i where i.order_id = od.id) as products,
        od.units, od.delivery_zone_name as zone, od.place_name as place,
        od.delivery_address as address, od.delivery_km::float8 as km,
        'https://www.google.com/maps/search/?api=1&query=' || od.place_lat || ',' || od.place_lng as map,
        ${words('lower(od.payment_method::text)', METHODS)} as method,
        case when od.payment_timing = 'post' then 'On delivery' else 'Before delivery' end as timing,
        ${words('od.payment_status::text', PAYMENT_STATES)} as payment,
        ${words('od.stage::text', STAGES)} as stage,
        od.subtotal_etb as subtotal, od.discount_etb as discount,
        od.delivery_fee_etb as delivery, od.total_etb as total,
        sh.courier_name as courier, sh.reference as tracking,
        ${iso('od.delivered_at')} as "deliveredAt"
      from od left join lateral (
        select courier_name, reference from shipments
        where order_id = od.id and is_current limit 1
      ) sh on true
      where od.current`,
  },

  customers: {
    title: 'Customers',
    byProduct: true,
    permission: 'orders.read',
    sort: { key: 'spent', dir: 'desc' },
    columns: [
      text('name', 'Customer'),
      text('phone', 'Phone'),
      text('kind', 'New or returning'),
      number('orders', 'Orders'),
      number('paidOrders', 'Paid orders'),
      number('units', 'Units bought'),
      money('spent', 'Spent ETB'),
      money('average', 'Average order ETB', false),
      moment('lastOrderAt', 'Last order'),
    ],
    query: ({ window }) => sql`
      select c.buyer as key, c.name, c.phone,
        case when exists (
          select 1 from orders e
          where coalesce(e.customer_id::text, e.phone) = c.buyer
            and e.payment_status = 'success' and not ${isTest('e')}
            and e.placed_at < ${timestamp(window.start)}
        ) then 'Returning' else 'New' end as kind,
        c.orders, c.paid as "paidOrders", c.units, c.spent,
        round(c.spent / nullif(c.paid, 0), 2) as average,
        ${iso('c.last_at')} as "lastOrderAt"
      from (
        select buyer, (array_agg(customer_name order by placed_at desc))[1] as name,
          (array_agg(phone order by placed_at desc))[1] as phone,
          count(*)::int as orders, (count(*) filter (where paid))::int as paid,
          coalesce(sum(units) filter (where paid), 0)::int as units,
          coalesce(sum(amount) filter (where paid), 0) as spent,
          max(placed_at) as last_at
        from od where current group by 1
      ) c`,
  },

  payments: {
    title: 'Payment methods',
    byProduct: true,
    sort: { key: 'sales', dir: 'desc' },
    columns: [
      text('name', 'Payment method'),
      number('orders', 'Paid orders'),
      money('sales', 'Sales ETB'),
      share,
      money('average', 'Average order ETB', false),
      money('fees', 'Chapa fees ETB'),
      money('received', 'You receive ETB'),
    ],
    // A fee belongs to the whole order, so it is left out for some products only.
    query: ({ filters }) => sql`
      select m.name as key, m.name, m.orders, m.sales, ${shareOf('m.sales')},
        round(m.sales / nullif(m.orders, 0), 2) as average,
        ${narrowsProducts(filters) ? sql`null::numeric` : sql`m.fees`} as fees,
        ${narrowsProducts(filters) ? sql`null::numeric` : sql`m.sales - m.fees`} as received
      from (
        select ${words(`lower(coalesce(nullif(pay.gateway_method, ''), od.payment_method::text))`, METHODS)} as name,
          count(*)::int as orders, sum(od.amount) as sales,
          coalesce(sum(pay.fee), 0) as fees
        from od left join lateral (
          select t.gateway_method, (
            select ct.charge_etb from chapa_transactions ct
            where ct.payment_id = t.id and ct.charge_etb is not null
            order by ct.created_at desc limit 1) as fee
          from payments t where t.order_id = od.id and t.status = 'success'
          order by t.created_at desc limit 1
        ) pay on true
        where od.current and od.paid group by 1
      ) m`,
  },

  refunds: {
    title: 'Refunds',
    byProduct: true,
    permission: 'orders.read',
    sort: { key: 'requestedAt', dir: 'desc' },
    columns: [
      moment('requestedAt', 'Requested'),
      text('orderNumber', 'Order'),
      text('customer', 'Customer'),
      text('products', 'Products'),
      text('reason', 'Reason'),
      text('state', 'State'),
      moment('refundedAt', 'Paid back'),
      money('amount', 'Amount ETB'),
    ],
    query: ({ window }) => sql`
      select f.id::text as key, ${iso('f.requested_at')} as "requestedAt",
        ro.order_number as "orderNumber", ro.customer_name as customer,
        coalesce(
          (select string_agg(i.product_name || ' x' || fi.quantity, '; ')
            from refund_items fi join order_items i on i.id = fi.order_item_id
            where fi.refund_id = f.id),
          (select string_agg(i.product_name || ' x' || i.quantity, '; ')
            from order_items i where i.order_id = ro.id)
        ) as products,
        f.reason, ${words('f.status::text', REFUND_STATES)} as state,
        ${iso('f.refunded_at')} as "refundedAt", f.amount_etb as amount
      from refunds f join orders ro on ro.id = f.order_id
      where f.requested_at >= ${timestamp(window.start)}
        and f.requested_at < ${timestamp(window.end)}
        and exists (select 1 from order_items i join p on p.id = i.product_id
          where i.order_id = ro.id)`,
  },

  zones: {
    title: 'Delivery areas',
    byProduct: true,
    sort: { key: 'sales', dir: 'desc' },
    columns: [
      text('name', 'Delivery area'),
      number('km', 'Average km', false),
      number('orders', 'Orders'),
      number('paidOrders', 'Paid orders'),
      number('units', 'Units sold'),
      money('sales', 'Sales ETB'),
      share,
      money('average', 'Average order ETB', false),
      money('delivery', 'Delivery fees ETB'),
    ],
    query: () => sql`
      select z.name as key, z.name, z.km, z.orders,
        z.paid as "paidOrders", z.units, z.sales, ${shareOf('z.sales')},
        round(z.sales / nullif(z.paid, 0), 2) as average, z.delivery
      from (
        select delivery_zone_name as name,
          round(avg(delivery_km), 1)::float8 as km,
          count(*)::int as orders, (count(*) filter (where paid))::int as paid,
          coalesce(sum(units) filter (where paid), 0)::int as units,
          coalesce(sum(amount) filter (where paid), 0) as sales,
          coalesce(sum(delivery_fee_etb) filter (where paid), 0) as delivery
        from od where current group by 1
      ) z`,
  },

  drivers: {
    title: 'Drivers',
    byProduct: false,
    permission: 'drivers.read',
    sort: { key: 'delivered', dir: 'desc' },
    columns: [
      text('name', 'Driver'),
      text('company', 'Company'),
      text('phone', 'Phone', { exportOnly: true }),
      text('vehicle', 'Vehicle', { exportOnly: true }),
      text('plate', 'Plate', { exportOnly: true }),
      number('delivered', 'Delivered'),
      number('failed', 'Not delivered'),
      number('sent', 'Packages taken'),
      number('asked', 'Asked'),
      number('accepted', 'Accepted'),
      number('declined', 'Declined'),
      number('noAnswer', 'No answer'),
      number('withdrawn', 'Pulled out'),
      { ...number('cancelled', 'Cancelled by staff'), exportOnly: true },
      { key: 'rate', label: 'Accepts', kind: 'percent' },
      number('answerMinutes', 'Minutes to answer', false),
      moment('lastAt', 'Last delivery'),
    ],
    // Minutes count only answers through the link: a phone call is entered later.
    query: ({ window }) => sql`
      select d.id::text as key, d.id as "driverId", d.name, d.phone,
        coalesce(dc.name, 'Self') as company, vt.name as vehicle, dv.plate,
        a.asked, a.accepted, a.declined, a.unanswered as "noAnswer", a.withdrawn,
        a.cancelled,
        (100.0 * a.accepted / nullif(a.accepted + a.declined + a.unanswered + a.withdrawn, 0))::float8 as rate,
        round((a.seconds / nullif(a.answers, 0) / 60)::numeric, 1)::float8 as "answerMinutes",
        t.sent, t.delivered, t.failed, ${iso('t.last_at')} as "lastAt"
      from drivers d
      left join delivery_companies dc on dc.id = d.company_id
      left join driver_vehicles dv on dv.driver_id = d.id
      left join vehicle_types vt on vt.id = dv.vehicle_type_id
      cross join lateral (
        select sum(x.asked)::int as asked, sum(x.accepted)::int as accepted,
          sum(x.declined)::int as declined, sum(x.unanswered)::int as unanswered,
          sum(x.withdrawn)::int as withdrawn, sum(x.cancelled)::int as cancelled,
          sum(x.answers) as answers, sum(x.seconds) as seconds
        from (
          select count(*) as asked,
            count(*) filter (where dr.status = 'accepted') as accepted,
            count(*) filter (where dr.status = 'declined') as declined,
            count(*) filter (where dr.status = 'expired'
              or (dr.status = 'waiting' and dr.expires_at <= now())) as unanswered,
            count(*) filter (where dr.status = 'withdrawn') as withdrawn,
            count(*) filter (where dr.status = 'cancelled') as cancelled,
            count(*) filter (where dr.status in ('accepted', 'declined')
              and dr.confirmed_by is null) as answers,
            coalesce(sum(extract(epoch from dr.responded_at - dr.created_at))
              filter (where dr.status in ('accepted', 'declined')
                and dr.confirmed_by is null), 0) as seconds
          from delivery_requests dr
          where dr.driver_id = d.id
            and dr.created_at >= ${timestamp(window.start)}
            and dr.created_at < ${timestamp(window.end)}
          union all
          -- Requests deleted since then.
          select coalesce(sum(rt.declined + rt.expired + rt.withdrawn + rt.cancelled), 0),
            0, coalesce(sum(rt.declined), 0), coalesce(sum(rt.expired), 0),
            coalesce(sum(rt.withdrawn), 0), coalesce(sum(rt.cancelled), 0),
            coalesce(sum(rt.answers), 0), coalesce(sum(rt.answer_seconds), 0)
          from driver_request_totals rt
          where rt.driver_id = d.id
            and rt.day between ${window.from}::date and ${window.to}::date
        ) x
      ) a
      cross join lateral (
        select count(*)::int as sent,
          (count(*) filter (where sh.status = 'delivered'))::int as delivered,
          (count(*) filter (where sh.status = 'failed'))::int as failed,
          max(sh.delivered_at) as last_at
        from shipments sh where sh.courier_id = d.id and ${sentIn(window)}
      ) t
      where a.asked > 0 or t.sent > 0`,
  },

  deliveries: {
    title: 'Deliveries',
    byProduct: false,
    permission: 'orders.read',
    sort: { key: 'sentAt', dir: 'desc' },
    columns: [
      moment('sentAt', 'Handed over'),
      text('orderNumber', 'Order'),
      text('driver', 'Driver'),
      text('phone', 'Driver phone', { exportOnly: true }),
      text('company', 'Company'),
      text('state', 'State'),
      moment('endedAt', 'Ended'),
      { ...number('hours', 'Hours', false), exportOnly: true },
      text('reason', 'Why not'),
      { ...day('expectedOn', 'Delivery day'), exportOnly: true },
      text('zone', 'Delivery area'),
      text('place', 'Place', { exportOnly: true }),
      text('address', 'Address', { exportOnly: true }),
      number('km', 'Distance km', false),
      money('fee', 'Delivery fee ETB'),
    ],
    // The fee the customer paid for a delivery that was made, tests left out.
    query: ({ window }) => sql`
      select sh.id::text as key, ${iso('coalesce(sh.dispatched_at, sh.created_at)')} as "sentAt",
        ho.order_number as "orderNumber", sh.courier_name as driver,
        sh.courier_phone as phone,
        coalesce(dr.company_name, case when dr.id is not null then 'Self' end) as company,
        ho.delivery_zone_name as zone, ho.place_name as place,
        ho.delivery_address as address, ho.delivery_km::float8 as km,
        sh.expected_on::text as "expectedOn",
        ${words('sh.status::text', DELIVERY_STATES)} as state,
        ${iso('coalesce(sh.delivered_at, sh.failed_at)')} as "endedAt",
        round((extract(epoch from coalesce(sh.delivered_at, sh.failed_at)
          - coalesce(sh.dispatched_at, sh.created_at)) / 3600)::numeric, 1)::float8 as hours,
        sh.failure_reason as reason,
        case when sh.status = 'delivered' and not ${isTest('ho')}
          then ho.delivery_fee_etb end as fee
      from shipments sh join orders ho on ho.id = sh.order_id
      left join delivery_requests dr on dr.id = sh.delivery_request_id
      where ${sentIn(window)}`,
  },

  discounts: {
    title: 'Discount codes',
    byProduct: false,
    sort: { key: 'given', dir: 'desc' },
    columns: [
      text('name', 'Code'),
      number('uses', 'Uses'),
      number('paidOrders', 'Paid orders'),
      money('given', 'Given away ETB'),
      money('sales', 'Sales with it ETB'),
    ],
    query: () => sql`
      select d.id::text as key, d.code as name, count(*)::int as uses,
        (count(*) filter (where o.paid))::int as "paidOrders",
        coalesce(sum(r.amount_etb) filter (where o.paid), 0) as given,
        coalesce(sum(o.total_etb) filter (where o.paid), 0) as sales
      from discount_redemptions r join discount_codes d on d.id = r.discount_id
      join o on o.id = r.order_id and o.current
      group by d.id`,
  },

  campaigns: {
    title: 'Campaigns',
    byProduct: false,
    sort: { key: 'sales', dir: 'desc' },
    columns: [
      text('name', 'Campaign'),
      text('source', 'Source'),
      number('visits', 'Visits'),
      number('orders', 'Orders'),
      number('paidOrders', 'Paid orders'),
      { key: 'rate', label: 'Visits that bought', kind: 'percent' },
      money('sales', 'Sales ETB'),
    ],
    query: ({ window }) => sql`
      select c.id::text as key, c.name, c.source, v.visits,
        a.orders, a.paid as "paidOrders",
        coalesce(least(100.0 * a.paid / nullif(v.visits, 0), 100), 0)::float8 as rate, a.sales
      from campaigns c
      cross join lateral (
        select count(*)::int as visits from campaign_visits cv
        where cv.campaign_id = c.id
          and cv.created_at >= ${timestamp(window.start)}
          and cv.created_at < ${timestamp(window.end)}
      ) v
      cross join lateral (
        select count(*)::int as orders, (count(*) filter (where o.paid))::int as paid,
          coalesce(sum(o.total_etb) filter (where o.paid), 0) as sales
        from order_attributions oa join o on o.id = oa.order_id and o.current
        where oa.campaign_id = c.id
      ) a
      where c.active or v.visits > 0 or a.orders > 0`,
  },

  searches: {
    title: 'Searches',
    byProduct: false,
    sort: { key: 'searches', dir: 'desc' },
    columns: [
      text('name', 'Searched for'),
      number('searches', 'Searches'),
      number('found', 'Products found', false),
      moment('lastAt', 'Last searched'),
    ],
    query: ({ window }) => sql`
      select q.query_normalized as key, q.query_normalized as name,
        count(*)::int as searches,
        (array_agg(q.result_count order by q.created_at desc))[1] as found,
        ${iso('max(q.created_at)')} as "lastAt"
      from search_queries q
      where q.query_normalized <> ''
        and q.created_at >= ${timestamp(window.start)}
        and q.created_at < ${timestamp(window.end)}
      group by 1`,
  },
};
