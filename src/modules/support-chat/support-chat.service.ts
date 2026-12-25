import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { asc, desc, eq } from 'drizzle-orm';
import type { NodeRequest, NodeResponse } from '@nestjs/platform-node';
import { AppError } from '../../common/errors/app-error.js';
import { ErrorCode } from '../../common/errors/error-codes.js';
import type { Database } from '../../database/database.client.js';
import { DB } from '../../database/database.tokens.js';
import {
  customers,
  supportChatMessages,
  supportChatThreads,
} from '../../database/schema/index.js';
import { SessionCookie } from '../identity/session/session-cookie.js';
import { SessionService } from '../identity/session/session.service.js';
import type { SupportChatMessageBody } from './dto/support-chat.body.js';
import { SupportChatCookie } from './support-chat.cookie.js';

const WELCOME =
  'Hello, this is Gibe Support. Tell us what you need and we will reply here.';

@Injectable()
export class SupportChatService {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly sessions: SessionService,
    private readonly sessionCookies: SessionCookie,
    private readonly chatCookies: SupportChatCookie,
  ) {}

  async getThread(request: NodeRequest, response: NodeResponse) {
    const thread = await this.resolveThread(request, response);
    return this.threadPayload(thread.id);
  }

  async sendCustomerMessage(
    request: NodeRequest,
    response: NodeResponse,
    body: SupportChatMessageBody,
  ) {
    const thread = await this.resolveThread(request, response);
    await this.insertMessage(thread.id, 'customer', body.body, null);
    return this.threadPayload(thread.id);
  }

  async listThreads() {
    const rows = await this.db
      .select({
        id: supportChatThreads.id,
        displayName: supportChatThreads.displayName,
        customerId: supportChatThreads.customerId,
        customerPhone: customers.phone,
        lastMessageAt: supportChatThreads.lastMessageAt,
        createdAt: supportChatThreads.createdAt,
      })
      .from(supportChatThreads)
      .leftJoin(customers, eq(customers.id, supportChatThreads.customerId))
      .orderBy(desc(supportChatThreads.lastMessageAt));

    const items = await Promise.all(
      rows.map(async (row) => {
        const [last] = await this.db
          .select({
            body: supportChatMessages.body,
            sender: supportChatMessages.sender,
          })
          .from(supportChatMessages)
          .where(eq(supportChatMessages.threadId, row.id))
          .orderBy(desc(supportChatMessages.createdAt))
          .limit(1);
        return {
          id: row.id,
          displayName: row.displayName,
          customerId: row.customerId,
          phone: row.customerPhone ?? '',
          lastMessage: last?.body ?? '',
          lastSender: last?.sender ?? 'staff',
          lastMessageAt: row.lastMessageAt.toISOString(),
          createdAt: row.createdAt.toISOString(),
        };
      }),
    );
    return { items };
  }

  async getAdminThread(id: string) {
    await this.requireThread(id);
    return this.threadPayload(id);
  }

  async sendStaffMessage(id: string, body: SupportChatMessageBody, staffUserId: string) {
    await this.requireThread(id);
    await this.insertMessage(id, 'staff', body.body, staffUserId);
    return this.threadPayload(id);
  }

  private async resolveThread(request: NodeRequest, response: NodeResponse) {
    const session = await this.sessions.load(
      'customer',
      this.sessionCookies.read(request, 'customer'),
    );
    const cookieThreadId = this.chatCookies.readThreadId(request);

    if (session) {
      const customerId = session.record.userId;
      const [owned] = await this.db
        .select()
        .from(supportChatThreads)
        .where(eq(supportChatThreads.customerId, customerId))
        .limit(1);
      if (owned) {
        this.chatCookies.write(response, owned.id);
        return owned;
      }

      if (cookieThreadId) {
        const guest = await this.findThread(cookieThreadId);
        if (guest && !guest.customerId) {
          const name = await this.customerName(customerId);
          const [attached] = await this.db
            .update(supportChatThreads)
            .set({
              customerId,
              displayName: name,
              updatedAt: new Date(),
            })
            .where(eq(supportChatThreads.id, guest.id))
            .returning();
          this.chatCookies.write(response, attached!.id);
          return attached!;
        }
      }

      const created = await this.createThread({
        customerId,
        displayName: await this.customerName(customerId),
      });
      this.chatCookies.write(response, created.id);
      return created;
    }

    if (cookieThreadId) {
      const existing = await this.findThread(cookieThreadId);
      if (existing) {
        this.chatCookies.write(response, existing.id);
        return existing;
      }
    }

    const created = await this.createThread({ displayName: 'Guest' });
    this.chatCookies.write(response, created.id);
    return created;
  }

  private async createThread(input: {
    customerId?: string;
    displayName: string;
  }) {
    const [thread] = await this.db.transaction(async (tx) => {
      const created = await tx
        .insert(supportChatThreads)
        .values({
          customerId: input.customerId ?? null,
          displayName: input.displayName,
        })
        .returning();
      await tx.insert(supportChatMessages).values({
        threadId: created[0]!.id,
        sender: 'staff',
        body: WELCOME,
      });
      return created;
    });
    return thread!;
  }

  private async insertMessage(
    threadId: string,
    sender: 'customer' | 'staff',
    body: string,
    staffUserId: string | null,
  ) {
    const now = new Date();
    await this.db.transaction(async (tx) => {
      await tx.insert(supportChatMessages).values({
        threadId,
        sender,
        body,
        staffUserId,
      });
      await tx
        .update(supportChatThreads)
        .set({ lastMessageAt: now, updatedAt: now })
        .where(eq(supportChatThreads.id, threadId));
    });
  }

  private async threadPayload(threadId: string) {
    const thread = await this.requireThread(threadId);
    const messages = await this.db
      .select()
      .from(supportChatMessages)
      .where(eq(supportChatMessages.threadId, threadId))
      .orderBy(asc(supportChatMessages.createdAt));
    return {
      thread: {
        id: thread.id,
        displayName: thread.displayName,
        lastMessageAt: thread.lastMessageAt.toISOString(),
      },
      messages: messages.map((row) => ({
        id: row.id,
        sender: row.sender as 'customer' | 'staff',
        body: row.body,
        createdAt: row.createdAt.toISOString(),
      })),
    };
  }

  private async findThread(id: string) {
    const [row] = await this.db
      .select()
      .from(supportChatThreads)
      .where(eq(supportChatThreads.id, id))
      .limit(1);
    return row ?? null;
  }

  private async requireThread(id: string) {
    const row = await this.findThread(id);
    if (!row) {
      throw new AppError(
        ErrorCode.NOT_FOUND,
        HttpStatus.NOT_FOUND,
        'That chat was not found.',
      );
    }
    return row;
  }

  private async customerName(customerId: string) {
    const [row] = await this.db
      .select({ fullName: customers.fullName })
      .from(customers)
      .where(eq(customers.id, customerId))
      .limit(1);
    return row?.fullName?.trim() || 'Customer';
  }
}
