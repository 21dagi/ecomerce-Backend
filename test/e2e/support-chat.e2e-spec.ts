import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { signValue } from '../../src/common/crypto/signed-value.js';
import { ErrorCode } from '../../src/common/errors/error-codes.js';
import {
  auditLogs,
  supportChatMessages,
  supportChatThreads,
} from '../../src/database/schema/index.js';
import { createTestApp, type TestAppContext } from './create-test-app.js';
import {
  createStaffUser,
  extractCookies,
  firstCookiePair,
  seedAccessControl,
} from './factories.js';

const ORIGIN = 'http://localhost:3001';
const INBOX = '/admin/support/chat';

describe('Support chat (e2e)', () => {
  let ctx: TestAppContext;

  beforeAll(async () => {
    ctx = await createTestApp();
  });

  beforeEach(async () => {
    await ctx.resetState();
    await seedAccessControl(ctx.db);
  });

  afterAll(async () => {
    await ctx.close();
  });

  const get = (cookie: string, path: string) =>
    ctx.http.get(path).set('Cookie', cookie);
  const post = (cookie: string, path: string, body: object = {}) =>
    ctx.http.post(path).set('Origin', ORIGIN).set('Cookie', cookie).send(body);

  async function shopper(fullName = 'Hana Tesfaye'): Promise<string> {
    const registered = await ctx.http
      .post('/auth/register')
      .set('Origin', ORIGIN)
      .send({
        fullName,
        email: `shopper.${randomUUID()}@gibe.et`,
        password: 'super-secure-password',
      })
      .expect(201);
    return Object.values(extractCookies(registered.headers['set-cookie']))
      .map((item) => item.raw.split(';')[0])
      .join('; ');
  }

  async function staff(
    role: 'SUPER_ADMIN' | 'FINANCE' = 'SUPER_ADMIN',
  ): Promise<string> {
    const email = `${role.toLowerCase()}@gibe.et`;
    const password = 'admin-password-1234';
    await createStaffUser(ctx.db, ctx.env, { email, password, role });
    const login = await ctx.http
      .post('/admin/auth/login')
      .set('Origin', ORIGIN)
      .send({ email, password })
      .expect(200);
    return firstCookiePair(login.headers['set-cookie']);
  }

  const say = (cookie: string, body: string) =>
    post(cookie, '/support/chat/messages', { body });

  it('needs a signed-in customer, and staff who may answer', async () => {
    await ctx.http.get('/support/chat').expect(401);
    await ctx.http
      .post('/support/chat/messages')
      .set('Origin', ORIGIN)
      .send({ body: 'Hello' })
      .expect(401);
    expect(await ctx.db.select().from(supportChatThreads)).toHaveLength(0);

    const finance = await staff('FINANCE');
    await get(finance, INBOX).expect(403);
    await get(finance, `${INBOX}/unread`).expect(403);
  });

  it('starts a chat with the first message, under the account name', async () => {
    const cookie = await shopper('Hana Tesfaye');
    const admin = await staff();
    const opened = await get(cookie, '/support/chat').expect(200);
    expect(opened.body).toMatchObject({ blocked: false, messages: [] });
    expect((await get(admin, INBOX).expect(200)).body.items).toHaveLength(0);

    await say(cookie, 'Is the Latitude in stock?').expect(201);
    const inbox = await get(admin, INBOX).expect(200);
    expect(inbox.body.items).toHaveLength(1);
    expect(inbox.body.items[0]).toMatchObject({
      name: 'Hana Tesfaye',
      lastMessage: 'Is the Latitude in stock?',
      lastSender: 'customer',
      unread: 1,
    });
    expect((await get(admin, `${INBOX}?q=hana`)).body.items).toHaveLength(1);
    expect((await get(admin, `${INBOX}?q=%25`)).body.items).toHaveLength(0);
  });

  it('keeps one chat when two tabs write first at the same time', async () => {
    const cookie = await shopper();
    const sent = await Promise.all(
      ['one', 'two', 'three'].map((body) => say(cookie, body)),
    );
    expect(sent.map((res) => res.status)).toEqual([201, 201, 201]);
    expect(await ctx.db.select().from(supportChatThreads)).toHaveLength(1);
    expect(await ctx.db.select().from(supportChatMessages)).toHaveLength(3);
  });

  it('counts unread messages on both sides until they are seen', async () => {
    const cookie = await shopper();
    const admin = await staff();
    await say(cookie, 'First').expect(201);
    const second = await say(cookie, 'Second').expect(201);
    const unread = () => get(admin, `${INBOX}/unread`).then((res) => res.body);
    expect(await unread()).toEqual({ messages: 2, chats: 1 });

    const id = (await get(admin, INBOX)).body.items[0].id as string;
    const thread = await get(admin, `${INBOX}/${id}`).expect(200);
    // Looking is not enough: the screen says which message it showed.
    expect(await unread()).toEqual({ messages: 2, chats: 1 });
    await post(admin, `${INBOX}/${id}/read`, {
      messageId: thread.body.messages[0].id,
    }).expect(204);
    expect(await unread()).toEqual({ messages: 1, chats: 1 });
    await post(admin, `${INBOX}/${id}/read`, {
      messageId: second.body.messages[1].id,
    }).expect(204);
    // An older mark never makes seen messages unread again.
    await post(admin, `${INBOX}/${id}/read`, {
      messageId: thread.body.messages[0].id,
    }).expect(204);
    expect(await unread()).toEqual({ messages: 0, chats: 0 });

    await post(admin, `${INBOX}/${id}/messages`, {
      body: 'Yes, 4 left',
    }).expect(201);
    const mine = () =>
      get(cookie, '/support/chat/unread').then((res) => res.body.unread);
    expect(await mine()).toBe(1);
    const seen = await get(cookie, '/support/chat').expect(200);
    await post(cookie, '/support/chat/read', {
      messageId: seen.body.messages.at(-1).id,
    }).expect(204);
    expect(await mine()).toBe(0);
  });

  it('blocks a customer: no more messages, out of the inbox, and back again', async () => {
    const cookie = await shopper('Blocked Person');
    const other = await shopper('Other Person');
    const admin = await staff();
    await say(cookie, 'Spam').expect(201);
    await say(other, 'Real question').expect(201);
    const id = (await get(admin, `${INBOX}?q=blocked`)).body.items[0]
      .id as string;

    await post(admin, `${INBOX}/${id}/block`).expect(204);
    await post(admin, `${INBOX}/${id}/block`).expect(204);
    const refused = await say(cookie, 'More spam').expect(403);
    expect(refused.body.error.code).toBe(ErrorCode.SUPPORT_CHAT_BLOCKED);
    expect((await get(cookie, '/support/chat')).body.blocked).toBe(true);

    const inbox = await get(admin, INBOX).expect(200);
    expect(inbox.body.items.map((item: { name: string }) => item.name)).toEqual(
      ['Other Person'],
    );
    expect(inbox.body.blockedCount).toBe(1);
    expect((await get(admin, `${INBOX}/unread`)).body).toEqual({
      messages: 1,
      chats: 1,
    });
    const blocked = await get(admin, `${INBOX}?view=blocked`).expect(200);
    expect(blocked.body.items).toHaveLength(1);
    expect(blocked.body.items[0].name).toBe('Blocked Person');
    await post(admin, `${INBOX}/${id}/messages`, { body: 'Hi' }).expect(409);

    await post(admin, `${INBOX}/${id}/unblock`).expect(204);
    await say(cookie, 'Sorry').expect(201);
    expect((await get(admin, INBOX)).body.items).toHaveLength(2);

    const log = await ctx.db.select().from(auditLogs);
    expect(
      log
        .map((row) => row.action)
        .filter((action) => action.startsWith('support.')),
    ).toEqual(['support.block', 'support.unblock']);
  });

  it('never lets a message in after the block, even when sent together', async () => {
    const cookie = await shopper();
    const admin = await staff();
    await say(cookie, 'Hello').expect(201);
    const id = (await get(admin, INBOX)).body.items[0].id as string;
    const [, ...sent] = await Promise.all([
      post(admin, `${INBOX}/${id}/block`),
      ...Array.from({ length: 6 }, (_, index) => say(cookie, `m${index}`)),
    ]);
    const accepted = sent.filter((res) => res.status === 201).length;
    expect(sent.every((res) => [201, 403].includes(res.status))).toBe(true);
    const [thread] = await ctx.db.select().from(supportChatThreads);
    const rows = await ctx.db.select().from(supportChatMessages);
    expect(rows).toHaveLength(accepted + 1);
    expect(thread!.blockedAt).not.toBeNull();
    await say(cookie, 'Late').expect(403);
  });

  it('hides old guest chats, and gives one to the customer who signs in', async () => {
    const admin = await staff();
    const [guest] = await ctx.db
      .insert(supportChatThreads)
      .values({ displayName: 'Guest' })
      .returning();
    await ctx.db.insert(supportChatMessages).values({
      threadId: guest!.id,
      sender: 'customer',
      body: 'Old question',
    });
    expect((await get(admin, INBOX)).body.items).toHaveLength(0);
    await get(admin, `${INBOX}/${guest!.id}`).expect(404);

    const cookie = await shopper('Hana Tesfaye');
    const guestCookie = `gibe_support_chat=${encodeURIComponent(
      signValue(guest!.id, ctx.env.SESSION_SECRETS[0]),
    )}`;
    const opened = await get(
      `${cookie}; ${guestCookie}`,
      '/support/chat',
    ).expect(200);
    expect(opened.body.messages[0].body).toBe('Old question');
    expect((await get(admin, INBOX)).body.items[0].name).toBe('Hana Tesfaye');

    // Another customer on the same computer does not get it.
    const next = await shopper('Someone Else');
    const theirs = await get(`${next}; ${guestCookie}`, '/support/chat').expect(
      200,
    );
    expect(theirs.body.messages).toEqual([]);
    const [row] = await ctx.db
      .select()
      .from(supportChatThreads)
      .where(eq(supportChatThreads.id, guest!.id));
    expect(row!.customerId).not.toBeNull();
  });
});
