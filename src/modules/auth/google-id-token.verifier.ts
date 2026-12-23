import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import { OAuth2Client } from 'google-auth-library';
import { AppError } from '../../common/errors/app-error.js';
import { describeError } from '../../common/errors/describe-error.js';
import { ErrorCode } from '../../common/errors/error-codes.js';
import { ENV } from '../../config/env.js';
import type { Env } from '../../config/env.schema.js';

/** Claims from a Google ID token that this server verified itself. */
export interface GoogleIdentity {
  sub: string;
  email: string | null;
  emailVerified: boolean;
  name: string | null;
  givenName: string | null;
  familyName: string | null;
  picture: string | null;
  locale: string | null;
  hostedDomain: string | null;
  /** The verified claims, for `raw_claims`. The token itself is never stored. */
  claims: Record<string, unknown>;
}

/**
 * Exchanges a Google authorization code (GIS popup, `redirect_uri: postmessage`)
 * with the client secret, then verifies the ID token's signature, issuer,
 * audience and expiry. Nothing the browser says about the profile is trusted.
 */
@Injectable()
export class GoogleIdTokenVerifier {
  private readonly logger = new Logger(GoogleIdTokenVerifier.name);
  private readonly client: OAuth2Client | null;
  private readonly clientId: string | undefined;

  constructor(@Inject(ENV) env: Env) {
    this.clientId = env.GOOGLE_CLIENT_ID;
    this.client =
      env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET
        ? new OAuth2Client({
            clientId: env.GOOGLE_CLIENT_ID,
            clientSecret: env.GOOGLE_CLIENT_SECRET,
            redirectUri: 'postmessage',
          })
        : null;
  }

  async verifyCode(code: string): Promise<GoogleIdentity> {
    if (!this.client || !this.clientId) {
      throw new AppError(
        ErrorCode.GOOGLE_NOT_CONFIGURED,
        HttpStatus.SERVICE_UNAVAILABLE,
        'Google sign-in is not available.',
      );
    }

    let idToken: string | null | undefined;
    try {
      ({
        tokens: { id_token: idToken },
      } = await this.client.getToken(code));
    } catch (error) {
      throw this.exchangeError(error);
    }
    if (!idToken) throw invalidToken();

    let claims: Record<string, unknown> | undefined;
    try {
      const ticket = await this.client.verifyIdToken({
        idToken,
        audience: this.clientId,
      });
      claims = ticket.getPayload() as Record<string, unknown> | undefined;
    } catch (error) {
      this.logger.warn(`Google ID token rejected: ${describeError(error)}`);
      throw invalidToken();
    }
    if (!claims || typeof claims.sub !== 'string' || claims.sub.length > 255) {
      throw invalidToken();
    }

    const text = (key: string) =>
      typeof claims[key] === 'string' ? (claims[key] as string) : null;
    const email = text('email')?.trim().toLowerCase() || null;
    return {
      sub: claims.sub,
      email,
      emailVerified: email !== null && claims.email_verified === true,
      name: text('name'),
      givenName: text('given_name'),
      familyName: text('family_name'),
      picture: text('picture'),
      locale: text('locale'),
      hostedDomain: text('hd'),
      claims,
    };
  }

  /** A rejected code is the client's fault (401); anything else is Google being unreachable (503). */
  private exchangeError(error: unknown): AppError {
    const status = (error as { response?: { status?: unknown } }).response
      ?.status;
    if (typeof status === 'number' && status >= 400 && status < 500) {
      return invalidToken();
    }
    this.logger.error(`Google code exchange failed: ${describeError(error)}`);
    return new AppError(
      ErrorCode.SERVICE_UNAVAILABLE,
      HttpStatus.SERVICE_UNAVAILABLE,
      'Google sign-in is temporarily unavailable.',
    );
  }
}

function invalidToken(): AppError {
  return new AppError(
    ErrorCode.GOOGLE_TOKEN_INVALID,
    HttpStatus.UNAUTHORIZED,
    'Google sign-in failed. Please try again.',
  );
}
