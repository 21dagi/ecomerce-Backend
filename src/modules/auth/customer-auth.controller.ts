import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Patch,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import type { NodeRequest, NodeResponse } from '@nestjs/platform-node';
import { Throttle } from '@nestjs/throttler';
import { getClientInfo } from '../../common/http/client-info.js';
import { CartService } from '../cart/cart.service.js';
import { CustomerAuth, Public } from '../identity/access/access.decorators.js';
import type { CustomerPrincipal } from '../identity/access/access.types.js';
import { CurrentCustomer } from '../identity/access/current-principal.decorators.js';
import { SessionCookie } from '../identity/session/session-cookie.js';
import { SessionService } from '../identity/session/session.service.js';
import type { CustomerProfile } from './customer-profile.mapper.js';
import { CustomerAuthService, type SignedIn } from './customer-auth.service.js';
import { GoogleBody } from './dto/google.body.js';
import { LoginBody } from './dto/login.body.js';
import { RegisterBody } from './dto/register.body.js';
import { UpdateProfileBody } from './dto/update-profile.body.js';

const MINUTE = 60_000;

/** Customer sign-up, sign-in and session. Staff use `/admin/auth`. */
@Controller('auth')
export class CustomerAuthController {
  constructor(
    private readonly auth: CustomerAuthService,
    private readonly sessions: SessionService,
    private readonly cookies: SessionCookie,
    private readonly carts: CartService,
  ) {}

  @Post('register')
  @Public()
  @Throttle({ default: { limit: 5, ttl: MINUTE } })
  async register(
    @Body({ schema: RegisterBody }) body: RegisterBody,
    @Req() request: NodeRequest,
    @Res({ passthrough: true }) response: NodeResponse,
  ): Promise<{ customer: CustomerProfile }> {
    return this.signIn(
      request,
      response,
      await this.auth.register(body, getClientInfo(request)),
    );
  }

  @Post('login')
  @Public()
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 5, ttl: MINUTE } })
  async login(
    @Body({ schema: LoginBody }) body: LoginBody,
    @Req() request: NodeRequest,
    @Res({ passthrough: true }) response: NodeResponse,
  ): Promise<{ customer: CustomerProfile }> {
    return this.signIn(
      request,
      response,
      await this.auth.login(body, getClientInfo(request)),
    );
  }

  @Post('google')
  @Public()
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 10, ttl: MINUTE } })
  async google(
    @Body({ schema: GoogleBody }) body: GoogleBody,
    @Req() request: NodeRequest,
    @Res({ passthrough: true }) response: NodeResponse,
  ): Promise<{ customer: CustomerProfile }> {
    return this.signIn(
      request,
      response,
      await this.auth.loginWithGoogle(body.code, getClientInfo(request)),
    );
  }

  /** Idempotent: always clears the cookie, even without a valid session. */
  @Post('logout')
  @Public()
  @HttpCode(HttpStatus.NO_CONTENT)
  async logout(
    @Req() request: NodeRequest,
    @Res({ passthrough: true }) response: NodeResponse,
  ): Promise<void> {
    await this.auth.logout(this.cookies.read(request, 'customer'));
    this.cookies.clear(response, 'customer');
  }

  @Get('me')
  @CustomerAuth()
  async me(
    @CurrentCustomer() customer: CustomerPrincipal,
  ): Promise<{ customer: CustomerProfile }> {
    return { customer: await this.auth.me(customer.customerId) };
  }

  /** The email is how they sign in, so it cannot be changed here. */
  @Patch('me')
  @CustomerAuth()
  @Throttle({ default: { limit: 20, ttl: MINUTE } })
  async updateMe(
    @Body({ schema: UpdateProfileBody }) body: UpdateProfileBody,
    @CurrentCustomer() customer: CustomerPrincipal,
  ): Promise<{ customer: CustomerProfile }> {
    return {
      customer: await this.auth.updateProfile(customer.customerId, body),
    };
  }

  private async signIn(
    request: NodeRequest,
    response: NodeResponse,
    result: SignedIn,
  ): Promise<{ customer: CustomerProfile }> {
    this.cookies.set(
      response,
      'customer',
      result.session.cookieValue,
      this.sessions.cookieMaxAgeSeconds(result.session.record.expiresAt),
    );
    await this.carts.mergeOnLogin(result.profile.id, request, response);
    return { customer: result.profile };
  }
}
