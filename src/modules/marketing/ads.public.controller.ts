import { Controller, Get } from '@nestjs/common';
import { Public } from '../identity/access/access.decorators.js';
import { AdsService } from './ads.service.js';

@Controller('ads')
export class AdsPublicController {
  constructor(private readonly ads: AdsService) {}

  /**
   * Homepage ads.
   *
   * Only live ones whose dates include today.
   */
  @Get('hero')
  @Public()
  hero() {
    return this.ads.listPublic();
  }
}
