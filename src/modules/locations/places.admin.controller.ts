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
  Query,
  Req,
} from '@nestjs/common';
import type { NodeRequest } from '@nestjs/platform-node';
import { getClientInfo } from '../../common/http/client-info.js';
import { UuidParam } from '../cart/dto/uuid.param.js';
import { StaffAuth } from '../identity/access/access.decorators.js';
import type { StaffPrincipal } from '../identity/access/access.types.js';
import { CurrentStaff } from '../identity/access/current-principal.decorators.js';
import { ListMissesQuery, ListPlacesQuery } from './dto/list-places.query.js';
import {
  CreatePlaceBody,
  LinkMissBody,
  PatchPlaceBody,
} from './dto/place.body.js';
import { MissedSearchesService } from './missed-searches.service.js';
import { PlacesService } from './places.service.js';

@Controller('admin/places')
export class PlacesAdminController {
  constructor(
    private readonly places: PlacesService,
    private readonly misses: MissedSearchesService,
  ) {}

  /**
   * List places.
   *
   * `state` can be `all`, `hidden` or `edited`.
   */
  @Get()
  @StaffAuth('zones.write')
  list(@Query({ schema: ListPlacesQuery }) query: ListPlacesQuery) {
    return this.places.list(query);
  }

  /**
   * Add a place.
   *
   * Its road distance is measured in the background.
   */
  @Post()
  @StaffAuth('zones.write')
  create(
    @Body({ schema: CreatePlaceBody }) body: CreatePlaceBody,
    @CurrentStaff() staff: StaffPrincipal,
    @Req() request: NodeRequest,
  ) {
    return this.places.create(body, meta(staff, request));
  }

  /** Searches that found nothing. */
  @Get('not-found')
  @StaffAuth('zones.write')
  listMisses(@Query({ schema: ListMissesQuery }) query: ListMissesQuery) {
    return this.misses.list(query);
  }

  /**
   * Give a place this name too.
   *
   * Customers who search it again find the place.
   */
  @Post('not-found/:id/link')
  @StaffAuth('zones.write')
  @HttpCode(HttpStatus.OK)
  linkMiss(
    @Param('id', { schema: UuidParam }) id: string,
    @Body({ schema: LinkMissBody }) body: LinkMissBody,
    @CurrentStaff() staff: StaffPrincipal,
    @Req() request: NodeRequest,
  ) {
    return this.misses.link(id, body.placeId, meta(staff, request));
  }

  /** Forget a search. */
  @Delete('not-found/:id')
  @StaffAuth('zones.write')
  @HttpCode(HttpStatus.NO_CONTENT)
  dismissMiss(@Param('id', { schema: UuidParam }) id: string) {
    return this.misses.dismiss(id);
  }

  /**
   * Change or hide a place.
   *
   * Only the fields you send are changed.
   */
  @Patch(':id')
  @StaffAuth('zones.write')
  patch(
    @Param('id', { schema: UuidParam }) id: string,
    @Body({ schema: PatchPlaceBody }) body: PatchPlaceBody,
    @CurrentStaff() staff: StaffPrincipal,
    @Req() request: NodeRequest,
  ) {
    return this.places.patch(id, body, meta(staff, request));
  }

  /**
   * Delete a place.
   *
   * 409 for places that came from the map. Hide those instead.
   */
  @Delete(':id')
  @StaffAuth('zones.write')
  @HttpCode(HttpStatus.NO_CONTENT)
  remove(
    @Param('id', { schema: UuidParam }) id: string,
    @CurrentStaff() staff: StaffPrincipal,
    @Req() request: NodeRequest,
  ) {
    return this.places.remove(id, meta(staff, request));
  }
}

function meta(staff: StaffPrincipal, request: NodeRequest) {
  return { staffUserId: staff.staffId, ip: getClientInfo(request).ip };
}
