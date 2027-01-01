import { Body, Controller, Get, Param, Post, Req } from '@nestjs/common';
import type { NodeRequest } from '@nestjs/platform-node';
import { getClientInfo } from '../../common/http/client-info.js';
import { UuidParam } from '../cart/dto/uuid.param.js';
import {
  CustomerAuth,
  StaffAuth,
} from '../identity/access/access.decorators.js';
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

  /**
   * Receipt, step 1: ask for an upload address.
   *
   * First choose `BANK_TRANSFER` with `POST /me/orders/{orderNumber}/pay`.
   * Send the picture to the returned address with PUT.
   */
  @Post('orders/:orderNumber/receipt')
  @CustomerAuth()
  start(
    @Param('orderNumber', { schema: OrderNumberParam }) orderNumber: string,
    @Body({ schema: StartReceiptBody }) body: StartReceiptBody,
  ) {
    return this.bank.startReceipt(orderNumber, body);
  }

  /**
   * Receipt, step 2: send it for checking.
   *
   * The time to pay stops while staff check it.
   */
  @Post('orders/:orderNumber/receipt/confirm')
  @CustomerAuth()
  confirm(
    @Param('orderNumber', { schema: OrderNumberParam }) orderNumber: string,
    @Body({ schema: ConfirmReceiptBody }) body: ConfirmReceiptBody,
  ) {
    return this.bank.confirmReceipt(orderNumber, body);
  }

  /**
   * Or send the transaction code.
   *
   * Instead of a picture. The code must look like one of that bank, otherwise
   * 400 `PAYMENT_REFERENCE_INVALID`. 409 `PAYMENT_REFERENCE_USED` when it
   * already paid another order.
   */
  @Post('orders/:orderNumber/receipt/reference')
  @CustomerAuth()
  reference(
    @Param('orderNumber', { schema: OrderNumberParam }) orderNumber: string,
    @Body({ schema: SubmitReferenceBody }) body: SubmitReferenceBody,
  ) {
    return this.bank.submitReference(orderNumber, body);
  }

  /**
   * See a receipt.
   *
   * A link that works for two minutes, or the transaction code.
   */
  @Get('admin/payments/:id/receipt')
  @StaffAuth('payments.read')
  receipt(@Param('id', { schema: UuidParam }) id: string) {
    return this.bank.receiptUrl(id);
  }

  /**
   * Approve a bank payment.
   *
   * After checking that the money arrived. The order becomes paid.
   */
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

  /**
   * Reject a bank payment.
   *
   * The customer sees the reason and can pay again.
   */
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
