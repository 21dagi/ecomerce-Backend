import { Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD, APP_PIPE } from '@nestjs/core';
import { EventEmitterModule } from '@nestjs/event-emitter';
import { ThrottlerGuard } from '@nestjs/throttler';
import { AllExceptionsFilter } from './common/errors/all-exceptions.filter.js';
import { OriginCheckGuard } from './common/http/origin-check.guard.js';
import { ThrottlingModule } from './common/throttling/throttling.module.js';
import { createValidationPipe } from './common/validation/validation.pipe.js';
import { AppConfigModule } from './config/config.module.js';
import { DatabaseModule } from './database/database.module.js';
import { LoggingModule } from './logging/logging.module.js';
import { AuthModule } from './modules/auth/auth.module.js';
import { CartModule } from './modules/cart/cart.module.js';
import { CatalogModule } from './modules/catalog/catalog.module.js';
import { CheckoutModule } from './modules/checkout/checkout.module.js';
import { CustomerPlacesModule } from './modules/customer-places/customer-places.module.js';
import { CustomersModule } from './modules/customers/customers.module.js';
import { DeliveryModule } from './modules/delivery/delivery.module.js';
import { DeliveryRequestsModule } from './modules/delivery-requests/delivery-requests.module.js';
import { DriversModule } from './modules/drivers/drivers.module.js';
import { FeedbackModule } from './modules/feedback/feedback.module.js';
import { HealthModule } from './modules/health/health.module.js';
import { InventoryModule } from './modules/inventory/inventory.module.js';
import { MarketingModule } from './modules/marketing/marketing.module.js';
import { NotificationsModule } from './modules/notifications/notifications.module.js';
import { OrdersModule } from './modules/orders/orders.module.js';
import { PaymentsModule } from './modules/payments/payments.module.js';
import { QuotesModule } from './modules/quotes/quotes.module.js';
import { ReportsModule } from './modules/reports/reports.module.js';
import { ProductViewsModule } from './modules/product-views/product-views.module.js';
import { ReviewsModule } from './modules/reviews/reviews.module.js';
import { SearchModule } from './modules/search/search.module.js';
import { SettingsModule } from './modules/settings/settings.module.js';
import { StaffModule } from './modules/staff/staff.module.js';
import { StockHoldsModule } from './modules/stock-holds/stock-holds.module.js';
import { SupportChatModule } from './modules/support-chat/support-chat.module.js';
import { WarrantyModule } from './modules/warranty/warranty.module.js';
import { WishlistModule } from './modules/wishlist/wishlist.module.js';
import { AccessGuard } from './modules/identity/access/access.guard.js';
import { IdentityModule } from './modules/identity/identity.module.js';
import { MediaModule } from './modules/media/media.module.js';
import { StaffAuthModule } from './modules/staff-auth/staff-auth.module.js';
import { RedisModule } from './redis/redis.module.js';
import { StorageModule } from './storage/storage.module.js';

@Module({
  imports: [
    // Infrastructure
    AppConfigModule,
    LoggingModule,
    DatabaseModule,
    RedisModule,
    StorageModule,
    ThrottlingModule,
    EventEmitterModule.forRoot({
      wildcard: true,
      delimiter: '.',
      maxListeners: 20,
    }),
    // Features
    IdentityModule,
    HealthModule,
    AuthModule,
    StaffAuthModule,
    MediaModule,
    CatalogModule,
    SearchModule,
    InventoryModule,
    StockHoldsModule,
    CartModule,
    DeliveryModule,
    DriversModule,
    DeliveryRequestsModule,
    MarketingModule,
    CheckoutModule,
    PaymentsModule,
    OrdersModule,
    NotificationsModule,
    CustomersModule,
    CustomerPlacesModule,
    ReviewsModule,
    ProductViewsModule,
    QuotesModule,
    FeedbackModule,
    SupportChatModule,
    WarrantyModule,
    WishlistModule,
    StaffModule,
    SettingsModule,
    ReportsModule,
  ],
  providers: [
    { provide: APP_FILTER, useClass: AllExceptionsFilter },
    { provide: APP_PIPE, useFactory: createValidationPipe },
    // Global guards run in this order: reject foreign origins, rate-limit, then
    // require each route's access policy (fail-closed: no policy, no access).
    { provide: APP_GUARD, useClass: OriginCheckGuard },
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useExisting: AccessGuard },
  ],
})
export class AppModule {}
