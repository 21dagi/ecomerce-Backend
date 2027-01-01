import { Controller, Get, Param, Req } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { NodeRequest } from '@nestjs/platform-node';
import { getClientInfo } from '../../common/http/client-info.js';
import { Public } from '../identity/access/access.decorators.js';
import { WarrantySerialParam } from './dto/warranty.body.js';
import { WarrantyService } from './warranty.service.js';

@Controller('warranty')
export class WarrantyPublicController {
  constructor(private readonly warranty: WarrantyService) {}

  /**
   * Check a warranty.
   *
   * Product, cover dates and order number of a serial number. No customer
   * details.
   */
  @Get(':serial')
  @Public()
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  lookup(
    @Param('serial', { schema: WarrantySerialParam }) serial: string,
    @Req() request: NodeRequest,
  ) {
    return this.warranty.lookup(serial, getClientInfo(request).ip);
  }
}
