import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Redis } from 'ioredis';
import { ENV } from '../../config/env.js';
import type { Env } from '../../config/env.schema.js';
import { REDIS } from '../../redis/redis.tokens.js';
import type {
  ChapaInitializeInput,
  ChapaInitializeResult,
  ChapaSnapshot,
  ChapaVerifyResult,
} from './chapa.types.js';

const TIMEOUT_MS = 8_000;

@Injectable()
export class ChapaClient {
  private readonly logger = new Logger(ChapaClient.name);

  constructor(
    @Inject(ENV) private readonly env: Env,
    @Inject(REDIS) private readonly redis: Redis,
  ) {}

  localEnabled(): boolean {
    return this.env.CHAPA_LOCAL;
  }

  async initialize(
    input: ChapaInitializeInput,
  ): Promise<ChapaInitializeResult> {
    if (this.localEnabled()) {
      const checkoutUrl = `${this.env.STOREFRONT_ORIGIN}/market/checkout?localPay=1&tx_ref=${encodeURIComponent(input.txRef)}`;
      await this.redis.set(
        this.localKey(input.txRef),
        JSON.stringify({
          amountEtb: input.amountEtb,
          firstName: input.firstName,
          lastName: input.lastName,
          phone: input.phone,
          paid: false,
        }),
        'EX',
        24 * 60 * 60,
      );
      return {
        checkoutUrl,
        raw: {
          message: 'Local test checkout initialized',
          status: 'success',
          data: { checkout_url: checkoutUrl },
          tx_ref: input.txRef,
        },
        httpStatus: 200,
      };
    }

    const fallbackEmail = chapaFallbackEmail(input.phone);
    const preferredEmail = chapaEmail(input.email, input.phone);
    let response = await this.initializeRequest(input, preferredEmail);
    if (
      preferredEmail !== fallbackEmail &&
      chapaEmailRejected(response.json)
    ) {
      response = await this.initializeRequest(input, fallbackEmail);
    }
    const data = asRecord(response.json.data);
    const checkoutUrl =
      typeof data.checkout_url === 'string' ? data.checkout_url : '';
    if (response.status < 200 || response.status >= 300 || !checkoutUrl) {
      throw new Error(chapaErrorMessage(response.json));
    }
    return {
      checkoutUrl,
      raw: response.json,
      httpStatus: response.status,
    };
  }

  private initializeRequest(
    input: ChapaInitializeInput,
    email: string,
  ) {
    return this.request('/transaction/initialize', {
      method: 'POST',
      body: JSON.stringify({
        amount: input.amountEtb,
        currency: 'ETB',
        email,
        first_name: input.firstName,
        last_name: input.lastName,
        phone_number: chapaPhone(input.phone),
        tx_ref: input.txRef,
        callback_url: input.callbackUrl,
        return_url: input.returnUrl,
      }),
    });
  }

  async markLocalPaid(txRef: string): Promise<void> {
    const raw = await this.redis.get(this.localKey(txRef));
    if (!raw) return;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    parsed.paid = true;
    await this.redis.set(
      this.localKey(txRef),
      JSON.stringify(parsed),
      'EX',
      24 * 60 * 60,
    );
  }

  async verify(txRef: string): Promise<ChapaVerifyResult> {
    if (this.localEnabled()) {
      const raw = await this.redis.get(this.localKey(txRef));
      const stored = raw
        ? (JSON.parse(raw) as {
            amountEtb: string;
            firstName: string;
            lastName: string;
            phone: string;
            paid: boolean;
            forceTxRef?: string;
          })
        : null;
      const paid = Boolean(stored?.paid);
      const snapshot: ChapaSnapshot = {
        event: paid ? 'charge.success' : null,
        first_name: stored?.firstName ?? '',
        last_name: stored?.lastName ?? '',
        email: null,
        mobile: (stored?.phone ?? '').replace(/^\+/, ''),
        currency: 'ETB',
        amount: stored?.amountEtb ?? '0.00',
        charge: '0.00',
        status: paid ? 'success' : 'pending',
        mode: 'test',
        reference: `LOCAL${txRef.replace(/[^A-Za-z0-9]/g, '').slice(-12)}`,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
        type: 'API',
        tx_ref: stored?.forceTxRef ?? txRef,
        payment_method: 'test',
      };
      return {
        snapshot,
        raw: { status: paid ? 'success' : 'pending', data: snapshot },
        httpStatus: 200,
      };
    }

    const response = await this.request(
      `/transaction/verify/${encodeURIComponent(txRef)}`,
      { method: 'GET' },
    );
    const data = asRecord(response.json.data);
    return {
      snapshot: data as ChapaSnapshot,
      raw: response.json,
      httpStatus: response.status,
    };
  }

  private async request(
    path: string,
    init: { method: string; body?: string },
  ): Promise<{ status: number; json: Record<string, unknown> }> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    try {
      const response = await fetch(`${this.env.CHAPA_BASE_URL}${path}`, {
        method: init.method,
        headers: {
          Authorization: `Bearer ${this.env.CHAPA_SECRET}`,
          'Content-Type': 'application/json',
        },
        body: init.body,
        signal: controller.signal,
      });
      const json = (await response.json()) as Record<string, unknown>;
      if (!response.ok) {
        this.logger.warn(`Chapa ${path} returned ${response.status}`);
      }
      return { status: response.status, json };
    } finally {
      clearTimeout(timer);
    }
  }

  private localKey(txRef: string): string {
    return `chapa:local:${txRef}`;
  }
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object'
    ? (value as Record<string, unknown>)
    : {};
}

/** Chapa v1 expects `09xxxxxxxx` or `07xxxxxxxx`. */
function chapaPhone(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  if (digits.startsWith('251') && digits.length === 12) {
    return `0${digits.slice(3)}`;
  }
  return digits.startsWith('0') ? digits : phone;
}

/**
 * Chapa test initialize rejected `@gibe.et` and `@example.com`.
 * Guests have no checkout email, so fall back to a mailbox Chapa accepts.
 */
function chapaEmail(email: string | null | undefined, phone: string): string {
  const trimmed = email?.trim().toLowerCase() ?? '';
  if (trimmed && chapaAcceptsEmail(trimmed)) return trimmed;
  return chapaFallbackEmail(phone);
}

function chapaFallbackEmail(phone: string): string {
  const digits = phone.replace(/\D/g, '') || 'checkout';
  return `${digits}@gmail.com`;
}

function chapaAcceptsEmail(email: string): boolean {
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return false;
  const domain = email.slice(email.lastIndexOf('@') + 1);
  return (
    domain !== 'gibe.et' &&
    !domain.endsWith('.gibe.et') &&
    domain !== 'example.com' &&
    !domain.endsWith('.example.com')
  );
}

function chapaEmailRejected(json: Record<string, unknown>): boolean {
  const message = json.message;
  return Boolean(
    message &&
      typeof message === 'object' &&
      'email' in (message as Record<string, unknown>),
  );
}

function chapaErrorMessage(json: Record<string, unknown>): string {
  if (typeof json.message === 'string' && json.message.trim()) {
    return json.message;
  }
  if (json.message && typeof json.message === 'object') {
    const parts = Object.values(json.message as Record<string, unknown>)
      .flatMap((value) => (Array.isArray(value) ? value : [value]))
      .filter((value): value is string => typeof value === 'string');
    if (parts.length > 0) return parts.join(' ');
  }
  return 'Chapa initialize did not return a checkout URL.';
}
