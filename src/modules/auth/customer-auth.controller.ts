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

  /**
   * Create a customer account.
   *
   * Signs the customer in right away: the answer sets the
   * `gibe_customer_session` cookie. The phone is added later, on the profile
   * or at checkout. 409 `EMAIL_IN_USE` when the email has an account.
   */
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

  /**
   * Sign in as a customer.
   *
   * Sets the `gibe_customer_session` cookie, which your browser then sends by
   * itself. 401 `INVALID_CREDENTIALS` for a wrong email or password. Repeated
   * failures are slowed down.
   */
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

  /**
   * Sign in with Google.
   *
   * `code` comes from Google's sign-in window in the storefront, so it cannot
   * be tried from this page. 503 `GOOGLE_NOT_CONFIGURED` when the shop has no
   * Google keys.
   */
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
    await this.auth.logout(this.cookies.read(request, 'customer'));
    this.cookies.clear(response, 'customer');
  }

  /**
   * Who is signed in.
   *
   * 401 `AUTH_REQUIRED` when nobody is.
   */
  @Get('me')
  @CustomerAuth()
  async me(
    @CurrentCustomer() customer: CustomerPrincipal,
  ): Promise<{ customer: CustomerProfile }> {
    return { customer: await this.auth.me(customer.customerId) };
  }

  /**
   * Change name and phone.
   *
   * The email is how customers sign in, so it cannot be changed here. An empty
   * `phone` removes it.
   */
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
