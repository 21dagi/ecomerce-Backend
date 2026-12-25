import { Body, Controller, Get, Param, Post, Query, Req } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { NodeRequest } from '@nestjs/platform-node';
import { CustomerAuth, Public } from '../identity/access/access.decorators.js';
import { SessionCookie } from '../identity/session/session-cookie.js';
import { SessionService } from '../identity/session/session.service.js';
import { PaymentsService } from '../payments/payments.service.js';
import { LocalPayBody } from './dto/local-pay.body.js';
import { LookupQuery } from './dto/lookup.query.js';
import { OrderNumberParam } from './dto/order-number.param.js';
import { TrackQuery } from './dto/track.query.js';
import { TxRefParam } from './dto/tx-ref.param.js';
import { OrdersReadService } from './orders-read.service.js';

const MINUTE = 60_000;

@Controller('orders')
export class OrdersPublicController {
  constructor(
    private readonly payments: PaymentsService,
    private readonly reads: OrdersReadService,
    private readonly sessions: SessionService,
    private readonly cookies: SessionCookie,
  ) {}

  @Get('lookup')
  @CustomerAuth()
  @Throttle({ default: { limit: 10, ttl: MINUTE } })
  lookup(@Query({ schema: LookupQuery }) query: LookupQuery) {
    return this.reads.lookup(query.orderNumber, query.phone);
  }

  @Get('tx/:txRef/payment')
  @Public()
  paymentByTx(@Param('txRef', { schema: TxRefParam }) txRef: string) {
    return this.payments.receiptByTxRef(txRef);
  }

  @Get(':orderNumber/payment')
  @Public()
  payment(@Param('orderNumber', { schema: OrderNumberParam }) orderNumber: string) {
    return this.payments.receipt(orderNumber);
  }

  @Post(':orderNumber/local-pay')
  @Public()
  localPay(
    @Param('orderNumber', { schema: OrderNumberParam }) orderNumber: string,
    @Body({ schema: LocalPayBody }) body: LocalPayBody,
  ) {
    return this.payments.completeLocalPay(orderNumber, body.txRef);
  }

  @Get(':orderNumber')
  @CustomerAuth()
  @Throttle({ default: { limit: 20, ttl: MINUTE } })
  async track(
    @Param('orderNumber', { schema: OrderNumberParam }) orderNumber: string,
    @Query({ schema: TrackQuery }) query: TrackQuery,
    @Req() request: NodeRequest,
  ) {
    const session = await this.sessions.load(
      'customer',
      this.cookies.read(request, 'customer'),
    );
    return this.reads.getPublic(
      orderNumber,
      query.phone,
      session?.record.userId ?? null,
    );
  }
}
