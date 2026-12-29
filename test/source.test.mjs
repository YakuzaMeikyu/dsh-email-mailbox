import test from 'node:test';
import assert from 'node:assert/strict';
import { createEmailKind, pollSourceOnce, sendEmailReply, watchEmailSource } from '../lib/source.js';
import { parsePluginConfig } from '../lib/config.js';
import { triggerIdForMessageId } from '../lib/message.js';
import { buildFakeMessage, createFakeImap, createFakeSource, rawMail, simpleAccount, simpleConfig } from './helpers.mjs';

const password = 'test-password';

function folderOf(entry) {
  return entry.folder ?? 'INBOX';
}

async function setup(messages, options = {}) {
  const mailboxes = { INBOX: { uidValidity: options.uidValidity ?? 7, messages: [] } };
  let uid = options.startUid ?? 1;
  for (const entry of messages) {
    const folder = folderOf(entry);
    mailboxes[folder] ??= { uidValidity: options.uidValidity ?? 7, messages: [] };
    const message = await buildFakeMessage(entry.uid ?? uid++, entry.raw ?? entry, { flags: entry.flags });
    mailboxes[folder].messages.push(message);
  }
  const state = { mailboxes };
  const client = createFakeImap(state);
  const account = simpleAccount();
  const config = simpleConfig(options.config);
  const source = createFakeSource(config, options.source);
  const deps = { env: { TEST_MAIL_PASSWORD: password }, createImap: () => client };
  return { state, client, account, config, source, deps };
}

function mail(overrides = {}) {
  return rawMail({
    from: 'Alice <alice@example.com>',
    to: 'agent@example.com',
    subject: '[sa:mesh] [sa-to:agent-a] Update',
    messageId: '<m1@example.com>',
    body: 'Hello from mail',
    ...overrides
  });
}

test('poll ingests allowlisted direct mail into a topic thread and advances cursor', async () => {
  const env = await setup([{ uid: 1, raw: mail() }]);
  const result = await pollSourceOnce({ source: env.source, config: env.config, account: env.account, password, deps: env.deps });
  assert.deepEqual(result, { ingested: 1, skipped: 0 });
  assert.equal(env.source.triggers.length, 1);
  const trigger = env.source.triggers[0];
  assert.equal(trigger.id, triggerIdForMessageId('<m1@example.com>'));
  assert.deepEqual(trigger.threads, [{ source: 'email', id: 'topic:demo:mesh' }]);
  assert.deepEqual(trigger.actor, { source: 'email', id: 'alice@example.com' });
  assert.equal(trigger.human, true);
  assert.equal(trigger.addressed, 'direct');
  assert.equal(trigger.text, 'Hello from mail');
  assert.equal(trigger.channel.source, 'email');
  assert.equal(trigger.channel.thread, 'email:topic:demo:mesh');
  assert.equal(trigger.channel.address.to, 'alice@example.com');
  assert.equal(trigger.channel.address.subject, 'Re: [sa:mesh] [sa-to:agent-a] Update');
  assert.equal(trigger.channel.address.inReplyTo, '<m1@example.com>');
  assert.equal(trigger.channel.address.references, '<m1@example.com>');
  assert.equal(trigger.meta.uid, 1);
  assert.equal(trigger.meta.uidValidity, 7);
  assert.equal(trigger.meta.topic, 'mesh');
  assert.equal(trigger.meta.agentId, 'agent-a');
  assert.deepEqual(env.source.stateMap.get('email.cursor.INBOX'), { uidValidity: 7, lastUid: 1 });
  assert.equal(env.client.locks[0].options.readOnly, true);
  assert.deepEqual(env.state.mailboxes.INBOX.messages[0].flags, []);

  const second = await pollSourceOnce({ source: env.source, config: env.config, account: env.account, password, deps: env.deps });
  assert.deepEqual(second, { ingested: 0, skipped: 0 });
  assert.equal(env.source.triggers.length, 1);
  assert.equal(env.client.connects, 2);
  assert.equal(env.client.logouts, 2);
});

test('poll filters self mail, unlisted senders, wrong recipients, bots and agent headers', async () => {
  const messages = [
    { uid: 1, raw: mail({ from: 'bot@example.com', messageId: '<self@example.com>' }) },
    { uid: 2, raw: mail({ from: 'mallory@example.com', messageId: '<mallory@example.com>' }) },
    { uid: 3, raw: mail({ to: 'someone-else@example.com', subject: '[sa:mesh]', messageId: '<other@example.com>' }) },
    { uid: 4, raw: mail({ from: 'peer@example.com', subject: 'Direct', messageId: '<peer@example.com>' }) },
    { uid: 5, raw: mail({ from: 'alice@example.com', agent: 'agent-a', messageId: '<loop@example.com>' }) },
    { uid: 6, raw: mail({ from: 'alice@example.com', subject: '[sa:mesh] [sa-to:agent-a] Good', messageId: '<good@example.com>' }) }
  ];
  const env = await setup(messages, { config: { botAllowlist: [{ address: 'peer@example.com' }], recipients: [{ address: 'agent@example.com' }] } });
  const result = await pollSourceOnce({ source: env.source, config: env.config, account: env.account, password, deps: env.deps });
  assert.equal(result.ingested, 1);
  assert.deepEqual(env.source.triggers.map((trigger) => trigger.meta.messageId), ['<good@example.com>']);
  assert.equal(env.source.stateMap.get('email.cursor.INBOX').lastUid, 6);
});

test('bot senders are marked non-human and can use the conversation thread fallback', async () => {
  const env = await setup([
    { uid: 1, raw: mail({ from: 'peer@example.com', to: 'agent@example.com', subject: 'No tags', messageId: '<p1@example.com>', references: '<root@example.com>' }) }
  ], { config: { fromAllowlist: [{ address: 'alice@example.com' }, { address: 'peer@example.com' }], botAllowlist: [{ address: 'peer@example.com' }], recipients: [{ address: 'agent@example.com' }], threadMode: 'conversation' } });
  const result = await pollSourceOnce({ source: env.source, config: env.config, account: env.account, password, deps: env.deps });
  assert.equal(result.ingested, 1);
  const trigger = env.source.triggers[0];
  assert.equal(trigger.human, false);
  assert.match(trigger.threads[0].id, /^conversation:demo:[0-9a-f]{16}$/);
  assert.equal(trigger.meta.messageId, '<p1@example.com>');
});

test('channel and conversation thread modes map deterministically', async () => {
  const env = await setup([
    { uid: 1, raw: mail({ subject: '[sa:one]', messageId: '<c1@example.com>', references: '<root@example.com>' }) },
    { uid: 2, raw: mail({ subject: '[sa:two]', messageId: '<c2@example.com>', references: '<root@example.com>' }) }
  ], { config: { threadMode: 'channel' } });
  await pollSourceOnce({ source: env.source, config: env.config, account: env.account, password, deps: env.deps });
  assert.deepEqual(env.source.triggers.map((trigger) => trigger.threads[0].id), ['channel:demo:INBOX', 'channel:demo:INBOX']);

  const second = await setup([
    { uid: 1, raw: mail({ subject: '[sa:one]', messageId: '<c1@example.com>', references: '<root@example.com>' }) },
    { uid: 2, raw: mail({ subject: '[sa:two]', messageId: '<c2@example.com>', references: '<root@example.com>' }) }
  ], { config: { threadMode: 'conversation' } });
  await pollSourceOnce({ source: second.source, config: second.config, account: second.account, password, deps: second.deps });
  assert.equal(second.source.triggers[0].threads[0].id, second.source.triggers[1].threads[0].id);
});

test('first poll skips existing history unless backfillExisting is enabled', async () => {
  const env = await setup([
    { uid: 1, raw: mail({ messageId: '<old1@example.com>' }) },
    { uid: 2, raw: mail({ messageId: '<old2@example.com>' }) }
  ], { config: { backfillExisting: false } });
  const first = await pollSourceOnce({ source: env.source, config: env.config, account: env.account, password, deps: env.deps });
  assert.deepEqual(first, { ingested: 0, skipped: 0 });
  assert.equal(env.source.triggers.length, 0);
  assert.deepEqual(env.source.stateMap.get('email.cursor.INBOX'), { uidValidity: 7, lastUid: 2 });
  env.state.mailboxes.INBOX.messages.push(await buildFakeMessage(3, mail({ messageId: '<new3@example.com>', body: 'Fresh mail' })));
  const second = await pollSourceOnce({ source: env.source, config: env.config, account: env.account, password, deps: env.deps });
  assert.deepEqual(second, { ingested: 1, skipped: 0 });
  assert.equal(env.source.triggers[0].meta.messageId, '<new3@example.com>');
  assert.equal(env.source.triggers[0].text, 'Fresh mail');

  const backfill = await setup([{ uid: 1, raw: mail({ messageId: '<back1@example.com>' }) }], { config: { backfillExisting: true } });
  const result = await pollSourceOnce({ source: backfill.source, config: backfill.config, account: backfill.account, password, deps: backfill.deps });
  assert.equal(result.ingested, 1);
});

test('automated replies, mailing lists and bounces are skipped while the cursor advances', async () => {
  const env = await setup([
    { uid: 1, raw: mail({ messageId: '<auto1@example.com>', extraHeaders: ['Auto-Submitted: auto-replied'] }) },
    { uid: 2, raw: mail({ messageId: '<auto2@example.com>', extraHeaders: ['Precedence: list'] }) },
    { uid: 3, raw: mail({ messageId: '<normal3@example.com>', body: 'Real mail' }) }
  ]);
  const result = await pollSourceOnce({ source: env.source, config: env.config, account: env.account, password, deps: env.deps });
  assert.deepEqual(result, { ingested: 1, skipped: 2 });
  assert.equal(env.source.triggers.length, 1);
  assert.equal(env.source.triggers[0].meta.messageId, '<normal3@example.com>');
  assert.equal(env.source.stateMap.get('email.cursor.INBOX').lastUid, 3);
});

test('duplicate message ids survive uidvalidity changes and seen entries are bounded', async () => {
  const env = await setup([{ uid: 1, raw: mail() }]);
  await pollSourceOnce({ source: env.source, config: env.config, account: env.account, password, deps: env.deps });
  assert.equal(env.source.triggers.length, 1);
  assert.equal(env.source.stateMap.get('email.seen').length, 1);
  env.state.mailboxes.INBOX.uidValidity = 8;
  await pollSourceOnce({ source: env.source, config: env.config, account: env.account, password, deps: env.deps });
  assert.equal(env.source.triggers.length, 1);
  assert.deepEqual(env.source.stateMap.get('email.cursor.INBOX'), { uidValidity: 8, lastUid: 1 });
});

test('receive failure leaves the cursor before the failed message and retries it once', async () => {
  const env = await setup([
    { uid: 1, raw: mail({ messageId: '<r1@example.com>' }) },
    { uid: 2, raw: mail({ messageId: '<r2@example.com>' }) }
  ]);
  Object.defineProperty(env.source, 'receive', {
    configurable: true,
    writable: true,
    value: async (trigger) => {
      if (trigger.meta.messageId === '<r2@example.com>') throw new Error('storage unavailable');
      env.source.triggers.push(trigger);
      return 'stored';
    }
  });
  await assert.rejects(() => pollSourceOnce({ source: env.source, config: env.config, account: env.account, password, deps: env.deps }), /storage unavailable/);
  assert.equal(env.source.triggers.length, 1);
  assert.deepEqual(env.source.stateMap.get('email.cursor.INBOX'), { uidValidity: 7, lastUid: 1 });
  env.source.receive = async (trigger) => {
    env.source.triggers.push(trigger);
    return 'stored';
  };
  await pollSourceOnce({ source: env.source, config: env.config, account: env.account, password, deps: env.deps });
  assert.deepEqual(env.source.triggers.map((trigger) => trigger.meta.messageId), ['<r1@example.com>', '<r2@example.com>']);
  assert.deepEqual(env.source.stateMap.get('email.cursor.INBOX'), { uidValidity: 7, lastUid: 2 });
});

test('maxFetchPerPoll processes a bounded batch without losing later messages', async () => {
  const env = await setup([
    { uid: 1, raw: mail({ messageId: '<b1@example.com>' }) },
    { uid: 2, raw: mail({ messageId: '<b2@example.com>' }) },
    { uid: 3, raw: mail({ messageId: '<b3@example.com>' }) }
  ], { config: { maxFetchPerPoll: 2 } });
  const first = await pollSourceOnce({ source: env.source, config: env.config, account: env.account, password, deps: env.deps });
  assert.equal(first.ingested, 2);
  assert.equal(env.source.stateMap.get('email.cursor.INBOX').lastUid, 2);
  const second = await pollSourceOnce({ source: env.source, config: env.config, account: env.account, password, deps: env.deps });
  assert.equal(second.ingested, 1);
  assert.equal(env.source.stateMap.get('email.cursor.INBOX').lastUid, 3);
});

test('oversized messages are skipped while the cursor advances', async () => {
  const env = await setup([
    { uid: 1, raw: mail({ messageId: '<big@example.com>', body: 'x'.repeat(2000) }) },
    { uid: 2, raw: mail({ messageId: '<small@example.com>', body: 'ok' }) }
  ], { config: { maxInboundMessageBytes: 1000 } });
  const result = await pollSourceOnce({ source: env.source, config: env.config, account: env.account, password, deps: env.deps });
  assert.deepEqual(result, { ingested: 1, skipped: 1 });
  assert.equal(env.source.triggers[0].meta.messageId, '<small@example.com>');
});

test('watcher reports ready, pauses without allowlist and reports errors after repeated failures', async () => {
  const source = createFakeSource(simpleConfig());
  const controller = new AbortController();
  let pauses = 0;
  await watchEmailSource({
    source,
    pluginConfig: { accounts: [simpleAccount()], defaultAccount: 'demo', maxBodyBytes: 1024, maxOutboundBytes: 1024 },
    deps: {
      env: { TEST_MAIL_PASSWORD: password },
      pause: async () => {
        pauses += 1;
        controller.abort();
      },
      createImap: () => createFakeImap({ mailboxes: { INBOX: { uidValidity: 1, messages: [] } } })
    },
    signal: controller.signal
  });
  assert.equal(pauses, 1);
  assert.equal(source.health[0].state, 'ready');
  assert.match(source.health[0].detail, /Watching INBOX/);

  const blocked = new AbortController();
  const noAllow = createFakeSource(simpleConfig({ fromAllowlist: [] }));
  await watchEmailSource({
    source: noAllow,
    pluginConfig: { accounts: [simpleAccount()], defaultAccount: 'demo', maxBodyBytes: 1024, maxOutboundBytes: 1024 },
    deps: {
      env: {},
      pause: async () => {
        blocked.abort();
      },
      createImap: () => createFakeImap({ mailboxes: { INBOX: { uidValidity: 1, messages: [] } } })
    },
    signal: blocked.signal
  });
  assert.equal(noAllow.health.at(-1).state, 'paused');
  assert.match(noAllow.health.at(-1).detail, /From allowlist/);

  const failing = new AbortController();
  const failingSource = createFakeSource(simpleConfig());
  let calls = 0;
  await watchEmailSource({
    source: failingSource,
    pluginConfig: { accounts: [simpleAccount()], defaultAccount: 'demo', maxBodyBytes: 1024, maxOutboundBytes: 1024 },
    deps: {
      env: { TEST_MAIL_PASSWORD: password },
      pause: async () => {
        calls += 1;
        if (calls >= 2) failing.abort();
      },
      createImap: () => ({
        async connect() {
          throw new Error('imap down');
        },
        async logout() {}
      })
    },
    signal: failing.signal
  });
  assert.equal(failingSource.health.at(-1).state, 'error');
  assert.match(failingSource.health.at(-1).detail, /imap down/);
});

test('channel reply sends deterministic message ids with threading headers', async () => {
  const pluginConfig = parsePluginConfig({
    accounts: [{ id: 'demo', address: 'bot@example.com', imapHost: 'imap.example.com', smtpHost: 'smtp.example.com', passwordEnv: 'TEST_MAIL_PASSWORD' }]
  });
  const calls = [];
  const deps = {
    env: { TEST_MAIL_PASSWORD: password },
    createTransport: () => ({
      async sendMail(message) {
        calls.push(message);
        return { messageId: message.messageId, accepted: ['alice@example.com'], rejected: [], response: '250 queued' };
      },
      close() {}
    })
  };
  const message = {
    id: 'reply-1',
    kind: 'reply',
    text: 'Here is the result',
    channel: {
      source: 'email',
      thread: 'email:topic:demo:mesh',
      address: {
        account: 'demo',
        to: 'alice@example.com',
        subject: 'Re: [sa:mesh] Update',
        inReplyTo: '<m1@example.com>',
        references: '<root@example.com> <m1@example.com>',
        topic: 'mesh',
        agentId: 'agent-a'
      }
    }
  };
  assert.equal(await sendEmailReply(pluginConfig, message, deps), 'sent');
  assert.equal(await sendEmailReply(pluginConfig, message, deps), 'sent');
  assert.equal(calls.length, 2);
  assert.equal(calls[0].messageId, calls[1].messageId);
  assert.match(calls[0].messageId, /^<sa\.[0-9a-f]{32}@example\.com>$/);
  assert.equal(calls[0].to, 'alice@example.com');
  assert.equal(calls[0].subject, 'Re: [sa:mesh] Update');
  assert.equal(calls[0].inReplyTo, '<m1@example.com>');
  assert.equal(calls[0].references, '<root@example.com> <m1@example.com>');
  assert.deepEqual(calls[0].headers, { 'X-SA-Agent': 'agent-a', 'X-SA-Topic': 'mesh' });

  const kind = createEmailKind(pluginConfig, deps);
  assert.equal(await kind.channel.send({}, message), 'sent');
  const gone = await sendEmailReply(parsePluginConfig({ accounts: [{ id: 'other', address: 'x@example.com', imapHost: 'i.example.com', smtpHost: 's.example.com', passwordEnv: 'X' }] }), message, deps);
  assert.equal(gone, 'gone');
});

test('channel reply returns gone for permanent failures and throws for transient ones', async () => {
  const pluginConfig = parsePluginConfig({
    accounts: [{ id: 'demo', address: 'bot@example.com', imapHost: 'imap.example.com', smtpHost: 'smtp.example.com', passwordEnv: 'TEST_MAIL_PASSWORD' }]
  });
  const message = {
    id: 'reply-2',
    kind: 'reply',
    text: 'Hello',
    channel: { source: 'email', thread: 'email:topic:demo:mesh', address: { account: 'demo', to: 'alice@example.com', subject: 'Re: Hi' } }
  };
  const permanent = {
    env: { TEST_MAIL_PASSWORD: password },
    createTransport: () => ({
      async sendMail() {
        const error = new Error('550 mailbox unavailable');
        error.responseCode = 550;
        throw error;
      },
      close() {}
    })
  };
  const permanentKind = createEmailKind(pluginConfig, permanent);
  assert.equal(await permanentKind.channel.send({}, message), 'gone');
  for (const code of [501, 503, 554]) {
    const other = {
      env: { TEST_MAIL_PASSWORD: password },
      createTransport: () => ({
        async sendMail() {
          const error = new Error(`${code} rejected`);
          error.responseCode = code;
          throw error;
        },
        close() {}
      })
    };
    assert.equal(await createEmailKind(pluginConfig, other).channel.send({}, message), 'gone');
  }
  for (const code of [530, 534, 535, 538]) {
    const auth = {
      env: { TEST_MAIL_PASSWORD: password },
      createTransport: () => ({
        async sendMail() {
          const error = new Error(`${code} auth problem`);
          error.responseCode = code;
          throw error;
        },
        close() {}
      })
    };
    await assert.rejects(() => createEmailKind(pluginConfig, auth).channel.send({}, message), new RegExp(String(code)));
  }
  const transient = {
    env: { TEST_MAIL_PASSWORD: password },
    createTransport: () => ({
      async sendMail() {
        const error = new Error('connection reset');
        error.code = 'ECONNRESET';
        throw error;
      },
      close() {}
    })
  };
  await assert.rejects(() => sendEmailReply(pluginConfig, message, transient), /connection reset/);
  const noRecipient = { ...message, channel: { ...message.channel, address: { ...message.channel.address, to: '' } } };
  assert.equal(await sendEmailReply(pluginConfig, noRecipient, permanent), 'gone');
});

test('email kind exposes superagent source contract elements', () => {
  const pluginConfig = parsePluginConfig({
    accounts: [{ id: 'demo', address: 'bot@example.com', imapHost: 'imap.example.com', smtpHost: 'smtp.example.com', passwordEnv: 'X' }]
  });
  const kind = createEmailKind(pluginConfig);
  assert.equal(kind.kind, 'email');
  assert.deepEqual(kind.health, ['email-mailbox']);
  assert.deepEqual(kind.scope(), { listened: true, observed: false });
  assert.deepEqual(kind.channel.link({}, {}), { url: '', label: { zh: '邮箱', en: 'Email' } });
  assert.equal(kind.channel.allowed({ account: 'demo', to: 'alice@example.com' }), true);
  assert.equal(kind.channel.allowed({ account: 'missing', to: 'alice@example.com' }), false);
  assert.equal(kind.channel.allowed({ account: 'demo', to: 'bad' }), false);
  assert.deepEqual(kind.find('anything'), { threads: [], terms: [] });
  assert.equal(kind.repliesTo({ meta: { inReplyTo: '<parent@example.com>' } }), triggerIdForMessageId('<parent@example.com>'));
  assert.equal(kind.repliesTo({ meta: {} }), undefined);
  const parsed = kind.schema.parse({ account: 'demo' });
  assert.equal(parsed.pollSeconds, 30);
  assert.deepEqual(parsed.folders, [{ folder: 'INBOX' }]);
  assert.equal(parsed.backfillExisting, false);
  assert.equal(kind.schema.safeParse({ pollSeconds: 1 }).success, false);
  const policy = kind.policy.schema.parse({ allowed: [{ id: 'alice@example.com' }] });
  assert.deepEqual(policy.allowed, [{ id: 'alice@example.com' }]);
  assert.deepEqual(policy.bots, []);
  assert.equal(kind.fields.find((field) => field.key === 'account').type, 'select');
  const context = kind.threadContext;
  assert.equal(context.messageId({ meta: { messageId: '<m@x>' } }), '<m@x>');
});

test('an abort signal closes the IMAP client and stops before the next message', async () => {
  const env = await setup([
    { uid: 1, raw: mail({ messageId: '<a1@example.com>' }) },
    { uid: 2, raw: mail({ messageId: '<a2@example.com>' }) }
  ]);
  const controller = new AbortController();
  env.source.receive = async (trigger) => {
    env.source.triggers.push(trigger);
    controller.abort();
    return 'stored';
  };
  await assert.rejects(
    () => pollSourceOnce({ source: env.source, config: env.config, account: env.account, password, deps: env.deps, signal: controller.signal }),
    (error) => error?.name === 'AbortError'
  );
  assert.equal(env.source.triggers.length, 1);
  assert.equal(env.source.stateMap.get('email.cursor.INBOX').lastUid, 1);
  assert.equal(env.client.closes, 1);
  await assert.rejects(
    () => pollSourceOnce({ source: env.source, config: env.config, account: env.account, password, deps: env.deps, signal: controller.signal }),
    (error) => error?.name === 'AbortError'
  );
});
