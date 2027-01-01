import {
  REVIEWER_CUSTOMER,
  REVIEWER_STAFF,
} from '../database/seed/reviewers.data.js';

/** Stand-ins that are swapped for real ids when the page is opened. */
export const SAMPLE_IDS = {
  product: '00000000-0000-4000-8000-000000000001',
  brand: '00000000-0000-4000-8000-000000000002',
  category: '00000000-0000-4000-8000-000000000003',
  collectionPoint: '00000000-0000-4000-8000-000000000004',
  place: '00000000-0000-4000-8000-000000000005',
  newKey: '00000000-0000-4000-8000-000000000006',
  vehicleType: '00000000-0000-4000-8000-000000000007',
} as const;
export const SAMPLE_SLUGS = {
  product: 'sample-product',
  category: 'sample-category',
  discount: 'SAMPLE-CODE',
} as const;

/** Never swapped: whoever tries the route has to choose. */
const ANY_ID = '3fa85f64-5717-4562-b3fc-2c963f66afa6';
const PHONE = '0911234567';
const ORDER = 'GIBE-2026-1001';

/** Example inputs by title. The first one fills the form. */
type Examples = Record<string, unknown>;

/**
 * Inputs for `Try it out`, by `Controller.method`. Routes that are left out get
 * an example of their required fields. Changes are harmless on purpose, and a
 * test checks every example against the route's own rules.
 */
export function requestExamples(
  password: string | undefined,
  now = new Date(),
): Record<string, Examples> {
  const secret = password ?? 'your-password';
  const day = (ahead: number) =>
    new Date(now.getTime() + ahead * 86_400_000).toISOString().slice(0, 10);
  const one = (value: unknown): Examples => ({ Example: value });
  const upload = (mimeType = 'image/jpeg') =>
    one({ mimeType, byteSize: 120_000 });
  const vehicle = {
    typeId: SAMPLE_IDS.vehicleType,
    brand: 'Bajaj',
    plate: 'AA 12345',
  };
  const driver = {
    name: 'Abebe Kebede',
    phone: PHONE,
    availableDays: [1, 2, 3, 4, 5, 6, 7],
    vehicle,
  };
  const company = {
    name: 'Fast Delivery PLC',
    phone: '0115123456',
    address: 'Bole, Addis Ababa',
    contactPerson: 'Sara Tesfaye',
  };
  const bankAccount = {
    bankCode: 'cbe',
    bankName: 'Commercial Bank of Ethiopia',
    accountName: 'Gibe Market PLC',
    accountNumber: '1000123456789',
  };
  const pricing = {
    pricePerKmEtb: 15,
    freeKm: 2,
    startingFeeEtb: 50,
    minimumFeeEtb: 0,
    roundToEtb: 5,
    maxKm: 60,
    codMaxKm: 20,
    sameDayMaxKm: 10,
    laterDays: 1,
    straightMarginPercent: 30,
  };
  const buyNow = { productId: SAMPLE_IDS.product, quantity: 1 };
  const contact = { name: 'Abebe Kebede', phone: PHONE };

  return {
    // Sign-in
    'CustomerAuthController.login': {
      'Reviewer customer': { email: REVIEWER_CUSTOMER.email, password: secret },
    },
    'CustomerAuthController.register': one({
      fullName: 'Abebe Kebede',
      email: 'abebe@example.com',
      password: 'a-long-password',
    }),
    'CustomerAuthController.updateMe': one({
      fullName: 'Abebe Kebede',
      phone: PHONE,
    }),
    'StaffAuthController.login': Object.fromEntries(
      REVIEWER_STAFF.map(({ role, email }) => [
        role,
        { email, password: secret },
      ]),
    ),

    // Shop
    'CartController.add': one({ productId: SAMPLE_IDS.product, quantity: 1 }),
    'CartController.select': {
      'Tick the whole cart': { selected: true },
      'Untick one line': { selected: false, itemIds: [ANY_ID] },
    },
    'CartController.patch': one({ quantity: 2 }),
    'StockHoldController.begin': {
      'The ticked cart lines': {},
      'Buy now': { buyNow },
    },
    'DiscountsPublicController.preview': {
      'For the cart': { code: SAMPLE_SLUGS.discount },
      'For buy now': { code: SAMPLE_SLUGS.discount, buyNow },
    },
    'CheckoutController.place': {
      'Buy now, collect it, pay in the shop': {
        ...contact,
        zoneId: SAMPLE_IDS.collectionPoint,
        buyNow,
        paymentTiming: 'post',
        paymentMethod: 'COD',
      },
      'Buy now, collect it, pay first': {
        ...contact,
        zoneId: SAMPLE_IDS.collectionPoint,
        buyNow,
        paymentTiming: 'pre',
      },
      'Buy now, delivered, pay at the door': {
        ...contact,
        placeId: SAMPLE_IDS.place,
        address: 'Blue gate, 2nd floor',
        buyNow,
        paymentTiming: 'post',
        paymentMethod: 'COD',
      },
      'The cart, delivered to my location, pay first': {
        ...contact,
        point: { lat: 9.0102, lng: 38.7613 },
        address: 'Blue gate, 2nd floor',
        paymentTiming: 'pre',
      },
    },
    'CustomerPlacesController.create': one({
      label: 'Home',
      placeId: SAMPLE_IDS.place,
      address: 'Blue gate, 2nd floor',
      isDefault: true,
    }),
    'CustomerPlacesController.update': one({
      label: 'Work',
      point: { lat: 9.0102, lng: 38.7613 },
      address: 'Reception',
    }),
    'DeliveryPlacesPublicController.at': one({ lat: 9.0102, lng: 38.7613 }),
    'DeliveryPlacesPublicController.notFound': one({ q: 'New village' }),
    'SearchPublicController.recordSearch': one({
      query: 'laptop',
      resultCount: 12,
    }),
    'CampaignsPublicController.visit': one({
      campaign: 'new-year',
      source: 'telegram',
      medium: 'social',
    }),
    'ReviewsCustomerController.create': one({
      rating: 5,
      comment: 'Works well and came fast.',
    }),
    'SupportChatCustomerController.send': one({
      body: 'Hello, do you deliver to Adama?',
    }),
    'FeedbackPublicController.create': one({
      rating: 5,
      topic: 'delivery',
      message: 'The driver was on time.',
    }),
    'FeedbackCustomerController.startPhoto': upload(),
    'QuotesPublicController.create': one({
      company: 'Sample Trading PLC',
      contactName: 'Sara Tesfaye',
      phone: PHONE,
      need: '20 laptops for an office',
    }),
    'ApplicationsCustomerController.startLicence': upload('application/pdf'),
    'ApplicationsCustomerController.apply': {
      'As a driver': { kind: 'self', ...driver },
      'As a company': { kind: 'company', ...company, drivers: [driver] },
    },
    'DriverLinkPublicController.decline': one({ reason: 'I am out of town' }),
    'DriverLinkPublicController.withdraw': one({ reason: 'My car broke down' }),

    // Payments
    'PaymentSessionController.pay': {
      'Bank transfer': { paymentMethod: 'BANK_TRANSFER' },
      Chapa: { paymentMethod: 'CHAPA' },
      Telebirr: { paymentMethod: 'TELEBIRR' },
      CBE: { paymentMethod: 'CBE' },
    },
    'OrdersPublicController.localPay': one({ txRef: 'GIBE-2026-1001-abc123' }),
    'BankPaymentsController.start': one({
      phone: PHONE,
      mimeType: 'image/jpeg',
      byteSize: 120_000,
    }),
    'BankPaymentsController.confirm': one({
      phone: PHONE,
      mediaId: ANY_ID,
      bankAccountId: ANY_ID,
    }),
    'BankPaymentsController.reference': one({
      phone: PHONE,
      bankAccountId: ANY_ID,
      transferReference: 'FT25211G11JQ',
    }),
    'BankPaymentsController.reject': one({
      reason: 'The money has not arrived.',
    }),
    'RefundsCustomerController.startPhoto': upload(),
    'RefundsCustomerController.request': one({
      items: [{ orderItemId: ANY_ID, quantity: 1 }],
      reason: 'Damaged',
      details: 'The screen was cracked when I opened the box.',
      ...bankAccount,
      accountName: 'Abebe Kebede',
    }),
    'RefundsAdminController.reject': one({
      reason: 'The damage is not from the delivery.',
    }),
    'RefundsAdminController.complete': one({
      chapaRefundId: 'FT25211G11JQ',
      restock: false,
    }),
    'BankAccountsAdminController.create': one({
      ...bankAccount,
      active: false,
    }),
    // Off: customers would send money to this made-up account.
    'BankAccountsAdminController.update': one({
      ...bankAccount,
      active: false,
    }),

    // Admin: orders
    'OrdersAdminController.pack': one({ orderNumbers: [ORDER] }),
    'OrdersAdminController.handOver': one({ orderNumbers: [ORDER] }),
    'OrdersAdminController.deliver': {
      'Already paid': { receivedBy: 'Abebe Kebede' },
      'Paid in cash': { receivedBy: 'Abebe Kebede', cashCollected: true },
    },
    'OrdersAdminController.notDelivered': one({ reason: 'Nobody was home' }),
    'OrdersAdminController.cancel': one({ reason: 'The customer asked' }),
    'OrdersAdminController.edit': one({
      customerName: 'Abebe Kebede',
      phone: PHONE,
      deliveryAddress: 'Blue gate, 2nd floor',
    }),
    'OrdersAdminController.note': one({ text: 'Call before delivery.' }),
    'OrdersAdminController.refund': one({
      amountEtb: '500.00',
      reason: 'Late delivery',
    }),
    'DeliveryRequestsAdminController.create': one({
      orderNumbers: [ORDER],
      driverId: ANY_ID,
      deliveryDate: day(1),
    }),
    'DeliveryRequestsAdminController.cancel': one({
      reason: 'The customer moved the day',
    }),
    'DriversAdminController.startLicence': upload('application/pdf'),
    'DriversAdminController.create': one(driver),
    'DriversAdminController.patch': one({ availableDays: [1, 2, 3, 4, 5, 6] }),
    'DriversAdminController.reject': one({ reason: 'The licence is expired' }),
    'CompaniesAdminController.create': one({ ...company, drivers: [driver] }),
    'CompaniesAdminController.patch': one({ contactPerson: 'Sara Tesfaye' }),
    'CompaniesAdminController.approve': one({ approveDrivers: true }),
    'CompaniesAdminController.reject': one({
      reason: 'The phone does not answer',
    }),

    // Admin: catalog
    'ProductsAdminController.create': one({
      name: 'Sample Laptop 14"',
      status: 'draft',
      priceEtb: '45000.00',
      stockQty: 5,
      warrantyMonths: 12,
    }),
    'ProductsAdminController.patch': {
      'Show viewers': { showViewers: true },
      'Allow refunds': { refundable: true },
      'New price': { priceEtb: '43500.00', compareEtb: '45000.00' },
    },
    'ProductsAdminController.bindProducts': one({
      field: 'brandId',
      termId: ANY_ID,
      productIds: [ANY_ID],
    }),
    'ProductsAdminController.bulk': {
      'Change status': { action: 'status', ids: [ANY_ID], status: 'hidden' },
      Delete: { action: 'delete', ids: [ANY_ID] },
    },
    'ProductsAdminController.updatePrices': one({
      items: [{ id: ANY_ID, priceEtb: '43500.00', compareEtb: '45000.00' }],
    }),
    'BrandsAdminController.create': one({
      name: 'Sample Brand',
      status: 'hidden',
    }),
    'BrandsAdminController.patch': one({ featured: true }),
    'BrandsAdminController.remove': one({ replacementId: null }),
    'CategoriesAdminController.create': one({
      name: 'Sample Category',
      status: 'hidden',
    }),
    'CategoriesAdminController.patch': one({ paymentMinutes: 360 }),
    'CategoriesAdminController.remove': one({ replacementId: null }),
    'CategoryNavAdminController.create': one({
      kind: 'recommended',
      label: 'Best laptops',
      query: 'laptop',
      isActive: false,
    }),
    'CategoryNavAdminController.patch': one({ sortOrder: 1 }),
    'AttributesAdminController.create': one({
      name: 'Screen size',
      type: 'select',
      options: ['14 inch', '15.6 inch'],
    }),
    'AttributesAdminController.patch': one({ filterable: true }),
    'InventoryAdminController.adjust': one({
      productId: ANY_ID,
      quantity: 10,
      reason: 'Count correction',
    }),
    'RestockAdminController.restock': one({
      requestId: ANY_ID,
      note: 'Invoice 1024',
      items: [{ productId: ANY_ID, quantity: 5 }],
    }),
    'MediaAdminController.start': one({
      kind: 'product',
      mimeType: 'image/png',
      byteSize: 120_000,
    }),
    'MediaAdminController.startAlias': one({
      kind: 'product',
      mimeType: 'image/png',
      byteSize: 120_000,
    }),

    // Admin: delivery
    'PricingAdminController.save': one(pricing),
    'PricingAdminController.preview': one({ pricing }),
    'PricingAdminController.changeOrigin': one({
      name: 'Sidist Kilo',
      lat: 9.0478,
      lng: 38.7616,
    }),
    'PlacesAdminController.create': one({
      name: 'New Village',
      kind: 'area',
      lat: 9.0102,
      lng: 38.7613,
    }),
    'PlacesAdminController.patch': one({ aliases: ['The old name'] }),
    'PlacesAdminController.linkMiss': one({ placeId: ANY_ID }),
    'ZonesAdminController.create': one({
      name: 'Bole desk',
      estimatedDays: 1,
      active: false,
    }),
    'ZonesAdminController.patch': one({ estimatedDays: 1 }),

    // Admin: marketing, customers, store
    'AdsAdminController.create': one({
      name: 'New Year',
      headline: 'New Year deals',
      status: 'draft',
    }),
    'AdsAdminController.patch': one({ buttonLabel: 'See the deals' }),
    'DiscountsAdminController.create': one({
      code: 'SAMPLE5',
      kind: 'percent',
      value: 5,
      active: false,
    }),
    'DiscountsAdminController.patch': one({ usageLimit: 100 }),
    'CampaignsAdminController.create': one({
      name: 'New Year on Telegram',
      source: 'telegram',
      medium: 'social',
      code: 'new-year-sample',
      active: false,
    }),
    'CampaignsAdminController.patch': one({ active: false }),
    'CustomersAdminController.patch': one({
      tags: ['business'],
      note: 'Calls back in the evening.',
    }),
    'SupportChatAdminController.reply': one({
      body: 'Yes, we deliver to Adama.',
    }),
    'ReviewsAdminController.patch': one({ status: 'published' }),
    'FeedbackAdminController.patch': one({ status: 'in_progress' }),
    'QuotesAdminController.patch': one({
      status: 'quoted',
      quotedTotalEtb: '850000.00',
    }),
    'WarrantyAdminController.create': one({
      serial: 'SN-SAMPLE-001',
      productName: 'Sample Laptop 14"',
      startsOn: day(0),
      endsOn: day(365),
    }),
    'WarrantyAdminController.patch': one({ endsOn: day(730) }),
    'StaffAdminController.create': one({
      name: 'Sara Tesfaye',
      email: 'sara@example.com',
      password: 'a-long-password',
      role: 'DISPATCH',
      active: false,
    }),
    'StaffAdminController.patch': one({ name: 'Sara Tesfaye' }),
    'SettingsAdminController.patch': one({ refundDays: 7 }),
    'ChapaWebhookController.handle': one({
      event: 'charge.success',
      tx_ref: 'GIBE-2026-1001-abc123',
      status: 'success',
    }),
  };
}

/** Reading and customer routes start with something that exists. */
export const PARAMETER_EXAMPLES: Record<string, string> = {
  'CatalogPublicController.getProduct.slug': SAMPLE_SLUGS.product,
  'CatalogPublicController.listRelated.slug': SAMPLE_SLUGS.product,
  'CatalogPublicController.listCategoryFilters.slug': SAMPLE_SLUGS.category,
  'ReviewsPublicController.list.slug': SAMPLE_SLUGS.product,
  'ProductViewsPublicController.view.id': SAMPLE_IDS.product,
  'ReviewsCustomerController.create.id': SAMPLE_IDS.product,
  'ReviewsCustomerController.mine.id': SAMPLE_IDS.product,
  'RefundsCustomerController.forProduct.id': SAMPLE_IDS.product,
  'WishlistController.add.productId': SAMPLE_IDS.product,
  'WishlistController.remove.productId': SAMPLE_IDS.product,
  'CheckoutController.buyNow.productId': SAMPLE_IDS.product,
  'CheckoutController.buyNow.quantity': '1',
  'ProductsAdminController.get.id': SAMPLE_IDS.product,
  'RestockAdminController.productHistory.id': SAMPLE_IDS.product,
  'RestockAdminController.brands.categoryId': SAMPLE_IDS.category,
  'RestockAdminController.products.categoryId': SAMPLE_IDS.category,
  'CategoryNavAdminController.list.id': SAMPLE_IDS.category,
  'ReportsAdminController.report.report': 'products',
};

/** Where to find the value of a path parameter, by route or by name. */
export const PARAMETER_HINTS: Record<string, string> = {
  orderNumber:
    'For example `GIBE-2026-1001`. From `POST /checkout`, `GET /me/orders` or `GET /admin/orders`.',
  code: "The last part of the driver's link, from `GET /admin/delivery-requests/{id}`.",
  serial: 'The serial number on the product.',
  txRef: 'The `txRef` of an order, from `POST /checkout`.',
  slug: 'The last part of the page address. From the list.',
  id: 'The `id` from the list of this section.',
  productId: 'The `id` of a product, from `GET /products`.',
  customerId: 'From `GET /admin/inventory/holds`.',
  report: 'A report name from `GET /admin/reports/options`.',
};

/** Headers a route reads. Nest leaves them out of its document. */
export const ROUTE_HEADERS: Record<
  string,
  { name: string; required: boolean; description: string; example?: string }
> = {
  'CheckoutController.place': {
    name: 'Idempotency-Key',
    required: true,
    description:
      'A new value for each order. Reload this page for a new one, or change a character. Sending the same one again answers with the first order.',
    example: SAMPLE_IDS.newKey,
  },
  'ChapaWebhookController.handle': {
    name: 'x-chapa-signature',
    required: true,
    description:
      'HMAC-SHA256 of the body with the webhook secret. Only Chapa can make it, so this route cannot be tried here.',
  },
};
