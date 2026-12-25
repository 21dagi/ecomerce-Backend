import { Module } from '@nestjs/common';
import { CartModule } from '../cart/cart.module.js';
import { InventoryModule } from '../inventory/inventory.module.js';
import { MediaModule } from '../media/media.module.js';
import { BankPaymentsController } from './bank-payments.controller.js';
import { BankPaymentsService } from './bank-payments.service.js';
import { ChapaClient } from './chapa.client.js';
import { ChapaWebhookController } from './chapa.webhook.controller.js';
import { PaymentsRepository } from './payments.repository.js';
import { PaymentsService } from './payments.service.js';
import { RefundsAdminController } from './refunds.admin.controller.js';
import { RefundsRepository } from './refunds.repository.js';
import { RefundsService } from './refunds.service.js';

/** Chapa start, verify, webhook HMAC, bank receipts, COD, refunds. */
@Module({
  imports: [InventoryModule, MediaModule, CartModule],
  controllers: [
    ChapaWebhookController,
    RefundsAdminController,
    BankPaymentsController,
  ],
  providers: [
    ChapaClient,
    PaymentsRepository,
    PaymentsService,
    BankPaymentsService,
    RefundsRepository,
    RefundsService,
  ],
  exports: [PaymentsService, PaymentsRepository, ChapaClient, RefundsService],
})
export class PaymentsModule {}

