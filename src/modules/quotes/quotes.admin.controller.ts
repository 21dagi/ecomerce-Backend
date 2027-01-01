import { Body, Controller, Get, Param, Patch, Req } from '@nestjs/common';
import type { NodeRequest } from '@nestjs/platform-node';
import { getClientInfo } from '../../common/http/client-info.js';
import { StaffAuth } from '../identity/access/access.decorators.js';
import type { StaffPrincipal } from '../identity/access/access.types.js';
import { CurrentStaff } from '../identity/access/current-principal.decorators.js';
import { UuidParam } from '../cart/dto/uuid.param.js';
import { PatchQuoteBody } from './dto/quote.body.js';
import { QuotesService } from './quotes.service.js';

@Controller('admin/quotes')
export class QuotesAdminController {
  constructor(private readonly quotes: QuotesService) {}

  /** List quote requests. */
  @Get()
  @StaffAuth('quotes.manage')
  list() {
    return this.quotes.list();
  }

  /** Set status, note or total. */
  @Patch(':id')
  @StaffAuth('quotes.manage')
  patch(
    @Param('id', { schema: UuidParam }) id: string,
    @Body({ schema: PatchQuoteBody }) body: PatchQuoteBody,
    @CurrentStaff() staff: StaffPrincipal,
    @Req() request: NodeRequest,
  ) {
    return this.quotes.patch(id, body, {
      staffUserId: staff.staffId,
      ip: getClientInfo(request).ip,
    });
  }
}
