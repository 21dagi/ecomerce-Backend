import { Module } from '@nestjs/common';
import { InventoryModule } from '../inventory/inventory.module.js';
import { MediaModule } from '../media/media.module.js';
import { BankAccountsAdminController } from './bank-accounts.admin.controller.js';
import { BankAccountsRepository } from './bank-accounts.repository.js';
import { BankAccountsService } from './bank-accounts.service.js';
import { BankPaymentsController } from './bank-payments.controller.js';
import { BankPaymentsService } from './bank-payments.service.js';
import { ChapaClient } from './chapa.client.js';
import { ChapaWebhookController } from './chapa.webhook.controller.js';
import { PaymentSessionController } from './payment-session.controller.js';
import { PaymentSessionService } from './payment-session.service.js';
import { PaymentsRepository } from './payments.repository.js';
import { PaymentsService } from './payments.service.js';
import { RefundRequestsService } from './refund-requests.service.js';
import { RefundsAdminController } from './refunds.admin.controller.js';
import { RefundsCustomerController } from './refunds.customer.controller.js';
import { RefundsRepository } from './refunds.repository.js';
import { RefundsService } from './refunds.service.js';

/** Chapa start, verify, webhook HMAC, bank receipts, COD, refunds. */
@Module({
  imports: [InventoryModule, MediaModule],
  controllers: [
    ChapaWebhookController,
    RefundsAdminController,
    RefundsCustomerController,
    BankAccountsAdminController,
    BankPaymentsController,
    PaymentSessionController,
  ],
  providers: [
    ChapaClient,
    PaymentsRepository,
    PaymentsService,
    BankAccountsRepository,
    BankAccountsService,
    BankPaymentsService,
    PaymentSessionService,
    RefundsRepository,
    RefundsService,
    RefundRequestsService,
  ],
  exports: [
    PaymentsService,
    PaymentSessionService,
    PaymentsRepository,
    ChapaClient,
    RefundsService,
  ],
})
export class PaymentsModule {}
