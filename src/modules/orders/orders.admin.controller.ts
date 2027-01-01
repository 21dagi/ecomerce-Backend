import {
  Body,
  Controller,
  Get,
  Header,
  Param,
  Patch,
  Post,
  Req,
  StreamableFile,
} from '@nestjs/common';
import type { NodeRequest } from '@nestjs/platform-node';
import { getClientInfo } from '../../common/http/client-info.js';
import { StaffAuth } from '../identity/access/access.decorators.js';
import type { StaffPrincipal } from '../identity/access/access.types.js';
import { CurrentStaff } from '../identity/access/current-principal.decorators.js';
import { RequestRefundBody } from '../payments/dto/refund.body.js';
import { RefundsService } from '../payments/refunds.service.js';
import { DeliverBody } from './dto/deliver.body.js';
import { EditDeliveryBody } from './dto/edit-delivery.body.js';
import { NoteBody } from './dto/note.body.js';
import { OrderNumberParam } from './dto/order-number.param.js';
import { OrderNumbersBody } from './dto/order-numbers.body.js';
import { ReasonBody } from './dto/reason.body.js';
import { timingLabel } from './orders.mapper.js';
import { OrdersReadService } from './orders-read.service.js';
import { OrdersService } from './orders.service.js';

@Controller('admin/orders')
export class OrdersAdminController {
  constructor(
    private readonly reads: OrdersReadService,
    private readonly orders: OrdersService,
    private readonly refunds: RefundsService,
  ) {}

  /**
   * List orders.
   *
   * All of them, newest first, with payment and delivery.
   */
  @Get()
  @StaffAuth('orders.read')
  list() {
    return this.reads.listAdmin();
  }

  /** Download orders as CSV. */
  @Get('export')
  @StaffAuth('reports.export')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  @Header('Content-Disposition', 'attachment; filename="gibe-orders.csv"')
  async export() {
    const { items } = await this.reads.listAdmin();
    const header = [
      'Order',
      'Date',
      'Status',
      'Customer',
      'Phone',
      'Area',
      'Place',
      'Address',
      'Distance km',
      'Items',
      'Subtotal ETB',
      'Delivery ETB',
      'Total ETB',
      'Payment method',
      'Payment timing',
      'Payment status',
      'Chapa reference',
      'Transaction',
      'Chapa fee ETB',
      'Driver',
      'Tracking',
    ];
    const csv = [
      header.join(','),
      ...items.map((order) =>
        [
          order.orderNumber,
          order.createdAt,
          order.stage,
          csvCell(order.customerName),
          order.phone,
          csvCell(order.deliveryZone),
          csvCell(order.place?.name ?? ''),
          csvCell(order.deliveryAddress),
          order.place?.km ?? '',
          csvCell(
            order.items
              .map((item) => `${item.productName} x${item.quantity}`)
              .join('; '),
          ),
          order.subtotalEtb,
          order.deliveryFeeEtb,
          order.totalEtb,
          order.paymentMethod,
          timingLabel(order.paymentTiming),
          order.paymentStatus,
          csvCell(order.payment.reference),
          csvCell(order.txRef),
          order.payment.charge,
          csvCell(order.shipment?.courierName ?? ''),
          csvCell(order.shipment?.reference ?? ''),
        ].join(','),
      ),
    ].join('\n');
    return new StreamableFile(Buffer.from(csv, 'utf8'));
  }

  /**
   * Pack orders.
   *
   * One or several confirmed orders. Orders to collect in person become ready
   * to collect.
   */
  @Post('pack')
  @StaffAuth('orders.pack')
  pack(
    @Body({ schema: OrderNumbersBody }) body: OrderNumbersBody,
    @CurrentStaff() staff: StaffPrincipal,
    @Req() request: NodeRequest,
  ) {
    return this.orders.pack(body.orderNumbers, metaOf(staff, request));
  }

  /**
   * Hand packages to their drivers.
   *
   * The drivers must have confirmed. The customers get an SMS.
   */
  @Post('hand-over')
  @StaffAuth('orders.dispatch')
  handOver(
    @Body({ schema: OrderNumbersBody }) body: OrderNumbersBody,
    @CurrentStaff() staff: StaffPrincipal,
    @Req() request: NodeRequest,
  ) {
    return this.orders.handOver(body.orderNumbers, metaOf(staff, request));
  }

  /**
   * Read one order.
   *
   * With payment checks, delivery, refunds and history.
   */
  @Get(':orderNumber')
  @StaffAuth('orders.read')
  get(@Param('orderNumber', { schema: OrderNumberParam }) orderNumber: string) {
    return this.reads.getAdmin(orderNumber);
  }

  /**
   * Confirm an order.
   *
   * A paid order is checked against the gateway first: 409
   * `PAYMENT_CHECK_FAILED` when something differs. For pay on delivery,
   * confirming takes the stock.
   */
  @Post(':orderNumber/confirm')
  @StaffAuth('orders.confirm')
  confirm(
    @Param('orderNumber', { schema: OrderNumberParam }) orderNumber: string,
    @CurrentStaff() staff: StaffPrincipal,
    @Req() request: NodeRequest,
  ) {
    return this.orders.confirm(orderNumber, metaOf(staff, request));
  }

  /**
   * Mark delivered or collected.
   *
   * `receivedBy` is who took it. For cash orders send `cashCollected`.
   */
  @Post(':orderNumber/deliver')
  @StaffAuth('orders.deliver')
  deliver(
    @Param('orderNumber', { schema: OrderNumberParam }) orderNumber: string,
    @Body({ schema: DeliverBody }) body: DeliverBody,
    @CurrentStaff() staff: StaffPrincipal,
    @Req() request: NodeRequest,
  ) {
    return this.orders.deliver(orderNumber, body, metaOf(staff, request));
  }

  /** Record collected cash. */
  @Post(':orderNumber/collect')
  @StaffAuth('payments.approve')
  collect(
    @Param('orderNumber', { schema: OrderNumberParam }) orderNumber: string,
    @CurrentStaff() staff: StaffPrincipal,
    @Req() request: NodeRequest,
  ) {
    return this.orders.collect(orderNumber, metaOf(staff, request));
  }

  /**
   * The delivery failed.
   *
   * The order goes back to packed, so another driver can be asked.
   */
  @Post(':orderNumber/not-delivered')
  @StaffAuth('orders.dispatch')
  notDelivered(
    @Param('orderNumber', { schema: OrderNumberParam }) orderNumber: string,
    @Body({ schema: ReasonBody }) body: ReasonBody,
    @CurrentStaff() staff: StaffPrincipal,
    @Req() request: NodeRequest,
  ) {
    return this.orders.notDelivered(
      orderNumber,
      body.reason,
      metaOf(staff, request),
    );
  }

  /**
   * Cancel an order.
   *
   * The stock goes back. A paid order gets a refund request for the full
   * amount.
   */
  @Post(':orderNumber/cancel')
  @StaffAuth('orders.cancel')
  cancel(
    @Param('orderNumber', { schema: OrderNumberParam }) orderNumber: string,
    @Body({ schema: ReasonBody }) body: ReasonBody,
    @CurrentStaff() staff: StaffPrincipal,
    @Req() request: NodeRequest,
  ) {
    return this.orders.cancel(orderNumber, body.reason, metaOf(staff, request));
  }

  /**
   * Change who receives it.
   *
   * Name, phone and address. The price stays.
   */
  @Patch(':orderNumber/delivery')
  @StaffAuth('orders.edit')
  edit(
    @Param('orderNumber', { schema: OrderNumberParam }) orderNumber: string,
    @Body({ schema: EditDeliveryBody }) body: EditDeliveryBody,
    @CurrentStaff() staff: StaffPrincipal,
    @Req() request: NodeRequest,
  ) {
    return this.orders.editDelivery(orderNumber, body, metaOf(staff, request));
  }

  /**
   * Add a private note.
   *
   * The customer never sees it.
   */
  @Post(':orderNumber/notes')
  @StaffAuth('orders.read')
  note(
    @Param('orderNumber', { schema: OrderNumberParam }) orderNumber: string,
    @Body({ schema: NoteBody }) body: NoteBody,
    @CurrentStaff() staff: StaffPrincipal,
    @Req() request: NodeRequest,
  ) {
    return this.orders.addNote(orderNumber, body.text, metaOf(staff, request));
  }

  /**
   * Open a refund for an order.
   *
   * By staff. Customers ask through `POST /me/orders/{orderNumber}/refunds`.
   * 409 `REFUND_INVALID` when more is asked than was paid, or one is open.
   */
  @Post(':orderNumber/refunds')
  @StaffAuth('refunds.request')
  refund(
    @Param('orderNumber', { schema: OrderNumberParam }) orderNumber: string,
    @Body({ schema: RequestRefundBody }) body: RequestRefundBody,
    @CurrentStaff() staff: StaffPrincipal,
    @Req() request: NodeRequest,
  ) {
    return this.refunds.request(
      orderNumber,
      body.amountEtb,
      body.reason,
      metaOf(staff, request),
    );
  }
}

function metaOf(staff: StaffPrincipal, request: NodeRequest) {
  return { staffUserId: staff.staffId, ip: getClientInfo(request).ip };
}

function csvCell(value: string) {
  if (/[",\n]/.test(value)) return `"${value.replaceAll('"', '""')}"`;
  return value;
}
