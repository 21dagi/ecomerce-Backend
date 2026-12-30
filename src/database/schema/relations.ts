import { defineRelations } from 'drizzle-orm';
import * as schema from './tables.js';

/**
 * Relations for Drizzle's relational queries (`db.query.*`). They mirror the
 * foreign keys and change nothing in the database. Every relation names its
 * columns, so none depends on inference. Polymorphic ids (sessions,
 * notifications, login events, media uploaders) have no relation.
 */
export const relations = defineRelations(schema, (r) => ({
  // Identity
  customers: {
    oauthAccounts: r.many.customerOauthAccounts({
      from: r.customers.id,
      to: r.customerOauthAccounts.customerId,
    }),
    preferences: r.one.customerPreferences({
      from: r.customers.id,
      to: r.customerPreferences.customerId,
    }),
    tags: r.many.customerTags({
      from: r.customers.id,
      to: r.customerTags.customerId,
    }),
    addresses: r.many.customerAddresses({
      from: r.customers.id,
      to: r.customerAddresses.customerId,
    }),
    orders: r.many.orders({ from: r.customers.id, to: r.orders.customerId }),
    reviews: r.many.reviews({ from: r.customers.id, to: r.reviews.customerId }),
  },
  customerOauthAccounts: {
    customer: r.one.customers({
      from: r.customerOauthAccounts.customerId,
      to: r.customers.id,
      optional: false,
    }),
  },
  customerPreferences: {
    customer: r.one.customers({
      from: r.customerPreferences.customerId,
      to: r.customers.id,
      optional: false,
    }),
  },
  customerTags: {
    customer: r.one.customers({
      from: r.customerTags.customerId,
      to: r.customers.id,
      optional: false,
    }),
  },
  customerAddresses: {
    customer: r.one.customers({
      from: r.customerAddresses.customerId,
      to: r.customers.id,
      optional: false,
    }),
    place: r.one.places({
      from: r.customerAddresses.placeId,
      to: r.places.id,
    }),
  },
  guestIdentities: {
    customer: r.one.customers({
      from: r.guestIdentities.customerId,
      to: r.customers.id,
    }),
  },
  roles: {
    permissions: r.many.permissions({
      from: r.roles.id.through(r.rolePermissions.roleId),
      to: r.permissions.id.through(r.rolePermissions.permissionId),
    }),
    staffUsers: r.many.staffUsers({
      from: r.roles.code,
      to: r.staffUsers.role,
    }),
  },
  permissions: {
    roles: r.many.roles({
      from: r.permissions.id.through(r.rolePermissions.permissionId),
      to: r.roles.id.through(r.rolePermissions.roleId),
    }),
  },
  staffUsers: {
    roleDetails: r.one.roles({
      from: r.staffUsers.role,
      to: r.roles.code,
      optional: false,
    }),
  },

  // Catalog
  brands: {
    products: r.many.products({ from: r.brands.id, to: r.products.brandId }),
    logo: r.one.mediaFiles({ from: r.brands.logoMediaId, to: r.mediaFiles.id }),
  },
  categories: {
    parent: r.one.categories({
      from: r.categories.parentId,
      to: r.categories.id,
      alias: 'category_parent',
    }),
    children: r.many.categories({
      from: r.categories.id,
      to: r.categories.parentId,
      alias: 'category_parent',
    }),
    products: r.many.products({
      from: r.categories.id,
      to: r.products.categoryId,
    }),
    navItems: r.many.categoryNavItems({
      from: r.categories.id,
      to: r.categoryNavItems.categoryId,
    }),
    attributes: r.many.attributes({
      from: r.categories.id.through(r.categoryAttributes.categoryId),
      to: r.attributes.id.through(r.categoryAttributes.attributeId),
    }),
    featuredImage: r.one.mediaFiles({
      from: r.categories.featuredImageMediaId,
      to: r.mediaFiles.id,
    }),
  },
  categoryNavItems: {
    category: r.one.categories({
      from: r.categoryNavItems.categoryId,
      to: r.categories.id,
      optional: false,
    }),
    brand: r.one.brands({ from: r.categoryNavItems.brandId, to: r.brands.id }),
  },
  attributes: {
    options: r.many.attributeOptions({
      from: r.attributes.id,
      to: r.attributeOptions.attributeId,
    }),
  },
  attributeOptions: {
    attribute: r.one.attributes({
      from: r.attributeOptions.attributeId,
      to: r.attributes.id,
      optional: false,
    }),
  },
  categoryAttributes: {
    category: r.one.categories({
      from: r.categoryAttributes.categoryId,
      to: r.categories.id,
      optional: false,
    }),
    attribute: r.one.attributes({
      from: r.categoryAttributes.attributeId,
      to: r.attributes.id,
      optional: false,
    }),
  },
  products: {
    brand: r.one.brands({ from: r.products.brandId, to: r.brands.id }),
    category: r.one.categories({
      from: r.products.categoryId,
      to: r.categories.id,
    }),
    images: r.many.productImages({
      from: r.products.id,
      to: r.productImages.productId,
    }),
    attributeValues: r.many.productAttributeValues({
      from: r.products.id,
      to: r.productAttributeValues.productId,
    }),
    extraSpecs: r.many.productExtraSpecs({
      from: r.products.id,
      to: r.productExtraSpecs.productId,
    }),
    accessories: r.many.productAccessories({
      from: r.products.id,
      to: r.productAccessories.productId,
    }),
    tags: r.many.productTags({
      from: r.products.id,
      to: r.productTags.productId,
    }),
    variants: r.many.productVariants({
      from: r.products.id,
      to: r.productVariants.productId,
    }),
    priceHistory: r.many.productPriceHistory({
      from: r.products.id,
      to: r.productPriceHistory.productId,
    }),
    ratingStats: r.one.productRatingStats({
      from: r.products.id,
      to: r.productRatingStats.productId,
    }),
    salesStats: r.one.productSalesStats({
      from: r.products.id,
      to: r.productSalesStats.productId,
    }),
    reviews: r.many.reviews({ from: r.products.id, to: r.reviews.productId }),
  },
  productImages: {
    product: r.one.products({
      from: r.productImages.productId,
      to: r.products.id,
      optional: false,
    }),
    media: r.one.mediaFiles({
      from: r.productImages.mediaId,
      to: r.mediaFiles.id,
      optional: false,
    }),
  },
  productAttributeValues: {
    product: r.one.products({
      from: r.productAttributeValues.productId,
      to: r.products.id,
      optional: false,
    }),
    attribute: r.one.attributes({
      from: r.productAttributeValues.attributeId,
      to: r.attributes.id,
      optional: false,
    }),
  },
  productExtraSpecs: {
    product: r.one.products({
      from: r.productExtraSpecs.productId,
      to: r.products.id,
      optional: false,
    }),
  },
  productAccessories: {
    product: r.one.products({
      from: r.productAccessories.productId,
      to: r.products.id,
      optional: false,
    }),
  },
  productTags: {
    product: r.one.products({
      from: r.productTags.productId,
      to: r.products.id,
      optional: false,
    }),
  },
  productVariants: {
    product: r.one.products({
      from: r.productVariants.productId,
      to: r.products.id,
      optional: false,
    }),
  },
  productPriceHistory: {
    product: r.one.products({
      from: r.productPriceHistory.productId,
      to: r.products.id,
      optional: false,
    }),
    variant: r.one.productVariants({
      from: r.productPriceHistory.variantId,
      to: r.productVariants.id,
    }),
  },
  productRatingStats: {
    product: r.one.products({
      from: r.productRatingStats.productId,
      to: r.products.id,
      optional: false,
    }),
  },
  productSalesStats: {
    product: r.one.products({
      from: r.productSalesStats.productId,
      to: r.products.id,
      optional: false,
    }),
  },

  // Inventory
  stockMovements: {
    product: r.one.products({
      from: r.stockMovements.productId,
      to: r.products.id,
      optional: false,
    }),
    variant: r.one.productVariants({
      from: r.stockMovements.variantId,
      to: r.productVariants.id,
    }),
    order: r.one.orders({ from: r.stockMovements.orderId, to: r.orders.id }),
    receipt: r.one.stockReceipts({
      from: r.stockMovements.receiptId,
      to: r.stockReceipts.id,
    }),
  },
  stockReservations: {
    order: r.one.orders({
      from: r.stockReservations.orderId,
      to: r.orders.id,
    }),
    orderItem: r.one.orderItems({
      from: r.stockReservations.orderItemId,
      to: r.orderItems.id,
    }),
    customer: r.one.customers({
      from: r.stockReservations.customerId,
      to: r.customers.id,
    }),
    product: r.one.products({
      from: r.stockReservations.productId,
      to: r.products.id,
      optional: false,
    }),
    variant: r.one.productVariants({
      from: r.stockReservations.variantId,
      to: r.productVariants.id,
    }),
  },

  // Shopper lists
  carts: {
    items: r.many.cartItems({ from: r.carts.id, to: r.cartItems.cartId }),
    customer: r.one.customers({ from: r.carts.customerId, to: r.customers.id }),
    guest: r.one.guestIdentities({
      from: r.carts.guestId,
      to: r.guestIdentities.id,
    }),
  },
  cartItems: {
    cart: r.one.carts({
      from: r.cartItems.cartId,
      to: r.carts.id,
      optional: false,
    }),
    product: r.one.products({
      from: r.cartItems.productId,
      to: r.products.id,
      optional: false,
    }),
    variant: r.one.productVariants({
      from: r.cartItems.variantId,
      to: r.productVariants.id,
    }),
  },
  wishlists: {
    product: r.one.products({
      from: r.wishlists.productId,
      to: r.products.id,
      optional: false,
    }),
  },
  compareLists: {
    items: r.many.compareItems({
      from: r.compareLists.id,
      to: r.compareItems.compareListId,
    }),
  },
  compareItems: {
    compareList: r.one.compareLists({
      from: r.compareItems.compareListId,
      to: r.compareLists.id,
      optional: false,
    }),
    product: r.one.products({
      from: r.compareItems.productId,
      to: r.products.id,
      optional: false,
    }),
  },
  recentlyViewed: {
    product: r.one.products({
      from: r.recentlyViewed.productId,
      to: r.products.id,
      optional: false,
    }),
  },

  // Orders and shipping
  orders: {
    customer: r.one.customers({
      from: r.orders.customerId,
      to: r.customers.id,
    }),
    zone: r.one.deliveryZones({
      from: r.orders.zoneId,
      to: r.deliveryZones.id,
    }),
    place: r.one.places({
      from: r.orders.placeId,
      to: r.places.id,
      optional: false,
    }),
    discount: r.one.discountCodes({
      from: r.orders.discountId,
      to: r.discountCodes.id,
    }),
    items: r.many.orderItems({ from: r.orders.id, to: r.orderItems.orderId }),
    events: r.many.orderEvents({
      from: r.orders.id,
      to: r.orderEvents.orderId,
    }),
    editHistory: r.many.orderEditHistory({
      from: r.orders.id,
      to: r.orderEditHistory.orderId,
    }),
    payments: r.many.payments({ from: r.orders.id, to: r.payments.orderId }),
    shipments: r.many.shipments({
      from: r.orders.id,
      to: r.shipments.orderId,
    }),
    deliveryRequestOrders: r.many.deliveryRequestOrders({
      from: r.orders.id,
      to: r.deliveryRequestOrders.orderId,
    }),
    refunds: r.many.refunds({ from: r.orders.id, to: r.refunds.orderId }),
    reservations: r.many.stockReservations({
      from: r.orders.id,
      to: r.stockReservations.orderId,
    }),
    attribution: r.one.orderAttributions({
      from: r.orders.id,
      to: r.orderAttributions.orderId,
    }),
    discountRedemption: r.one.discountRedemptions({
      from: r.orders.id,
      to: r.discountRedemptions.orderId,
    }),
  },
  orderItems: {
    order: r.one.orders({
      from: r.orderItems.orderId,
      to: r.orders.id,
      optional: false,
    }),
    product: r.one.products({
      from: r.orderItems.productId,
      to: r.products.id,
      optional: false,
    }),
    variant: r.one.productVariants({
      from: r.orderItems.variantId,
      to: r.productVariants.id,
    }),
  },
  orderEvents: {
    order: r.one.orders({
      from: r.orderEvents.orderId,
      to: r.orders.id,
      optional: false,
    }),
    staffUser: r.one.staffUsers({
      from: r.orderEvents.staffUserId,
      to: r.staffUsers.id,
    }),
  },
  orderEditHistory: {
    order: r.one.orders({
      from: r.orderEditHistory.orderId,
      to: r.orders.id,
      optional: false,
    }),
  },
  deliveryCompanies: {
    drivers: r.many.drivers({
      from: r.deliveryCompanies.id,
      to: r.drivers.companyId,
    }),
    applicant: r.one.customers({
      from: r.deliveryCompanies.applicantCustomerId,
      to: r.customers.id,
    }),
  },
  drivers: {
    company: r.one.deliveryCompanies({
      from: r.drivers.companyId,
      to: r.deliveryCompanies.id,
    }),
    vehicleDetails: r.one.driverVehicles({
      from: r.drivers.id,
      to: r.driverVehicles.driverId,
    }),
    licence: r.one.mediaFiles({
      from: r.drivers.licenceMediaId,
      to: r.mediaFiles.id,
    }),
    applicant: r.one.customers({
      from: r.drivers.applicantCustomerId,
      to: r.customers.id,
    }),
    requests: r.many.deliveryRequests({
      from: r.drivers.id,
      to: r.deliveryRequests.driverId,
    }),
    shipments: r.many.shipments({
      from: r.drivers.id,
      to: r.shipments.courierId,
    }),
  },
  driverVehicles: {
    driver: r.one.drivers({
      from: r.driverVehicles.driverId,
      to: r.drivers.id,
      optional: false,
    }),
    type: r.one.vehicleTypes({
      from: r.driverVehicles.vehicleTypeId,
      to: r.vehicleTypes.id,
      optional: false,
    }),
  },
  vehicleTypes: {
    options: r.many.vehicleOptions({
      from: r.vehicleTypes.id,
      to: r.vehicleOptions.vehicleTypeId,
    }),
  },
  deliveryRequests: {
    driver: r.one.drivers({
      from: r.deliveryRequests.driverId,
      to: r.drivers.id,
      optional: false,
    }),
    orders: r.many.deliveryRequestOrders({
      from: r.deliveryRequests.id,
      to: r.deliveryRequestOrders.requestId,
    }),
    messages: r.many.smsMessages({
      from: r.deliveryRequests.id,
      to: r.smsMessages.deliveryRequestId,
    }),
  },
  deliveryRequestOrders: {
    request: r.one.deliveryRequests({
      from: r.deliveryRequestOrders.requestId,
      to: r.deliveryRequests.id,
      optional: false,
    }),
    order: r.one.orders({
      from: r.deliveryRequestOrders.orderId,
      to: r.orders.id,
      optional: false,
    }),
  },
  shipments: {
    order: r.one.orders({
      from: r.shipments.orderId,
      to: r.orders.id,
      optional: false,
    }),
    courier: r.one.drivers({
      from: r.shipments.courierId,
      to: r.drivers.id,
    }),
    deliveryRequest: r.one.deliveryRequests({
      from: r.shipments.deliveryRequestId,
      to: r.deliveryRequests.id,
    }),
    events: r.many.shipmentEvents({
      from: r.shipments.id,
      to: r.shipmentEvents.shipmentId,
    }),
  },
  shipmentEvents: {
    shipment: r.one.shipments({
      from: r.shipmentEvents.shipmentId,
      to: r.shipments.id,
      optional: false,
    }),
  },

  // Payments
  payments: {
    order: r.one.orders({
      from: r.payments.orderId,
      to: r.orders.id,
      optional: false,
    }),
    chapaTransactions: r.many.chapaTransactions({
      from: r.payments.id,
      to: r.chapaTransactions.paymentId,
    }),
    checks: r.many.paymentChecks({
      from: r.payments.id,
      to: r.paymentChecks.paymentId,
    }),
    bankReceipts: r.many.bankReceipts({
      from: r.payments.id,
      to: r.bankReceipts.paymentId,
    }),
    refunds: r.many.refunds({ from: r.payments.id, to: r.refunds.paymentId }),
  },
  chapaTransactions: {
    payment: r.one.payments({
      from: r.chapaTransactions.paymentId,
      to: r.payments.id,
      optional: false,
    }),
  },
  paymentChecks: {
    payment: r.one.payments({
      from: r.paymentChecks.paymentId,
      to: r.payments.id,
      optional: false,
    }),
  },
  bankReceipts: {
    payment: r.one.payments({
      from: r.bankReceipts.paymentId,
      to: r.payments.id,
      optional: false,
    }),
    media: r.one.mediaFiles({
      from: r.bankReceipts.mediaId,
      to: r.mediaFiles.id,
      optional: false,
    }),
  },
  refunds: {
    order: r.one.orders({
      from: r.refunds.orderId,
      to: r.orders.id,
      optional: false,
    }),
    payment: r.one.payments({
      from: r.refunds.paymentId,
      to: r.payments.id,
      optional: false,
    }),
    events: r.many.refundEvents({
      from: r.refunds.id,
      to: r.refundEvents.refundId,
    }),
    items: r.many.refundItems({
      from: r.refunds.id,
      to: r.refundItems.refundId,
    }),
    photos: r.many.refundPhotos({
      from: r.refunds.id,
      to: r.refundPhotos.refundId,
    }),
  },
  refundItems: {
    refund: r.one.refunds({
      from: r.refundItems.refundId,
      to: r.refunds.id,
      optional: false,
    }),
    orderItem: r.one.orderItems({
      from: r.refundItems.orderItemId,
      to: r.orderItems.id,
      optional: false,
    }),
  },
  refundPhotos: {
    refund: r.one.refunds({
      from: r.refundPhotos.refundId,
      to: r.refunds.id,
      optional: false,
    }),
    media: r.one.mediaFiles({
      from: r.refundPhotos.mediaId,
      to: r.mediaFiles.id,
      optional: false,
    }),
  },
  refundEvents: {
    refund: r.one.refunds({
      from: r.refundEvents.refundId,
      to: r.refunds.id,
      optional: false,
    }),
  },

  // Marketing
  heroAds: {
    image: r.one.mediaFiles({
      from: r.heroAds.imageMediaId,
      to: r.mediaFiles.id,
    }),
  },
  discountCodes: {
    redemptions: r.many.discountRedemptions({
      from: r.discountCodes.id,
      to: r.discountRedemptions.discountId,
    }),
  },
  discountRedemptions: {
    discount: r.one.discountCodes({
      from: r.discountRedemptions.discountId,
      to: r.discountCodes.id,
      optional: false,
    }),
    order: r.one.orders({
      from: r.discountRedemptions.orderId,
      to: r.orders.id,
      optional: false,
    }),
  },
  campaigns: {
    visits: r.many.campaignVisits({
      from: r.campaigns.id,
      to: r.campaignVisits.campaignId,
    }),
    attributions: r.many.orderAttributions({
      from: r.campaigns.id,
      to: r.orderAttributions.campaignId,
    }),
  },
  orderAttributions: {
    order: r.one.orders({
      from: r.orderAttributions.orderId,
      to: r.orders.id,
      optional: false,
    }),
    campaign: r.one.campaigns({
      from: r.orderAttributions.campaignId,
      to: r.campaigns.id,
    }),
  },

  // Reviews
  reviews: {
    product: r.one.products({
      from: r.reviews.productId,
      to: r.products.id,
      optional: false,
    }),
    customer: r.one.customers({
      from: r.reviews.customerId,
      to: r.customers.id,
    }),
    moderationEvents: r.many.reviewModerationEvents({
      from: r.reviews.id,
      to: r.reviewModerationEvents.reviewId,
    }),
  },
  reviewModerationEvents: {
    review: r.one.reviews({
      from: r.reviewModerationEvents.reviewId,
      to: r.reviews.id,
      optional: false,
    }),
  },

  // Quotes and warranty
  quoteRequests: {
    items: r.many.quoteItems({
      from: r.quoteRequests.id,
      to: r.quoteItems.quoteId,
    }),
    events: r.many.quoteEvents({
      from: r.quoteRequests.id,
      to: r.quoteEvents.quoteId,
    }),
  },
  quoteItems: {
    quote: r.one.quoteRequests({
      from: r.quoteItems.quoteId,
      to: r.quoteRequests.id,
      optional: false,
    }),
    product: r.one.products({
      from: r.quoteItems.productId,
      to: r.products.id,
      optional: false,
    }),
  },
  quoteEvents: {
    quote: r.one.quoteRequests({
      from: r.quoteEvents.quoteId,
      to: r.quoteRequests.id,
      optional: false,
    }),
  },
  warrantyUnits: {
    order: r.one.orders({ from: r.warrantyUnits.orderId, to: r.orders.id }),
    product: r.one.products({
      from: r.warrantyUnits.productId,
      to: r.products.id,
    }),
  },
}));
