/** One page of the documentation: a choice in the list at the top right. */
export type DocPage = 'shop' | 'payments' | 'admin' | 'system';

export interface DocSection {
  name: string;
  description: string;
  pages: readonly DocPage[];
  /** `Controller`, or `Controller.method` when a controller has two subjects. */
  routes: readonly string[];
}

export const DOC_PAGES: readonly { page: DocPage; title: string }[] = [
  { page: 'shop', title: 'Shop (customers and drivers)' },
  { page: 'payments', title: 'Payments and refunds' },
  { page: 'admin', title: 'Admin (staff)' },
  { page: 'system', title: 'System' },
];

/** In the order they are shown. Every route belongs to exactly one section. */
export const DOC_SECTIONS: readonly DocSection[] = [
  // Sign-in
  {
    name: 'Sign in: customer',
    description: 'Start here to try customer routes.',
    pages: ['shop', 'payments'],
    routes: ['CustomerAuthController'],
  },
  {
    name: 'Sign in: staff',
    description: 'Start here to try admin routes.',
    pages: ['payments', 'admin'],
    routes: ['StaffAuthController'],
  },

  // Shop
  {
    name: 'Shop: products',
    description: 'Categories, brands, products and hot deals. No sign-in.',
    pages: ['shop'],
    routes: [
      'CatalogPublicController',
      'HotDealsPublicController',
      'ProductViewsPublicController',
    ],
  },
  {
    name: 'Shop: search',
    description: 'Suggestions and the search log.',
    pages: ['shop'],
    routes: ['SearchPublicController'],
  },
  {
    name: 'Shop: homepage and store',
    description: 'Ads, shop details and campaign visits.',
    pages: ['shop'],
    routes: [
      'AdsPublicController',
      'SettingsPublicController',
      'CampaignsPublicController',
    ],
  },
  {
    name: 'Shop: delivery places',
    description: 'Places, road distance and delivery fee.',
    pages: ['shop'],
    routes: ['DeliveryPlacesPublicController', 'DeliveryPublicController'],
  },
  {
    name: 'Shop: cart',
    description: 'The cart of the signed-in customer.',
    pages: ['shop'],
    routes: ['CartController'],
  },
  {
    name: 'Shop: checkout',
    description: 'Hold the stock, check a discount code, place the order.',
    pages: ['shop', 'payments'],
    routes: [
      'StockHoldController',
      'DiscountsPublicController',
      'CheckoutController',
    ],
  },
  {
    name: 'Shop: my orders',
    description: 'History and tracking.',
    pages: ['shop', 'payments'],
    routes: [
      'OrdersCustomerController',
      'OrdersPublicController.lookup',
      'OrdersPublicController.track',
    ],
  },
  {
    name: 'Shop: my places and wishlist',
    description: 'Saved delivery places and saved products.',
    pages: ['shop'],
    routes: ['CustomerPlacesController', 'WishlistController'],
  },
  {
    name: 'Shop: reviews',
    description: 'Written by buyers, read by everyone.',
    pages: ['shop'],
    routes: ['ReviewsPublicController', 'ReviewsCustomerController'],
  },
  {
    name: 'Shop: help',
    description: 'Support chat, notices, feedback, quotes and warranty.',
    pages: ['shop'],
    routes: [
      'SupportChatCustomerController',
      'NotificationsCustomerController',
      'FeedbackPublicController',
      'FeedbackCustomerController',
      'QuotesPublicController',
      'WarrantyPublicController',
    ],
  },
  {
    name: 'Shop: work with us',
    description: 'Customers apply as a driver or a delivery company.',
    pages: ['shop'],
    routes: ['ApplicationsCustomerController'],
  },
  {
    name: 'Driver link',
    description:
      'The page behind the SMS link. No sign-in: the code in the address is the key. Staff find it in `GET /admin/delivery-requests/{id}`.',
    pages: ['shop'],
    routes: ['DriverLinkPublicController'],
  },

  // Payments
  {
    name: 'Payments: pay an order',
    description: 'Chapa, Telebirr, CBE, or a bank transfer.',
    pages: ['payments', 'shop'],
    routes: [
      'PaymentSessionController',
      'OrdersPublicController.payment',
      'OrdersPublicController.paymentByTx',
      'OrdersPublicController.localPay',
    ],
  },
  {
    name: 'Payments: manual bank payment',
    description: 'The customer transfers the money and sends proof.',
    pages: ['payments', 'shop'],
    routes: [
      'BankPaymentsController.start',
      'BankPaymentsController.confirm',
      'BankPaymentsController.reference',
    ],
  },
  {
    name: 'Payments: ask for a refund',
    description: 'For delivered orders.',
    pages: ['payments', 'shop'],
    routes: ['RefundsCustomerController'],
  },
  {
    name: 'Payments: Chapa webhook',
    description: 'Called by Chapa.',
    pages: ['payments'],
    routes: ['ChapaWebhookController'],
  },
  {
    name: 'Payments: staff checks',
    description: 'The payment queue and proof of bank payments.',
    pages: ['payments', 'admin'],
    routes: [
      'PaymentsQueueController',
      'BankPaymentsController.receipt',
      'BankPaymentsController.approve',
      'BankPaymentsController.reject',
    ],
  },
  {
    name: 'Payments: staff refunds',
    description: 'New, accepted, refunded and rejected.',
    pages: ['payments', 'admin'],
    routes: ['RefundsAdminController'],
  },
  {
    name: 'Payments: bank accounts of the shop',
    description: 'Where customers send a manual payment.',
    pages: ['payments', 'admin'],
    routes: ['BankAccountsAdminController'],
  },

  // Admin
  {
    name: 'Admin: dashboard and reports',
    description: 'Figures, reports, activity and search.',
    pages: ['admin'],
    routes: ['ReportsAdminController', 'SearchAdminController'],
  },
  {
    name: 'Admin: orders',
    description: 'Confirm, pack, hand over, deliver, cancel.',
    pages: ['admin', 'payments'],
    routes: ['OrdersAdminController'],
  },
  {
    name: 'Admin: delivery requests',
    description: 'Ask a driver to deliver packed orders.',
    pages: ['admin'],
    routes: ['DeliveryRequestsAdminController'],
  },
  {
    name: 'Admin: drivers and companies',
    description: 'Registration, applications and licences.',
    pages: ['admin'],
    routes: ['DriversAdminController', 'CompaniesAdminController'],
  },
  {
    name: 'Admin: products',
    description: 'Products and prices.',
    pages: ['admin'],
    routes: ['ProductsAdminController'],
  },
  {
    name: 'Admin: brands, categories and attributes',
    description: 'What products are sorted and described by.',
    pages: ['admin'],
    routes: [
      'BrandsAdminController',
      'CategoriesAdminController',
      'CategoryNavAdminController',
      'AttributesAdminController',
    ],
  },
  {
    name: 'Admin: stock',
    description: 'Changes, restocking and held units.',
    pages: ['admin'],
    routes: [
      'InventoryAdminController',
      'RestockAdminController',
      'StockHoldAdminController',
    ],
  },
  {
    name: 'Admin: images',
    description: 'Upload a picture, then use its id.',
    pages: ['admin'],
    routes: ['MediaAdminController'],
  },
  {
    name: 'Admin: delivery prices and places',
    description: 'Price per km, starting point, places, collection points.',
    pages: ['admin'],
    routes: [
      'PricingAdminController',
      'PlacesAdminController',
      'ZonesAdminController',
    ],
  },
  {
    name: 'Admin: marketing',
    description: 'Homepage ads, discount codes and campaigns.',
    pages: ['admin'],
    routes: [
      'AdsAdminController',
      'DiscountsAdminController',
      'CampaignsAdminController',
    ],
  },
  {
    name: 'Admin: customers and support',
    description: 'Customers, chats, reviews, feedback, quotes and warranty.',
    pages: ['admin'],
    routes: [
      'CustomersAdminController',
      'SupportChatAdminController',
      'ReviewsAdminController',
      'FeedbackAdminController',
      'QuotesAdminController',
      'WarrantyAdminController',
    ],
  },
  {
    name: 'Admin: staff and settings',
    description: 'Accounts, store settings and my notices.',
    pages: ['admin'],
    routes: [
      'StaffAdminController',
      'SettingsAdminController',
      'NotificationsAdminController',
    ],
  },

  // System
  {
    name: 'System: health',
    description: 'For monitoring.',
    pages: ['system'],
    routes: ['HealthController'],
  },
];

export function sectionOf(controller: string, method: string): DocSection {
  const section = DOC_SECTIONS.find(
    ({ routes }) =>
      routes.includes(controller) || routes.includes(`${controller}.${method}`),
  );
  if (!section) {
    throw new Error(
      `Add ${controller}.${method} to a section in src/api-docs/sections.ts`,
    );
  }
  return section;
}
