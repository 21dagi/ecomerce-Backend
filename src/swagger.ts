import type { INestApplication } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import {
  GUEST_CART_COOKIE,
  SESSION_COOKIE_NAMES,
} from './common/http/cookies.js';

/** Serves the OpenAPI document at `/docs` (UI) and `/docs-json`. Disabled in production by default. */
export function setupSwagger(app: INestApplication): void {
  const config = new DocumentBuilder()
    .setTitle('Gibe API')
    .setDescription(
      'Catalog, cart, checkout, payments, orders and admin for the Gibe storefront.',
    )
    .setVersion('0.0.1')
    .addCookieAuth(
      SESSION_COOKIE_NAMES.customer,
      { type: 'apiKey', in: 'cookie' },
      'customer-session',
    )
    .addCookieAuth(
      SESSION_COOKIE_NAMES.staff,
      { type: 'apiKey', in: 'cookie' },
      'staff-session',
    )
    .addCookieAuth(
      GUEST_CART_COOKIE,
      { type: 'apiKey', in: 'cookie' },
      'guest-cart',
    )
    .build();

  SwaggerModule.setup('docs', app, () =>
    SwaggerModule.createDocument(app, config),
  );
}
