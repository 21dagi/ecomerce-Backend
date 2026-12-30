import { and, asc, eq, inArray, sql, type SQL } from 'drizzle-orm';
import { sha256Hex } from '../../common/crypto/tokens.js';
import { sqlRows } from '../../common/http/sql-rows.js';
import { fromCents, toCents } from '../../common/money/etb.js';
import type { Env } from '../../config/env.schema.js';
import { newLinkCode } from '../../modules/delivery-requests/driver-link.js';
import { quoteDelivery } from '../../modules/delivery/delivery-fee.js';
import type { Transaction } from '../database.client.js';
import {
  bankReceipts,
  campaigns,
  campaignVisits,
  chapaTransactions,
  customerFeedback,
  customers,
  deliveryCompanies,
  deliveryOrigins,
  deliveryPricing,
  deliveryRequestOrders,
  deliveryRequests,
  deliveryZones,
  drivers,
  driverVehicles,
  notifications,
  orderAttributions,
  orderEvents,
  orderItems,
  orders,
  payments,
  placeDistances,
  places,
  products,
  quoteEvents,
  quoteRequests,
  refundEvents,
  refunds,
  reviews,
  shipmentEvents,
  shipments,
  smsMessages,
  staffUsers,
  supportChatMessages,
  supportChatThreads,
  vehicleTypes,
  warrantyUnits,
  wishlists,
} from '../schema/index.js';
import {
  DEMO_ADDRESSES,
  DEMO_CAMPAIGNS,
  DEMO_CHATS,
  DEMO_COMPANIES,
  DEMO_CUSTOMERS,
  DEMO_DRIVERS,
  DEMO_FEEDBACK,
  DEMO_PLACES,
  DEMO_QUOTES,
  DEMO_REVIEWS,
} from './demo-data.js';

/** Every demo row has an id that starts like this, so all can be found again. */
const DEMO_ID = 'de300000-0000-4000-8000-';
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
/** Addis Ababa is UTC+3 all year. */
const ADDIS = 3 * HOUR;
/** Sales of this many days, so the last 30 can be compared with those before. */
const HISTORY_DAYS = 60;
const FIRST_ORDER_NUMBER = 1000;

type Stage = (typeof orders.$inferSelect)['stage'];
type Method = 'CHAPA' | 'BANK_TRANSFER' | 'COD';
type EventType = (typeof orderEvents.$inferInsert)['type'];

/** What happened with the driver of a packed order. */
type Asked = 'waiting' | 'accepted' | 'declined' | 'expired';

interface Plan {
  placedAt: Date;
  stage: Stage;
  method: Method;
  pickup?: boolean;
  /** Left out: paid, or cash that is still to come. */
  payment?: 'checking' | 'unpaid';
  asked?: Asked;
  refund?: 'requested' | 'refunded';
  customer?: number;
}

export class DemoError extends Error {}

/** The same numbers at every run, so a presentation can be rehearsed. */
function dice(seed: number) {
  // mulberry32
  let state = seed;
  const next = () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
  };
  return {
    chance: (part: number) => next() < part,
    between: (from: number, to: number) => from + next() * (to - from),
    pick: <T>(list: readonly T[]): T => list[Math.floor(next() * list.length)]!,
  };
}

const addisDay = (at: Date) =>
  new Date(at.getTime() + ADDIS).toISOString().slice(0, 10);
const phone = (group: number, index: number) =>
  `+2519000${String(group * 100 + index).padStart(5, '0')}`;

/**
 * Fills the shop with made-up customers, drivers and orders for a
 * presentation. Stock is not changed and no message is sent.
 */
export async function addDemo(tx: Transaction, env: Env, now = new Date()) {
  if (await hasDemo(tx)) {
    throw new DemoError('The demo data is already there. Remove it first.');
  }
  const setup = await readSetup(tx);
  const roll = dice(20_261);
  let lastId = 0;
  const id = () => DEMO_ID + (++lastId).toString(16).padStart(12, '0');
  const ago = (ms: number) => new Date(now.getTime() - ms);
  const staff = setup.staffId;

  // People -----------------------------------------------------------------
  const people = DEMO_CUSTOMERS.map((name, index) => ({
    id: id(),
    fullName: name,
    phone: phone(1, index),
    email: `${name.toLowerCase().replace(' ', '.')}@example.com`,
    createdAt: ago((HISTORY_DAYS + 5 - index) * DAY),
    lastOrderAt: null as Date | null,
    lastZoneName: null as string | null,
  }));
  await tx.insert(customers).values(people);

  const companies = DEMO_COMPANIES.map((company, index) => ({
    ...company,
    id: id(),
    phone: phone(3, index),
    active: company.status === 'approved',
    createdBy: company.status === 'approved' ? staff : null,
    reviewedBy: company.status === 'approved' ? staff : null,
    reviewedAt: company.status === 'approved' ? ago(50 * DAY) : null,
    applicantCustomerId: company.status === 'pending' ? people[2]!.id : null,
    createdAt: ago(company.status === 'pending' ? 5 * HOUR : 50 * DAY),
  }));
  await tx.insert(deliveryCompanies).values(companies);

  const team = DEMO_DRIVERS.map((driver, index) => {
    const approved = driver.status === 'approved';
    return {
      row: {
        id: id(),
        name: driver.name,
        phone: phone(2, index),
        companyId:
          driver.company === undefined ? null : companies[driver.company]!.id,
        availableDays: driver.days,
        status: driver.status,
        active: approved,
        createdBy: approved ? staff : null,
        reviewedBy: approved ? staff : null,
        reviewedAt: approved ? ago(45 * DAY) : null,
        applicantCustomerId: approved ? null : people[index]!.id,
        createdAt: ago(approved ? 45 * DAY : (index - 5) * 3 * HOUR),
      },
      companyName:
        driver.company === undefined ? null : companies[driver.company]!.name,
      vehicle: driver.vehicle,
    };
  });
  await tx.insert(drivers).values(team.map(({ row }) => row));
  await tx.insert(driverVehicles).values(
    team.map(({ row, vehicle: { type, plate, ...vehicle } }) => ({
      ...vehicle,
      id: id(),
      driverId: row.id,
      vehicleTypeId: setup.vehicleType(type),
      plate,
      plateReserved: plate !== null,
    })),
  );
  const approvedTeam = team.filter(({ row }) => row.status === 'approved');

  // Orders -----------------------------------------------------------------
  const plans = [...history(now, roll), ...openOrders(ago)].sort(
    (a, b) => a.placedAt.getTime() - b.placedAt.getTime(),
  );
  const numbers = await takeNumbers(
    tx,
    plans.map(({ placedAt }) => Number(addisDay(placedAt).slice(0, 4))),
  );

  const rows = {
    orders: [] as (typeof orders.$inferInsert)[],
    items: [] as (typeof orderItems.$inferInsert)[],
    events: [] as (typeof orderEvents.$inferInsert)[],
    payments: [] as (typeof payments.$inferInsert)[],
    chapa: [] as (typeof chapaTransactions.$inferInsert)[],
    receipts: [] as (typeof bankReceipts.$inferInsert)[],
    requests: [] as (typeof deliveryRequests.$inferInsert)[],
    links: [] as (typeof deliveryRequestOrders.$inferInsert)[],
    shipments: [] as (typeof shipments.$inferInsert)[],
    shipmentEvents: [] as (typeof shipmentEvents.$inferInsert)[],
    refunds: [] as (typeof refunds.$inferInsert)[],
    refundEvents: [] as (typeof refundEvents.$inferInsert)[],
    sms: [] as (typeof smsMessages.$inferInsert)[],
    attributions: [] as (typeof orderAttributions.$inferInsert)[],
    warranties: [] as (typeof warrantyUnits.$inferInsert)[],
    reviews: [] as (typeof reviews.$inferInsert)[],
  };
  const adCampaigns = DEMO_CAMPAIGNS.map((campaign) => ({
    ...campaign,
    id: id(),
    landingPath: '/market',
    createdAt: ago(40 * DAY),
  }));

  for (const [index, plan] of plans.entries()) {
    const orderNumber = numbers[index]!;
    const orderId = id();
    const person =
      plan.customer === undefined ? roll.pick(people) : people[plan.customer]!;
    const place = roll.pick(setup.places);
    const { placedAt, stage, method } = plan;
    const paid =
      plan.payment === undefined && (method !== 'COD' || stage === 'delivered');

    // Times: every step a little later, never in the future.
    let clock = placedAt.getTime();
    const later = (from: number, to: number) => {
      const step = roll.between(from, to) * MINUTE;
      clock = Math.min(clock + step, (clock + now.getTime()) / 2);
      return new Date(clock);
    };
    const reached = (wanted: Stage) =>
      ['new', 'confirmed', 'packed', 'dispatched', 'delivered'].indexOf(
        stage,
      ) >=
      ['new', 'confirmed', 'packed', 'dispatched', 'delivered'].indexOf(wanted);
    const event = (type: EventType, detail: string, at: Date, byStaff = true) =>
      rows.events.push({
        id: id(),
        orderId,
        type,
        detail,
        staffUserId: byStaff ? staff : null,
        createdAt: at,
      });

    event('placed', 'Order placed', placedAt, false);
    const paidAt = paid && method !== 'COD' ? later(3, 25) : null;
    if (paidAt) event('paid', 'Payment received', paidAt, method !== 'CHAPA');
    const confirmedAt = reached('confirmed') ? later(10, 70) : null;
    if (confirmedAt) event('confirmed', 'Order confirmed', confirmedAt);
    const packedAt = reached('packed') ? later(20, 180) : null;
    if (packedAt) event('packed', 'Packed and ready', packedAt);

    // The driver.
    const driven = !plan.pickup && packedAt !== null;
    const asked: Asked | undefined = !driven
      ? undefined
      : reached('dispatched')
        ? 'accepted'
        : plan.asked;
    let dispatchedAt: Date | null = null;
    let deliveredAt: Date | null = null;
    const requestId = id();
    const { row: driver, companyName } =
      approvedTeam[index % approvedTeam.length]!;
    if (asked) {
      const askedAt = later(2, 20);
      const answeredAt =
        asked === 'accepted' || asked === 'declined' ? later(2, 25) : null;
      if (reached('dispatched')) dispatchedAt = later(15, 70);
      if (reached('delivered')) deliveredAt = later(25, 110);
      rows.requests.push({
        id: requestId,
        driverId: driver.id,
        driverName: driver.name,
        driverPhone: driver.phone,
        companyName,
        deliveryDate: addisDay(stage === 'delivered' ? askedAt : now),
        status: asked,
        tokenHash:
          asked === 'waiting' || (asked === 'accepted' && !deliveredAt)
            ? sha256Hex(newLinkCode(env, requestId))
            : null,
        // A real request waits one hour. This one lasts for the presentation.
        expiresAt:
          asked === 'waiting'
            ? new Date(now.getTime() + 2 * DAY)
            : new Date(askedAt.getTime() + HOUR),
        respondedAt: answeredAt,
        reason: asked === 'declined' ? 'My motorcycle is being repaired' : null,
        staffUserId: staff,
        createdAt: askedAt,
        updatedAt: answeredAt ?? askedAt,
      });
      rows.links.push({
        id: id(),
        requestId,
        orderId,
        isCurrent:
          asked === 'waiting' || (asked === 'accepted' && !deliveredAt),
        handedOverAt: dispatchedAt,
        createdAt: askedAt,
      });
      event('driver-requested', driver.name, askedAt);
      if (asked === 'accepted') {
        event('driver-confirmed', driver.name, answeredAt!, false);
      } else if (asked === 'declined') {
        event(
          'driver-problem',
          `${driver.name} cannot deliver: My motorcycle is being repaired`,
          answeredAt!,
          false,
        );
      } else if (asked === 'expired') {
        event(
          'driver-problem',
          `${driver.name} did not answer in time`,
          new Date(Math.min(askedAt.getTime() + HOUR, now.getTime())),
          false,
        );
      }
      rows.sms.push({
        id: id(),
        orderId: null,
        deliveryRequestId: requestId,
        phone: driver.phone,
        templateKind: 'driver_request',
        body: `Gibe-market: new delivery to ${place.name}. (demo, not sent)`,
        provider: 'demo',
        providerStatus: 'test',
        createdAt: askedAt,
      });
    } else if (plan.pickup && stage === 'delivered') {
      deliveredAt = later(40, 300);
    }

    if (dispatchedAt) {
      const shipmentId = id();
      const receivedBy = deliveredAt ? person.fullName : null;
      rows.shipments.push({
        id: shipmentId,
        orderId,
        courierId: driver.id,
        courierName: driver.name,
        courierPhone: driver.phone,
        reference: `DLV-${orderNumber.split('-').at(-1)}`,
        expectedOn: addisDay(dispatchedAt),
        status: deliveredAt ? 'delivered' : 'in_transit',
        isCurrent: true,
        dispatchedAt,
        deliveredAt,
        receivedBy,
        staffUserId: staff,
        deliveryRequestId: requestId,
        createdAt: dispatchedAt,
      });
      const step = (
        type: 'assigned' | 'dispatched' | 'delivered',
        detail: string,
        at: Date,
      ) =>
        rows.shipmentEvents.push({
          id: id(),
          shipmentId,
          orderId,
          type,
          detail,
          staffUserId: staff,
          createdAt: at,
        });
      step('assigned', driver.name, dispatchedAt);
      step('dispatched', driver.name, dispatchedAt);
      event('dispatched', driver.name, dispatchedAt);
      if (deliveredAt) step('delivered', person.fullName, deliveredAt);
    }
    if (deliveredAt) {
      event('delivered', `Received by ${person.fullName}`, deliveredAt);
      if (method === 'COD') event('paid', 'Cash collected', deliveredAt);
    }
    const cancelledAt = stage === 'cancelled' ? later(30, 240) : null;
    const cancelReason = cancelledAt
      ? roll.pick(['Customer changed their mind', 'Ordered twice by mistake'])
      : null;
    if (cancelledAt) event('cancelled', cancelReason!, cancelledAt);

    // What was bought.
    const basket = [
      roll.pick(
        plan.refund
          ? setup.basket.filter(({ priceEtb }) => toCents(priceEtb) < 4_000_000)
          : setup.basket,
      ),
    ];
    if (!plan.refund && roll.chance(0.4)) {
      const extra = roll.pick(setup.basket);
      if (extra !== basket[0]) basket.push(extra);
    }
    let subtotal = 0;
    const firstItemId = id();
    for (const [line, product] of basket.entries()) {
      const quantity =
        toCents(product.priceEtb) < toCents('15000') && roll.chance(0.35)
          ? 2
          : 1;
      const total = toCents(product.priceEtb) * quantity;
      subtotal += total;
      rows.items.push({
        id: line === 0 ? firstItemId : id(),
        orderId,
        productId: product.id,
        productName: product.name,
        sku: product.sku,
        quantity,
        unitPriceEtb: product.priceEtb,
        lineTotalEtb: fromCents(total),
        createdAt: placedAt,
      });
    }
    const fee = plan.pickup ? '0.00' : place.quote.feeEtb;
    const total = fromCents(subtotal + toCents(fee));
    const paymentStatus =
      plan.refund === 'refunded'
        ? ('refunded' as const)
        : paid
          ? ('success' as const)
          : plan.payment === 'checking'
            ? ('awaiting_verification' as const)
            : ('pending' as const);
    const updatedAt =
      deliveredAt ??
      cancelledAt ??
      dispatchedAt ??
      packedAt ??
      confirmedAt ??
      placedAt;

    rows.orders.push({
      id: orderId,
      orderNumber,
      customerId: person.id,
      customerName: person.fullName,
      phone: person.phone,
      email: person.email,
      ...(plan.pickup
        ? {
            zoneId: setup.desk.id,
            deliveryZoneName: setup.desk.name,
            deliveryRegion: setup.desk.region,
            deliveryAddress: setup.desk.name,
            fulfillmentType: 'In-store pickup' as const,
          }
        : {
            placeId: place.id,
            placeName: place.name,
            placeLat: place.lat,
            placeLng: place.lng,
            deliveryKm: place.quote.km,
            deliveryKmEstimated: place.quote.estimated,
            pricePerKmEtb: setup.pricePerKmEtb,
            deliveryZoneName: place.name,
            deliveryAddress: roll.pick(DEMO_ADDRESSES),
            fulfillmentType: 'Delivery' as const,
          }),
      subtotalEtb: fromCents(subtotal),
      deliveryFeeEtb: fee,
      totalEtb: total,
      stage,
      paymentStatus,
      paymentMethod: method,
      paymentTiming: method === 'COD' ? 'post' : 'pre',
      placedAt,
      confirmedAt,
      packedAt,
      dispatchedAt,
      deliveredAt,
      cancelledAt,
      cancelReason,
      codCollectedAt: method === 'COD' ? deliveredAt : null,
      codCollectedBy: method === 'COD' && deliveredAt ? staff : null,
      createdAt: placedAt,
      updatedAt,
    });
    if (!person.lastOrderAt || person.lastOrderAt < placedAt) {
      person.lastOrderAt = placedAt;
      person.lastZoneName = plan.pickup ? setup.desk.name : place.name;
    }

    // The money.
    const paymentId = id();
    const settledAt = method === 'COD' ? deliveredAt : paidAt;
    const gatewayMethod =
      method === 'CHAPA' && paid
        ? roll.pick(['telebirr', 'telebirr', 'cbebirr', 'mpesa'])
        : null;
    const txRef = `demo-${paymentId}`;
    const reference = gatewayMethod ? `DEMO-${orderNumber}` : null;
    if (paidAt && gatewayMethod) {
      // Without the answer of Chapa, staff could not confirm the order.
      rows.chapa.push({
        id: id(),
        paymentId,
        orderId,
        source: 'verify',
        currency: 'ETB',
        amount: total,
        amountEtb: total,
        status: 'success',
        reference,
        txRef,
        paymentMethod: gatewayMethod,
        rawPayload: { demo: true },
        createdAt: paidAt,
      });
    }
    rows.payments.push({
      id: paymentId,
      orderId,
      method,
      txRef,
      gatewayReference: reference,
      amountEtb: total,
      status: paymentStatus,
      gatewayMethod,
      verifiedBy: settledAt && method !== 'CHAPA' ? staff : null,
      verifiedAt: settledAt && method !== 'CHAPA' ? settledAt : null,
      paidAt: settledAt,
      createdAt: placedAt,
    });
    if (method === 'BANK_TRANSFER' && plan.payment !== 'unpaid') {
      rows.receipts.push({
        id: id(),
        paymentId,
        orderId,
        payerName: person.fullName,
        bankName: roll.pick([
          'Commercial Bank of Ethiopia',
          'Awash Bank',
          'Dashen Bank',
          'Bank of Abyssinia',
        ]),
        transferReference: `DEMO${orderNumber.replace(/\D/g, '')}`,
        amountEtb: total,
        uploadedAt: new Date(
          Math.min(placedAt.getTime() + 2 * MINUTE, now.getTime()),
        ),
        reviewedBy: paidAt ? staff : null,
        reviewedAt: paidAt,
        decision: paidAt ? 'approved' : 'pending',
      });
    }
    if (plan.refund) {
      const refundId = id();
      const requestedAt = later(600, 1500);
      const refundedAt = plan.refund === 'refunded' ? later(300, 900) : null;
      const reason = 'The customer returned it unopened';
      rows.refunds.push({
        id: refundId,
        orderId,
        paymentId,
        amountEtb: total,
        reason,
        status: plan.refund,
        requestedBy: staff,
        requestedAt,
        refundedBy: refundedAt ? staff : null,
        refundedAt,
        createdAt: requestedAt,
      });
      rows.refundEvents.push({
        id: id(),
        refundId,
        type: 'requested',
        detail: reason,
        staffUserId: staff,
        createdAt: requestedAt,
      });
      event('refund-requested', reason, requestedAt);
      if (refundedAt) {
        rows.refundEvents.push({
          id: id(),
          refundId,
          type: 'refunded',
          detail: '',
          staffUserId: staff,
          createdAt: refundedAt,
        });
        event('refunded', `${total} ETB`, refundedAt);
      }
    }

    if (index % 5 === 0) {
      const campaign = adCampaigns[(index / 5) % adCampaigns.length]!;
      rows.attributions.push({
        orderId,
        campaignId: campaign.id,
        utmSource: campaign.source,
        utmMedium: campaign.medium,
        utmCampaign: campaign.code,
        landingUrl: '/market',
        createdAt: placedAt,
      });
    }
    const [first] = basket;
    if (stage === 'delivered' && deliveredAt && !plan.refund) {
      if (rows.warranties.length < 6 && index % 6 === 0) {
        const startsOn = addisDay(deliveredAt);
        rows.warranties.push({
          id: id(),
          serial: `DEMO-SN-${1001 + rows.warranties.length}`,
          orderId,
          orderNumber,
          orderItemId: firstItemId,
          productId: first!.id,
          productName: first!.name,
          customerName: person.fullName,
          phone: person.phone,
          startsOn,
          endsOn: addisDay(new Date(deliveredAt.getTime() + 365 * DAY)),
          createdAt: deliveredAt,
        });
      }
      const words = DEMO_REVIEWS[rows.reviews.length];
      const twice = rows.reviews.some(
        (review) =>
          review.customerId === person.id && review.productId === first!.id,
      );
      if (words && !twice && index % 3 === 0) {
        rows.reviews.push({
          id: id(),
          productId: first!.id,
          customerId: person.id,
          orderId,
          orderItemId: firstItemId,
          customerName: person.fullName,
          rating: words[0],
          comment: words[1],
          verifiedPurchase: true,
          createdAt: later(400, 2000),
        });
      }
    }
  }

  await tx
    .insert(campaigns)
    .values(adCampaigns.map(({ visits: _visits, ...campaign }) => campaign));
  await tx.insert(campaignVisits).values(
    adCampaigns.flatMap((campaign) =>
      Array.from({ length: campaign.visits }, (_, visit) => ({
        id: id(),
        campaignId: campaign.id,
        sessionKey: `demo-${campaign.code}-${visit}`,
        utmSource: campaign.source,
        utmMedium: campaign.medium,
        utmCampaign: campaign.code,
        landingUrl: '/market',
        createdAt: ago(roll.between(0.1, 35) * DAY),
      })),
    ),
  );
  await tx.insert(orders).values(rows.orders);
  await tx.insert(orderItems).values(rows.items);
  await tx.insert(orderEvents).values(rows.events);
  await tx.insert(payments).values(rows.payments);
  await tx.insert(chapaTransactions).values(rows.chapa);
  await tx.insert(bankReceipts).values(rows.receipts);
  await tx.insert(deliveryRequests).values(rows.requests);
  await tx.insert(deliveryRequestOrders).values(rows.links);
  await tx.insert(shipments).values(rows.shipments);
  await tx.insert(shipmentEvents).values(rows.shipmentEvents);
  await tx.insert(refunds).values(rows.refunds);
  await tx.insert(refundEvents).values(rows.refundEvents);
  await tx.insert(smsMessages).values(rows.sms);
  await tx.insert(orderAttributions).values(rows.attributions);
  await tx.insert(warrantyUnits).values(rows.warranties);
  await tx.insert(reviews).values(rows.reviews);
  await countRatings(tx, new Set(rows.reviews.map((row) => row.productId)));
  for (const person of people) {
    await tx
      .update(customers)
      .set({
        lastOrderAt: person.lastOrderAt,
        lastZoneName: person.lastZoneName,
      })
      .where(eq(customers.id, person.id));
  }

  // Conversations ----------------------------------------------------------
  for (const chat of DEMO_CHATS) {
    const person = people[chat.customer]!;
    const start = now.getTime() - chat.hoursAgo * HOUR;
    const messages = chat.lines.map(([sender, minute, body]) => ({
      sender,
      body,
      createdAt: new Date(start + minute * MINUTE),
    }));
    const lastBy = (who: string) =>
      messages.filter((message) => message.sender === who).at(-1)?.createdAt ??
      null;
    const threadId = id();
    await tx.insert(supportChatThreads).values({
      id: threadId,
      customerId: person.id,
      displayName: person.fullName,
      lastMessageAt: messages.at(-1)!.createdAt,
      // Whatever the customer wrote after the last answer is still unread.
      staffReadAt: lastBy('staff'),
      customerReadAt: messages.at(-1)!.createdAt,
      createdAt: new Date(start),
    });
    await tx.insert(supportChatMessages).values(
      messages.map((message) => ({
        ...message,
        id: id(),
        threadId,
        staffUserId: message.sender === 'staff' ? staff : null,
      })),
    );
  }

  await tx.insert(customerFeedback).values(
    DEMO_FEEDBACK.map(({ customer, daysAgo, ...feedback }) => ({
      ...feedback,
      id: id(),
      customerId: people[customer]!.id,
      phone: people[customer]!.phone,
      pagePath: '/market',
      handledBy: feedback.status === 'new' ? null : staff,
      resolvedAt:
        feedback.status === 'resolved' ? ago((daysAgo - 0.5) * DAY) : null,
      createdAt: ago(daysAgo * DAY),
    })),
  );
  for (const quote of DEMO_QUOTES) {
    const person = people[quote.customer]!;
    const quoteId = id();
    await tx.insert(quoteRequests).values({
      id: quoteId,
      company: quote.company,
      contactName: person.fullName,
      phone: person.phone,
      email: person.email,
      need: quote.need,
      status: quote.status,
      quotedTotalEtb: 'total' in quote ? quote.total : null,
      customerId: person.id,
      createdAt: ago(quote.daysAgo * DAY),
    });
    await tx.insert(quoteEvents).values({
      id: id(),
      quoteId,
      type: 'created',
      detail: quote.need,
      createdAt: ago(quote.daysAgo * DAY),
    });
  }
  await tx.insert(wishlists).values(
    people.flatMap((person, index) =>
      [0, 1].map((offset) => ({
        id: id(),
        customerId: person.id,
        productId:
          setup.products[(index * 2 + offset) % setup.products.length]!.id,
      })),
    ),
  );
  const newest = rows.orders.slice(-5);
  await tx.insert(notifications).values(
    newest.map((order) => ({
      id: id(),
      audience: 'staff' as const,
      kind: 'order' as const,
      title: 'New order',
      body: order.orderNumber,
      href: `/admin/orders/${order.orderNumber}`,
      entity: 'order',
      entityId: order.id,
      createdAt: order.placedAt,
    })),
  );

  return {
    customers: people.length,
    drivers: team.length,
    companies: companies.length,
    orders: rows.orders.length,
    chats: DEMO_CHATS.length,
    reviews: rows.reviews.length,
  };
}

/** Finished orders of the last two months, more of them every week. */
function history(now: Date, roll: ReturnType<typeof dice>): Plan[] {
  const midnight = Math.floor((now.getTime() + ADDIS) / DAY) * DAY - ADDIS;
  const plans: Plan[] = [];
  for (let day = HISTORY_DAYS - 1; day >= 2; day -= 1) {
    const count = roll.chance(0.75 - day / 150)
      ? roll.chance(0.45)
        ? 2
        : 1
      : 0;
    for (let order = 0; order < count; order += 1) {
      const method = roll.pick<Method>([
        'CHAPA',
        'CHAPA',
        'CHAPA',
        'BANK_TRANSFER',
        'COD',
      ]);
      const cancelled = roll.chance(0.07);
      plans.push({
        placedAt: new Date(midnight - day * DAY + roll.between(8.5, 20) * HOUR),
        stage: cancelled ? 'cancelled' : 'delivered',
        method,
        pickup: roll.chance(0.25),
        ...(cancelled ? { payment: 'unpaid' as const } : {}),
      });
    }
  }
  const paidByBank = plans.filter(
    (plan) => plan.stage === 'delivered' && plan.method === 'BANK_TRANSFER',
  );
  if (paidByBank[0]) paidByBank[0].refund = 'refunded';
  const recent = paidByBank.at(-1);
  if (recent && !recent.refund) recent.refund = 'requested';
  return plans;
}

/** One order for every step staff can show. */
function openOrders(ago: (ms: number) => Date): Plan[] {
  const plan = (hours: number, rest: Omit<Plan, 'placedAt'>): Plan => ({
    placedAt: ago(hours * HOUR),
    ...rest,
  });
  return [
    plan(0.3, { stage: 'new', method: 'CHAPA', customer: 1 }),
    plan(0.7, {
      stage: 'new',
      method: 'BANK_TRANSFER',
      payment: 'checking',
      customer: 0,
    }),
    plan(1.6, {
      stage: 'new',
      method: 'BANK_TRANSFER',
      payment: 'checking',
      customer: 6,
    }),
    plan(2.2, { stage: 'new', method: 'COD', customer: 9 }),
    plan(3, { stage: 'confirmed', method: 'CHAPA', customer: 4 }),
    plan(3.8, { stage: 'confirmed', method: 'COD', customer: 11 }),
    plan(4.5, {
      stage: 'packed',
      method: 'CHAPA',
      pickup: true,
      customer: 2,
    }),
    plan(5, { stage: 'packed', method: 'CHAPA', customer: 3 }),
    plan(5.6, { stage: 'packed', method: 'COD', customer: 7 }),
    plan(6, {
      stage: 'packed',
      method: 'CHAPA',
      asked: 'waiting',
      customer: 5,
    }),
    plan(7, {
      stage: 'packed',
      method: 'BANK_TRANSFER',
      asked: 'accepted',
      customer: 8,
    }),
    plan(8, {
      stage: 'packed',
      method: 'CHAPA',
      asked: 'declined',
      customer: 10,
    }),
    plan(9, {
      stage: 'packed',
      method: 'CHAPA',
      asked: 'expired',
      customer: 1,
    }),
    plan(9.5, { stage: 'dispatched', method: 'CHAPA', customer: 0 }),
    plan(10, { stage: 'dispatched', method: 'COD', customer: 4 }),
    plan(11, { stage: 'dispatched', method: 'BANK_TRANSFER', customer: 6 }),
    plan(26, { stage: 'delivered', method: 'CHAPA', customer: 9 }),
    plan(28, { stage: 'delivered', method: 'COD', customer: 2 }),
    plan(30, {
      stage: 'delivered',
      method: 'BANK_TRANSFER',
      pickup: true,
      customer: 5,
    }),
  ];
}

/** Real order numbers, so the next real order simply continues. */
async function takeNumbers(tx: Transaction, years: number[]) {
  const numbers: string[] = [];
  for (const year of [...new Set(years)].sort()) {
    const count = years.filter((other) => other === year).length;
    const [row] = sqlRows<{ last_value: number }>(
      await tx.execute(sql`
        insert into order_sequences as s (year, last_value)
        values (${year}::int, ${FIRST_ORDER_NUMBER + count}::int)
        on conflict (year) do update
          set last_value = s.last_value + ${count}::int
        returning last_value`),
    );
    const first = Number(row!.last_value) - count + 1;
    for (let index = 0; index < count; index += 1) {
      numbers.push(`GIBE-${year}-${first + index}`);
    }
  }
  return numbers;
}

/** What the demo builds on. All of it comes from the seed and the places. */
async function readSetup(tx: Transaction) {
  const [admin] = await tx
    .select({ id: staffUsers.id })
    .from(staffUsers)
    .where(
      and(eq(staffUsers.role, 'SUPER_ADMIN'), eq(staffUsers.isActive, true)),
    )
    .orderBy(asc(staffUsers.createdAt))
    .limit(1);
  if (!admin) throw new DemoError('Create an admin account first.');

  const catalog = await tx
    .select({
      id: products.id,
      name: products.name,
      sku: products.sku,
      priceEtb: products.priceEtb,
    })
    .from(products)
    .where(eq(products.status, 'active'))
    .orderBy(asc(products.slug));
  if (catalog.length === 0) {
    throw new DemoError(
      'There are no products. Run the seed with SEED_SAMPLE_DATA=true first.',
    );
  }
  // Mostly everyday products: servers would hide all other sales.
  const basket = catalog.flatMap((product) => {
    const price = toCents(product.priceEtb);
    if (price > toCents('150000')) return [product];
    return Array.from(
      { length: price > toCents('40000') ? 4 : 6 },
      () => product,
    );
  });

  const [prices] = await tx.select().from(deliveryPricing).limit(1);
  const nearby = prices
    ? (
        await tx
          .selectDistinctOn([places.name], {
            id: places.id,
            name: places.name,
            lat: places.lat,
            lng: places.lng,
            meters: placeDistances.meters,
            source: placeDistances.source,
          })
          .from(places)
          .innerJoin(placeDistances, eq(placeDistances.placeId, places.id))
          .innerJoin(
            deliveryOrigins,
            and(
              eq(deliveryOrigins.id, placeDistances.originId),
              eq(deliveryOrigins.status, 'active'),
            ),
          )
          .where(
            and(
              inArray(places.name, [...DEMO_PLACES]),
              eq(places.hidden, false),
            ),
          )
          .orderBy(asc(places.name), asc(placeDistances.meters))
      )
        .map((place) => ({ ...place, quote: quoteDelivery(place, prices) }))
        .filter((place) => place.quote.deliverable)
    : [];
  if (!prices || nearby.length === 0) {
    throw new DemoError(
      'The delivery places are not measured yet. Load them and wait a few minutes.',
    );
  }

  const [desk] = await tx
    .select()
    .from(deliveryZones)
    .where(eq(deliveryZones.active, true))
    .orderBy(asc(deliveryZones.createdAt))
    .limit(1);
  if (!desk) throw new DemoError('Add a collection point first.');

  const types = await tx
    .select({ id: vehicleTypes.id, code: vehicleTypes.code })
    .from(vehicleTypes);
  return {
    staffId: admin.id,
    products: catalog,
    basket,
    places: nearby,
    pricePerKmEtb: prices.pricePerKmEtb,
    desk,
    vehicleType(code: string) {
      const found = types.find((type) => type.code === code);
      if (!found) throw new DemoError('Run the seed first: no vehicle types.');
      return found.id;
    },
  };
}

const isDemo = (column: SQL) => sql`${column}::text like ${`${DEMO_ID}%`}`;

export async function hasDemo(tx: Transaction): Promise<boolean> {
  const rows = await tx.execute(
    sql`select 1 from customers where ${isDemo(sql`id`)} limit 1`,
  );
  return sqlRows(rows).length > 0;
}

/**
 * Takes the demo away again, with everything staff did to it since. When a
 * real order uses a demo driver, the database refuses and nothing changes.
 */
export async function removeDemo(tx: Transaction) {
  const ofOrder = isDemo(sql`order_id`);
  const reviewed = sqlRows<{ product_id: string }>(
    await tx.execute(
      sql`select distinct product_id from reviews where ${ofOrder} or ${isDemo(sql`id`)}`,
    ),
  ).map((row) => row.product_id);
  const requests = sql`(select id from delivery_requests where ${isDemo(sql`driver_id`)})`;
  const orderShipments = sql`(select id from shipments where ${ofOrder})`;
  const refundIds = sql`(select id from refunds where ${ofOrder})`;
  const paymentIds = sql`(select id from payments where ${ofOrder})`;
  const threads = sql`(select id from support_chat_threads where ${isDemo(sql`customer_id`)})`;
  const reviewIds = sql`(select id from reviews where ${ofOrder} or ${isDemo(sql`id`)})`;
  const quotes = sql`(select id from quote_requests where ${isDemo(sql`id`)})`;

  /** Children first. */
  const steps: [table: string, where: SQL][] = [
    ['notifications', isDemo(sql`entity_id`)],
    ['notifications', isDemo(sql`user_id`)],
    [
      'sms_messages',
      sql`${ofOrder} or shipment_id in ${orderShipments} or delivery_request_id in ${requests}`,
    ],
    ['shipment_events', sql`shipment_id in ${orderShipments} or ${ofOrder}`],
    ['shipments', ofOrder],
    ['delivery_request_orders', ofOrder],
    ['refund_events', sql`refund_id in ${refundIds}`],
    ['refunds', ofOrder],
    ['bank_receipts', ofOrder],
    ['payment_checks', sql`payment_id in ${paymentIds}`],
    ['chapa_transactions', sql`payment_id in ${paymentIds}`],
    ['payments', ofOrder],
    ['review_moderation_events', sql`review_id in ${reviewIds}`],
    ['reviews', sql`id in ${reviewIds}`],
    ['warranty_units', ofOrder],
    ['order_attributions', ofOrder],
    ['order_edit_history', ofOrder],
    ['order_events', ofOrder],
    ['stock_movements', ofOrder],
    ['order_items', ofOrder],
    ['orders', isDemo(sql`id`)],
    ['delivery_requests', isDemo(sql`driver_id`)],
    ['driver_request_totals', isDemo(sql`driver_id`)],
    ['driver_vehicles', isDemo(sql`driver_id`)],
    ['drivers', isDemo(sql`id`)],
    ['delivery_companies', isDemo(sql`id`)],
    ['support_chat_messages', sql`thread_id in ${threads}`],
    ['support_chat_threads', isDemo(sql`customer_id`)],
    ['customer_feedback', isDemo(sql`id`)],
    ['quote_events', sql`quote_id in ${quotes}`],
    ['quote_items', sql`quote_id in ${quotes}`],
    ['quote_requests', isDemo(sql`id`)],
    ['wishlists', isDemo(sql`customer_id`)],
    ['campaign_visits', isDemo(sql`campaign_id`)],
    ['campaigns', isDemo(sql`id`)],
    ['customers', isDemo(sql`id`)],
  ];
  for (const [table, where] of steps) {
    await tx.execute(sql`delete from ${sql.identifier(table)} where ${where}`);
  }
  await countRatings(tx, new Set(reviewed));
}

/** Works the stars out again from the reviews that are there now. */
async function countRatings(tx: Transaction, productIds: Set<string>) {
  for (const productId of productIds) {
    await tx.execute(
      sql`delete from product_rating_stats where product_id = ${productId}::uuid`,
    );
    await tx.execute(sql`
      insert into product_rating_stats (product_id, rating_avg, rating_count,
        rating1, rating2, rating3, rating4, rating5)
      select product_id, round(avg(rating), 2), count(*),
        count(*) filter (where rating = 1), count(*) filter (where rating = 2),
        count(*) filter (where rating = 3), count(*) filter (where rating = 4),
        count(*) filter (where rating = 5)
      from reviews
      where product_id = ${productId}::uuid and status = 'published'
      group by product_id`);
  }
}
