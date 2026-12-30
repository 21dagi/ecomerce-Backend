import { pgEnum } from 'drizzle-orm/pg-core';

// Every enum from docs/db/01-enums.md. The values are fixed: adding one is a
// migration, and existing values are never renamed or removed.

export const userKind = pgEnum('user_kind', ['customer', 'staff']);

export const staffRole = pgEnum('staff_role', [
  'SUPER_ADMIN',
  'CATALOG',
  'FINANCE',
  'DISPATCH',
]);

export const oauthProvider = pgEnum('oauth_provider', ['google']);

export const localeCode = pgEnum('locale_code', ['en', 'am', 'om']);

export const productStatus = pgEnum('product_status', [
  'active',
  'draft',
  'hidden',
  'archived',
]);

export const productCondition = pgEnum('product_condition', [
  'New',
  'Refurbished',
  'Used',
]);

export const termStatus = pgEnum('term_status', ['active', 'hidden']);

export const attributeType = pgEnum('attribute_type', [
  'text',
  'number',
  'select',
  'boolean',
]);

export const stockReason = pgEnum('stock_reason', [
  'Received',
  'Returned',
  'Damaged',
  'Count correction',
  'Product edit',
  'Order',
  'Order cancelled',
]);

export const reservationStatus = pgEnum('reservation_status', [
  'held',
  'consumed',
  'released',
]);

export const fulfillmentType = pgEnum('fulfillment_type', [
  'Delivery',
  'In-store pickup',
]);

export const orderStage = pgEnum('order_stage', [
  'new',
  'confirmed',
  'packed',
  'dispatched',
  'delivered',
  'cancelled',
]);

export const orderEventType = pgEnum('order_event_type', [
  'placed',
  'paid',
  'payment-failed',
  'confirmed',
  'packed',
  'dispatched',
  'delivered',
  'not-delivered',
  'cancelled',
  'refund-requested',
  'refund-accepted',
  'refund-rejected',
  'refunded',
  'edited',
  'note',
  'driver-requested',
  'driver-confirmed',
  'driver-problem',
  'driver-cancelled',
]);

export const paymentMethod = pgEnum('payment_method', [
  'CHAPA',
  'TELEBIRR',
  'CBE',
  'BANK_TRANSFER',
  'COD',
]);

/** `pre`: paid before the shop prepares it. `post`: paid at handover. */
export const paymentTiming = pgEnum('payment_timing', ['pre', 'post']);

export const paymentStatus = pgEnum('payment_status', [
  'pending',
  'success',
  'failed',
  'awaiting_verification',
  'refunded',
  'reversed',
]);

export const chapaStatus = pgEnum('chapa_status', [
  'success',
  'pending',
  'failed/cancelled',
  'refunded',
  'reversed',
]);

export const chapaMode = pgEnum('chapa_mode', ['test', 'live']);

export const chapaSource = pgEnum('chapa_source', [
  'initialize',
  'verify',
  'webhook',
  'callback',
]);

export const refundStatus = pgEnum('refund_status', [
  'requested',
  'accepted',
  'refunded',
  'rejected',
]);

export const shipmentStatus = pgEnum('shipment_status', [
  'assigned',
  'in_transit',
  'delivered',
  'failed',
  'cancelled',
]);

export const shipmentEventType = pgEnum('shipment_event_type', [
  'assigned',
  'dispatched',
  'delivered',
  'failed',
  'returned_to_packed',
  'note',
]);

/** Drivers and delivery companies. Staff entries start as `approved`. */
export const applicationStatus = pgEnum('application_status', [
  'pending',
  'approved',
  'rejected',
]);

export const vehicleField = pgEnum('vehicle_field', [
  'brand',
  'model',
  'color',
  'seats',
  'load_capacity',
  'engine_size',
]);

/** `withdrawn`: the driver accepted, then could not make it. */
export const deliveryRequestStatus = pgEnum('delivery_request_status', [
  'waiting',
  'accepted',
  'declined',
  'expired',
  'withdrawn',
  'cancelled',
]);

export const discountKind = pgEnum('discount_kind', ['percent', 'fixed']);

export const adStatus = pgEnum('ad_status', ['live', 'paused', 'draft']);

export const adEventType = pgEnum('ad_event_type', ['impression', 'click']);

export const reviewStatus = pgEnum('review_status', ['published', 'hidden']);

export const quoteStatus = pgEnum('quote_status', [
  'new',
  'quoted',
  'accepted',
  'closed',
]);

export const smsTemplateKind = pgEnum('sms_template_kind', [
  'order_placed',
  'payment_confirmed',
  'dispatched',
  'driver_request',
  'driver_cancelled',
  'application_approved',
  'application_rejected',
]);

export const notificationKind = pgEnum('notification_kind', [
  'order',
  'payment',
  'stock',
  'match',
  'system',
  'driver',
]);

export const mediaKind = pgEnum('media_kind', [
  'product',
  'brand',
  'ad',
  'category',
  'receipt',
  'staff_avatar',
  'customer_avatar',
  'driver_licence',
  'feedback',
  'refund',
]);

export const listingEventName = pgEnum('listing_event_name', [
  'listing_impression',
  'listing_click',
  'listing_compare',
  'add_to_cart',
  'checkout_start',
]);

export const exportStatus = pgEnum('export_status', [
  'queued',
  'running',
  'ready',
  'failed',
]);

export const loginResult = pgEnum('login_result', [
  'success',
  'failed',
  'locked',
  'disabled',
]);

export const feedbackTopic = pgEnum('feedback_topic', [
  'website',
  'products',
  'delivery',
  'payment',
  'support',
  'other',
]);

export const feedbackStatus = pgEnum('feedback_status', [
  'new',
  'in_progress',
  'resolved',
]);

export const placeKind = pgEnum('place_kind', [
  'area',
  'town',
  'building',
  'transport',
  'education',
  'health',
  'worship',
  'shop',
  'food',
  'hotel',
  'office',
  'park',
  'other',
]);

export const deliveryOriginStatus = pgEnum('delivery_origin_status', [
  'calculating',
  'active',
]);

/** `straight`: no road near the place, so the line on the map is used. */
export const distanceSource = pgEnum('distance_source', ['road', 'straight']);
