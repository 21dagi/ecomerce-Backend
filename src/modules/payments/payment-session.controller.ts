import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { CustomerAuth } from '../identity/access/access.decorators.js';
import type { CustomerPrincipal } from '../identity/access/access.types.js';
import { CurrentCustomer } from '../identity/access/current-principal.decorators.js';
import { OrderNumberParam } from '../orders/dto/order-number.param.js';
import { BankAccountsService } from './bank-accounts.service.js';
import { PayBody } from './dto/pay.body.js';
import { PaymentSessionService } from './payment-session.service.js';

@Controller('me')
@CustomerAuth()
export class PaymentSessionController {
  constructor(
    private readonly sessions: PaymentSessionService,
    private readonly accounts: BankAccountsService,
  ) {}

  /**
   * Where to send a manual payment.
   *
   * Active accounts, each with how its transaction codes look.
   */
  @Get('bank-accounts')
  bankAccounts() {
    return this.accounts.listForCustomers();
  }

  /**
   * Orders I can still pay.
   *
   * The soonest deadline first.
   */
  @Get('pending-payments')
  pending(@CurrentCustomer() customer: CustomerPrincipal) {
    return this.sessions.listPayable(customer.customerId);
  }

  /**
   * Choose how to pay.
   *
   * For `CHAPA`, `TELEBIRR` and `CBE`, open the returned `checkoutUrl`. For
   * `BANK_TRANSFER`, continue under **Manual bank payment**. 409
   * `PAYMENT_SESSION_EXPIRED` when the time is over.
   */
  @Post('orders/:orderNumber/pay')
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  pay(
    @CurrentCustomer() customer: CustomerPrincipal,
    @Param('orderNumber', { schema: OrderNumberParam }) orderNumber: string,
    @Body({ schema: PayBody }) body: PayBody,
  ) {
    return this.sessions.pay(
      customer.customerId,
      orderNumber,
      body.paymentMethod,
    );
  }

  /**
   * Cancel my unpaid order.
   *
   * Frees the held units.
   */
  @Post('orders/:orderNumber/cancel')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  cancel(
    @CurrentCustomer() customer: CustomerPrincipal,
    @Param('orderNumber', { schema: OrderNumberParam }) orderNumber: string,
  ) {
    return this.sessions.cancel(customer.customerId, orderNumber);
  }
}
