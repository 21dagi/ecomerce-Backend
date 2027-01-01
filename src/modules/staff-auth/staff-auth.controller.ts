import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import type { NodeRequest, NodeResponse } from '@nestjs/platform-node';
import { Throttle } from '@nestjs/throttler';
import { getClientInfo } from '../../common/http/client-info.js';
import { Public, StaffAuth } from '../identity/access/access.decorators.js';
import type { StaffPrincipal } from '../identity/access/access.types.js';
import { CurrentStaff } from '../identity/access/current-principal.decorators.js';
import { SessionCookie } from '../identity/session/session-cookie.js';
import { SessionService } from '../identity/session/session.service.js';
import { StaffLoginBody } from './dto/staff-login.body.js';
import { StaffAuthService } from './staff-auth.service.js';
import type { StaffProfile } from './staff.repository.js';

/** Staff sign-in for the admin. Customers use `/auth`. */
@Controller('admin/auth')
export class StaffAuthController {
  constructor(
    private readonly auth: StaffAuthService,
    private readonly sessions: SessionService,
    private readonly cookies: SessionCookie,
  ) {}

  /**
   * Sign in as staff.
   *
   * Sets the `gibe_staff_session` cookie, which your browser then sends by
   * itself. It can be used next to a customer session. What you can do depends
   * on the role. 401 `INVALID_CREDENTIALS` for a wrong email or password.
   */
  @Post('login')
  @Public()
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 3, ttl: 60_000 } })
  async login(
    @Body({ schema: StaffLoginBody }) body: StaffLoginBody,
    @Req() request: NodeRequest,
    @Res({ passthrough: true }) response: NodeResponse,
  ): Promise<{ staff: StaffProfile; permissions: string[] }> {
    const { profile, session } = await this.auth.login(
      body,
      getClientInfo(request),
    );
    this.cookies.set(
      response,
      'staff',
      session.cookieValue,
      this.sessions.cookieMaxAgeSeconds(session.record.expiresAt),
    );
    return {
      staff: profile,
      permissions: await this.auth.permissionsOf(profile.role),
    };
  }

  /**
   * Sign out.
   *
   * Works without a session too. It always clears the cookie.
   */
  @Post('logout')
  @Public()
  @HttpCode(HttpStatus.NO_CONTENT)
  async logout(
    @Req() request: NodeRequest,
    @Res({ passthrough: true }) response: NodeResponse,
  ): Promise<void> {
    await this.auth.logout(this.cookies.read(request, 'staff'));
    this.cookies.clear(response, 'staff');
  }

  /** Who is signed in. */
  @Get('me')
  @StaffAuth()
  async me(
    @CurrentStaff() staff: StaffPrincipal,
  ): Promise<{ staff: StaffProfile }> {
    return { staff: await this.auth.me(staff.staffId) };
  }

  /**
   * What I may do.
   *
   * The permission codes of the signed-in staff member.
   */
  @Get('permissions')
  @StaffAuth()
  permissions(@CurrentStaff() staff: StaffPrincipal): {
    permissions: string[];
  } {
    return { permissions: [...staff.permissions].sort() };
  }
}
