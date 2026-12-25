import { Controller, Get } from '@nestjs/common';
import { Public } from '../identity/access/access.decorators.js';
import { DeliveryService } from './delivery.service.js';

@Controller('delivery-zones')
export class DeliveryPublicController {
  constructor(private readonly delivery: DeliveryService) {}

  @Get()
  @Public()
  list() {
    return this.delivery.listPublic();
  }
}
