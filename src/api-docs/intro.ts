import { ErrorCode } from '../common/errors/error-codes.js';
import {
  REVIEWER_CUSTOMER,
  REVIEWER_STAFF,
} from '../database/seed/reviewers.data.js';
import type { DocPage } from './sections.js';

const ROLES: Record<(typeof REVIEWER_STAFF)[number]['role'], string> = {
  SUPER_ADMIN: 'everything',
  CATALOG: 'products, stock, prices, ads',
  FINANCE: 'payments, refunds, reports',
  DISPATCH: 'packing, drivers, delivery',
};

/** The text at the top of a page. Markdown. */
export function introduction(
  page: DocPage | 'all',
  password: string | undefined,
): string {
  const parts = [
    'The API of the Gibe-market shop, its admin and its drivers. Choose a part at the top right, or search by section name.',
    HOW_TO_START,
    ...(password ? [logins(password)] : []),
    ...(page === 'system' ? [] : [ORDER_WALK]),
    GOOD_TO_KNOW,
    ...(page === 'all' ? [errorCodes()] : []),
  ];
  return parts.join('\n\n');
}

const HOW_TO_START = `### How to start

1. Open **Sign in: customer** or **Sign in: staff**, choose an example and press **Execute**.
2. That is all. The session is a cookie that your browser now sends by itself. There is no token to copy, and the locks need nothing filled in.
3. Open any other route and press **Execute**. You can be signed in as a customer and as staff at the same time.

This page works on the real shop, so what you save is really saved.`;

function logins(password: string): string {
  const rows = [
    ['Customer', REVIEWER_CUSTOMER.email, 'the shop'],
    ...REVIEWER_STAFF.map(({ role, email }) => [
      `Staff, \`${role}\``,
      email,
      ROLES[role],
    ]),
  ];
  return [
    '### Test accounts',
    '',
    '| Who | Email | Can use |',
    '| --- | --- | --- |',
    ...rows.map((row) => `| ${row.join(' | ')} |`),
    '',
    `The password of all of them: \`${password}\`. They also work on the website.`,
  ].join('\n');
}

const ORDER_WALK = `### One order from start to end

1. Sign in as the customer. \`POST /checkout\` with the example **Buy now, collect it, pay in the shop**. Copy the \`orderNumber\`.
2. Sign in as \`SUPER_ADMIN\`. \`POST /admin/orders/{orderNumber}/confirm\`, then \`POST /admin/orders/pack\`.
3. \`POST /admin/orders/{orderNumber}/deliver\` with the example **Paid in cash**.
4. \`GET /me/orders/{orderNumber}\` shows it as delivered. Now \`POST /products/{id}/reviews\` works, and a refund when the product allows it.

### With a driver

1. Order with the example **Buy now, delivered, pay at the door**. Confirm and pack it as above.
2. \`GET /admin/delivery-requests/drivers\` lists who can go. Nobody? \`POST /admin/drivers\` registers one. \`POST /admin/delivery-requests\` with the order and a \`driverId\` sends the driver an SMS with a link.
3. \`POST /admin/delivery-requests/{id}/confirm\` is the driver saying yes. Or use the **Driver link** routes, as the driver does.
4. \`POST /admin/orders/hand-over\`, then \`POST /admin/orders/{orderNumber}/deliver\`.

### Pay by bank transfer

1. Order with the example **Buy now, collect it, pay first**, then \`POST /me/orders/{orderNumber}/pay\`.
2. \`GET /me/bank-accounts\`. The list is empty until the shop adds an account under **Payments: bank accounts of the shop**.
3. \`POST /orders/{orderNumber}/receipt/reference\` with that account's id and the same phone as the order. A bank code can be used once, so change its last letters.
4. As staff: \`GET /admin/payments\` shows the \`paymentId\`. \`POST /admin/payments/{id}/approve-bank\`, then confirm the order.`;

const GOOD_TO_KNOW = `### Good to know

- Amounts are Ethiopian birr as text with two decimals, such as \`"1250.00"\`. Times are UTC in ISO 8601.
- A mistake answers \`{ "error": { "code", "message", "details" }, "requestId" }\`. \`code\` never changes, \`message\` is for people.
- Too many requests answer 429 with \`Retry-After\` in seconds.
- Pictures go straight to storage: ask for an address, send the file there with PUT and its \`Content-Type\`, then use the id.
- For Postman or Insomnia, import the file of a page: [everything](./docs/all.json), [shop](./docs/shop.json), [payments](./docs/payments.json), [admin](./docs/admin.json). Sign in there with the same login routes.`;

function errorCodes(): string {
  const codes = Object.values(ErrorCode).map((code) => `\`${code}\``);
  return `<details><summary>All error codes</summary>\n\n${codes.join(', ')}\n\n</details>`;
}
