import { HttpStatus, Injectable } from '@nestjs/common';
import { AppError } from '../../common/errors/app-error.js';
import { ErrorCode } from '../../common/errors/error-codes.js';
import type { SupportChatListQuery } from './dto/support-chat.body.js';
import { SupportChatRepository } from './support-chat.repository.js';

type Thread = NonNullable<
  Awaited<ReturnType<SupportChatRepository['findById']>>
>;

/** One chat per signed-in customer, answered by any staff member. */
@Injectable()
export class SupportChatService {
  constructor(private readonly chats: SupportChatRepository) {}

  // Customer side

  async forCustomer(customerId: string, guestThreadId: string | null) {
    if (guestThreadId) {
      await this.chats.adoptGuestThread(guestThreadId, customerId);
    }
    return this.customerPayload(await this.chats.findByCustomer(customerId));
  }

  async sendAsCustomer(customerId: string, body: string) {
    await this.chats.transaction(async (tx) => {
      const thread = await this.chats.ensureThread(tx, customerId);
      // Checked under the lock, so nothing slips in while staff block.
      if (thread.blockedAt) {
        throw new AppError(
          ErrorCode.SUPPORT_CHAT_BLOCKED,
          HttpStatus.FORBIDDEN,
          'You can no longer send messages to support from this account.',
        );
      }
      await this.chats.insertMessage(tx, thread.id, 'customer', body, null);
    });
    return this.customerPayload(await this.chats.findByCustomer(customerId));
  }

  async readAsCustomer(customerId: string, messageId: string) {
    const thread = await this.chats.findByCustomer(customerId);
    if (thread) await this.chats.markRead(thread.id, 'customer', messageId);
  }

  async customerUnread(customerId: string) {
    return { unread: await this.chats.customerUnread(customerId) };
  }

  // Staff side

  async list(query: SupportChatListQuery) {
    const [rows, unread, blocked] = await Promise.all([
      this.chats.list(query),
      this.chats.staffUnread(),
      this.chats.blockedCount(),
    ]);
    return {
      items: rows.map((row) => ({
        ...row,
        phone: row.phone ?? '',
        email: row.email ?? '',
        avatarUrl: row.avatarUrl ?? '',
        lastMessage: row.lastMessage ?? '',
        lastMessageAt: row.lastMessageAt.toISOString(),
        blockedAt: row.blockedAt?.toISOString() ?? null,
      })),
      unreadMessages: unread.messages,
      blockedCount: blocked,
    };
  }

  async staffUnread() {
    const { messages, chats } = await this.chats.staffUnread();
    return { messages, chats };
  }

  async forStaff(id: string, showOrders: boolean) {
    const thread = await this.require(id);
    const [messages, customer, orders] = await Promise.all([
      this.messages(id),
      this.chats.customer(thread.customerId!),
      showOrders ? this.chats.customerOrders(thread.customerId!) : null,
    ]);
    return {
      id,
      blockedAt: thread.blockedAt?.toISOString() ?? null,
      customerReadAt: thread.customerReadAt?.toISOString() ?? null,
      messages,
      customer: {
        id: customer!.id,
        name: customer!.name,
        phone: customer!.phone ?? '',
        email: customer!.email ?? '',
        avatarUrl: customer!.avatarUrl ?? '',
        joinedAt: customer!.joinedAt.toISOString(),
      },
      orders: orders && {
        ...orders,
        recent: orders.recent.map((order) => ({
          ...order,
          placedAt: order.placedAt.toISOString(),
        })),
      },
    };
  }

  async reply(id: string, body: string, staffUserId: string) {
    await this.require(id);
    await this.chats.transaction(async (tx) => {
      const thread = await this.chats.lock(tx, id);
      if (thread!.blockedAt) {
        throw new AppError(
          ErrorCode.CONFLICT,
          HttpStatus.CONFLICT,
          'This customer is blocked. Unblock them to reply.',
        );
      }
      await this.chats.insertMessage(tx, id, 'staff', body, staffUserId);
    });
    return { messages: await this.messages(id) };
  }

  async readAsStaff(id: string, messageId: string) {
    await this.require(id);
    await this.chats.markRead(id, 'staff', messageId);
  }

  async setBlocked(
    id: string,
    blocked: boolean,
    staffUserId: string,
    ip: string | null,
  ) {
    await this.require(id);
    await this.chats.transaction(async (tx) => {
      const thread = await this.chats.lock(tx, id);
      if (Boolean(thread!.blockedAt) === blocked) return;
      await this.chats.setBlocked(tx, thread!, blocked, staffUserId, ip);
    });
  }

  private async customerPayload(thread: Thread | null) {
    return {
      blocked: Boolean(thread?.blockedAt),
      staffReadAt: thread?.staffReadAt?.toISOString() ?? null,
      messages: thread ? await this.messages(thread.id) : [],
    };
  }

  private async messages(threadId: string) {
    const rows = await this.chats.messages(threadId);
    return rows.map((row) => ({
      id: row.id,
      sender: row.sender as 'customer' | 'staff',
      body: row.body,
      createdAt: row.createdAt.toISOString(),
    }));
  }

  /** Chats without an account are from before sign-in was required. */
  private async require(id: string) {
    const thread = await this.chats.findById(id);
    if (!thread?.customerId) {
      throw new AppError(
        ErrorCode.NOT_FOUND,
        HttpStatus.NOT_FOUND,
        'That chat was not found.',
      );
    }
    return thread;
  }
}
