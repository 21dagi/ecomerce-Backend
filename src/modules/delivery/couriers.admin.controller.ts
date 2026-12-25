import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
} from '@nestjs/common';
import { StaffAuth } from '../identity/access/access.decorators.js';
import { UuidParam } from '../cart/dto/uuid.param.js';
import { CouriersService } from './couriers.service.js';
import {
  PatchCourierBody,
  UpsertCourierBody,
} from './dto/upsert-courier.body.js';

@Controller('admin/couriers')
export class CouriersAdminController {
  constructor(private readonly couriers: CouriersService) {}

  @Get()
  @StaffAuth('orders.read')
  list() {
    return this.couriers.list();
  }

  @Post()
  @StaffAuth('couriers.write')
  create(@Body({ schema: UpsertCourierBody }) body: UpsertCourierBody) {
    return this.couriers.create(body);
  }

  @Patch(':id')
  @StaffAuth('couriers.write')
  patch(
    @Param('id', { schema: UuidParam }) id: string,
    @Body({ schema: PatchCourierBody }) body: PatchCourierBody,
  ) {
    return this.couriers.patch(id, body);
  }

  @Delete(':id')
  @StaffAuth('couriers.write')
  @HttpCode(HttpStatus.NO_CONTENT)
  async remove(@Param('id', { schema: UuidParam }) id: string) {
    await this.couriers.remove(id);
  }
}
