import { Body, Controller, Get, Param, Post, Req } from '@nestjs/common';
import type { NodeRequest } from '@nestjs/platform-node';
import { getClientInfo } from '../../common/http/client-info.js';
import { UuidParam } from '../cart/dto/uuid.param.js';
import { CustomerAuth, StaffAuth } from '../identity/access/access.decorators.js';
import type { StaffPrincipal } from '../identity/access/access.types.js';
import { CurrentStaff } from '../identity/access/current-principal.decorators.js';
import { OrderNumberParam } from '../orders/dto/order-number.param.js';
import { BankPaymentsService } from './bank-payments.service.js';
import {
  ConfirmReceiptBody,
  RejectBankBody,
  StartReceiptBody,
  SubmitReferenceBody,
} from './dto/bank.body.js';

@Controller()
export class BankPaymentsController {
  constructor(private readonly bank: BankPaymentsService) {}

  @Post('orders/:orderNumber/receipt')
  @CustomerAuth()
  start(
    @Param('orderNumber', { schema: OrderNumberParam }) orderNumber: string,
    @Body({ schema: StartReceiptBody }) body: StartReceiptBody,
  ) {
    return this.bank.startReceipt(orderNumber, body);
  }

  @Post('orders/:orderNumber/receipt/confirm')
  @CustomerAuth()
  confirm(
    @Param('orderNumber', { schema: OrderNumberParam }) orderNumber: string,
    @Body({ schema: ConfirmReceiptBody }) body: ConfirmReceiptBody,
  ) {
    return this.bank.confirmReceipt(orderNumber, body);
  }

  @Post('orders/:orderNumber/receipt/reference')
  @CustomerAuth()
  reference(
    @Param('orderNumber', { schema: OrderNumberParam }) orderNumber: string,
    @Body({ schema: SubmitReferenceBody }) body: SubmitReferenceBody,
  ) {
    return this.bank.submitReference(orderNumber, body);
  }

  @Get('admin/payments/:id/receipt')
  @StaffAuth('payments.read')
  receipt(@Param('id', { schema: UuidParam }) id: string) {
    return this.bank.receiptUrl(id);
  }

  @Post('admin/payments/:id/approve-bank')
  @StaffAuth('payments.approve')
  approve(
    @Param('id', { schema: UuidParam }) id: string,
    @CurrentStaff() staff: StaffPrincipal,
    @Req() request: NodeRequest,
  ) {
    return this.bank.approve(id, {
      staffUserId: staff.staffId,
      ip: getClientInfo(request).ip,
    });
  }

  @Post('admin/payments/:id/reject-bank')
  @StaffAuth('payments.approve')
  reject(
    @Param('id', { schema: UuidParam }) id: string,
    @Body({ schema: RejectBankBody }) body: RejectBankBody,
    @CurrentStaff() staff: StaffPrincipal,
    @Req() request: NodeRequest,
  ) {
    return this.bank.reject(id, body.reason, {
      staffUserId: staff.staffId,
      ip: getClientInfo(request).ip,
    });
  }
}
