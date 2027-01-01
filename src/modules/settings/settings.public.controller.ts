import { Controller, Get } from '@nestjs/common';
import { Public } from '../identity/access/access.decorators.js';
import { SettingsService } from './settings.service.js';

@Controller('settings')
export class SettingsPublicController {
  constructor(private readonly settings: SettingsService) {}

  /**
   * Shop name, contacts and links.
   *
   * The public part of the store settings.
   */
  @Get()
  @Public()
  get() {
    return this.settings.publicGet();
  }
}
