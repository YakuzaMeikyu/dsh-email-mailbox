import test from 'node:test';
import assert from 'node:assert/strict';
import hoodiecrow from 'hoodiecrow-imap';
import { SMTPServer } from 'smtp-server';
import { parsePluginConfig, parseSourceConfig } from '../lib/config.js';
import { createEmailKind, pollSourceOnce } from '../lib/source.js';
import { createMailTools } from '../lib/tools.js';
import { createFakeSource, rawMail } from './helpers.mjs';

const PASSWORD_ENV = 'TEST_MAIL_PASSWORD';
const PASSWORD = 'test-password';
const ADDRESS = 'bot@example.com';

async function startMailServers(t, initial = []) {
  const messages = initial.map((raw) => ({ raw, flags: [] }));
  const imap = hoodiecrow({
    plugins: ['ID', 'UIDPLUS', 'LITERAL+', 'NAMESPACE', 'MOVE'],
    users: { [ADDRESS]: { password: PASSWORD } },
    storage: { INBOX: { messages } }
  });
  await new Promise((resolve) => imap.listen(0, '127.0.0.1', resolve));
  const smtp = new SMTPServer({
    authOptional: true,
    disabledCommands: ['STARTTLS'],
    logger: false,
    onAuth(auth, _session, done) {
      done(null, { user: auth.username });
    },
    onData(stream, _session, done) {
      const chunks = [];
      stream.on('data', (chunk) => chunks.push(chunk));
      stream.on('error', done);
      stream.on('end', () => {
        imap.appendMessage('INBOX', [], false, Buffer.concat(chunks).toString('binary'));
        done();
      });
    }
  });
  await new Promise((resolve) => smtp.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    await new Promise((resolve) => smtp.close(() => resolve()));
    await new Promise((resolve) => imap.close(() => resolve()));
  });
  return {
    imap,
    imapPort: imap.server.address().port,
    smtpPort: smtp.server.address().port,
    messages: () => imap.storage.INBOX.messages
  };
}

function configFor(ports, overrides = {}) {
  return parsePluginConfig({
    accounts: [{
      id: 'demo',
      address: ADDRESS,
      imapHost: '127.0.0.1',
      imapPort: ports.imapPort,
      imapSecure: false,
      smtpHost: '127.0.0.1',
      smtpPort: ports.smtpPort,
      smtpSecure: false,
      passwordEnv: PASSWORD_ENV,
      timeoutMs: 5000
    }],
    maxBodyBytes: 65536,
    ...overrides
  });
}

function toolsFor(pluginConfig) {
  return createMailTools(pluginConfig, { env: { [PASSWORD_ENV]: PASSWORD } });
}

function findTool(tools, name) {
  return tools.find((tool) => tool.name === name);
}

function exec() {
  return { signal: new AbortController().signal };
}

test('real imapflow and nodemailer drive mail_send, mail_list, mail_read and mail_reply', async (t) => {
  const servers = await startMailServers(t);
  const tools = toolsFor(configFor(servers));
  const send = findTool(tools, 'mail_send');
  const list = findTool(tools, 'mail_list');
  const read = findTool(tools, 'mail_read');
  const reply = findTool(tools, 'mail_reply');

  const sent = await send.execute({ to: 'alice@example.com', subject: '[sa:mesh] Hello', body: 'First body' }, exec());
  assert.deepEqual(sent.accepted, ['alice@example.com']);
  assert.equal(servers.messages().length, 1);

  const listed = await list.execute({}, exec());
  assert.equal(listed.messages.length, 1);
  assert.equal(listed.messages[0].subject, '[sa:mesh] Hello');
  assert.equal(listed.messages[0].from, ADDRESS);
  const readResult = await read.execute({ uid: listed.messages[0].uid }, exec());
  assert.equal(readResult.text, 'First body');
  assert.equal(readResult.subject, '[sa:mesh] Hello');

  const inbound = rawMail({
    from: 'Alice <alice@example.com>',
    to: ADDRESS,
    subject: 'Question',
    messageId: '<inbound@example.com>',
    references: '<root@example.com>',
    body: 'Original question'
  });
  servers.imap.appendMessage('INBOX', [], false, inbound);
  const afterInbound = await list.execute({ limit: 5 }, exec());
  const inboundSummary = afterInbound.messages.find((message) => message.subject === 'Question');
  assert.ok(inboundSummary);
  const replied = await reply.execute({ uid: inboundSummary.uid, body: 'Answer body' }, exec());
  assert.deepEqual(replied.accepted, ['alice@example.com']);
  assert.equal(servers.messages().length, 3);
  const newest = servers.messages().at(-1);
  assert.match(newest.raw, /To: alice@example\.com/);
  assert.match(newest.raw, /Subject: Re: Question/);
  assert.match(newest.raw, /In-Reply-To: <inbound@example\.com>/);
  assert.match(newest.raw, /References: <root@example\.com> <inbound@example\.com>/);
  assert.deepEqual(servers.messages().map((message) => message.flags), [[], [], []]);
});

test('real IMAP polling ingests mail and the channel reply goes out through SMTP without marking seen', async (t) => {
  const inbound = rawMail({
    from: 'Alice <alice@example.com>',
    to: 'agent@example.com',
    subject: '[sa:mesh] [sa-to:agent-a] Ping',
    messageId: '<real-1@example.com>',
    references: '<root@example.com>',
    body: 'Ping body\n> quoted old text'
  });
  const servers = await startMailServers(t, [inbound]);
  const pluginConfig = configFor(servers);
  const sourceConfig = parseSourceConfig({
    account: 'demo',
    folders: [{ folder: 'INBOX' }],
    recipients: [{ address: 'agent@example.com' }],
    fromAllowlist: [{ address: 'alice@example.com' }],
    agentId: 'agent-a',
    threadMode: 'topic',
    maxFetchPerPoll: 10,
    backfillExisting: true
  });
  const source = createFakeSource(sourceConfig);
  const account = pluginConfig.accounts[0];
  const first = await pollSourceOnce({ source, config: sourceConfig, account, password: PASSWORD });
  assert.deepEqual(first, { ingested: 1, skipped: 0 });
  assert.equal(source.triggers.length, 1);
  const trigger = source.triggers[0];
  assert.equal(trigger.text, 'Ping body');
  assert.equal(trigger.threads[0].id, 'topic:demo:mesh');
  assert.equal(trigger.channel.address.to, 'alice@example.com');
  assert.equal(trigger.channel.address.inReplyTo, '<real-1@example.com>');
  assert.equal(trigger.channel.address.references, '<root@example.com> <real-1@example.com>');

  const kind = createEmailKind(pluginConfig, { env: { [PASSWORD_ENV]: PASSWORD } });
  const result = await kind.channel.send({}, {
    id: 'ticket-reply-1',
    kind: 'reply',
    text: 'Pong result',
    channel: trigger.channel
  });
  assert.equal(result, 'sent');
  assert.equal(servers.messages().length, 2);
  const replyRaw = servers.messages().at(-1).raw;
  assert.match(replyRaw, /To: alice@example\.com/);
  assert.match(replyRaw, /Subject: Re: \[sa:mesh\] \[sa-to:agent-a\] Ping/);
  assert.match(replyRaw, /In-Reply-To: <real-1@example\.com>/);
  assert.match(replyRaw, /References: <root@example\.com> <real-1@example\.com>/);
  assert.match(replyRaw, /X-Sa-Agent: agent-a/i);
  assert.match(replyRaw, /X-Sa-Topic: mesh/i);
  assert.match(replyRaw, /Pong result/);

  const second = await pollSourceOnce({ source, config: sourceConfig, account, password: PASSWORD });
  assert.deepEqual(second, { ingested: 0, skipped: 0 });
  assert.equal(source.triggers.length, 1);
  assert.deepEqual(servers.messages()[0].flags, []);
  assert.deepEqual(servers.messages()[1].flags, []);
});

test('real IMAP and SMTP respect the plugin configuration bounds and accounts', async (t) => {
  const servers = await startMailServers(t);
  const config = configFor(servers, { maxOutboundBytes: 1024 });
  const tools = toolsFor(config);
  const send = findTool(tools, 'mail_send');
  await assert.rejects(() => send.execute({ to: 'alice@example.com', subject: 'Too big', body: 'x'.repeat(2000) }, exec()), /exceeds the configured limit/);
  await assert.rejects(() => send.execute({ to: 'alice@example.com', subject: 'Bad', body: 'x', account: 'nope' }, exec()), /Unknown mailbox account/);
  assert.equal(servers.messages().length, 0);
  const missing = createMailTools(config, { env: { OTHER: 'x' } });
  await assert.rejects(() => findTool(missing, 'mail_send').execute({ to: 'alice@example.com', subject: 'No pass', body: 'x' }, exec()), /TEST_MAIL_PASSWORD/);
});

test('real IMAP envelope header fetch routes X-SA-To and X-SA-Topic without subject tags', async (t) => {
  const inbound = rawMail({
    from: 'Alice <alice@example.com>',
    to: 'someone-else@example.com',
    subject: 'Header routed',
    messageId: '<header-1@example.com>',
    topic: 'headertopic',
    extraHeaders: ['X-SA-To: agent-a'],
    body: 'Header routed body'
  });
  const servers = await startMailServers(t, [inbound]);
  const pluginConfig = configFor(servers);
  const sourceConfig = parseSourceConfig({
    account: 'demo',
    folders: [{ folder: 'INBOX' }],
    recipients: [],
    fromAllowlist: [{ address: 'alice@example.com' }],
    agentId: 'agent-a',
    threadMode: 'topic',
    maxFetchPerPoll: 10,
    backfillExisting: true
  });
  const source = createFakeSource(sourceConfig);
  const account = pluginConfig.accounts[0];
  const result = await pollSourceOnce({ source, config: sourceConfig, account, password: PASSWORD });
  assert.deepEqual(result, { ingested: 1, skipped: 0 });
  assert.equal(source.triggers.length, 1);
  assert.equal(source.triggers[0].threads[0].id, 'topic:demo:headertopic');
  assert.equal(source.triggers[0].meta.agentId, 'agent-a');
  assert.equal(source.triggers[0].meta.topic, 'headertopic');
  assert.equal(source.triggers[0].meta.from, 'alice@example.com');
});

test('real IMAP first poll skips existing history and later polls ingest new mail', async (t) => {
  const existing = rawMail({
    from: 'Alice <alice@example.com>',
    to: 'agent@example.com',
    subject: '[sa:mesh] Old',
    messageId: '<history-1@example.com>',
    body: 'Old history'
  });
  const servers = await startMailServers(t, [existing]);
  const pluginConfig = configFor(servers);
  const sourceConfig = parseSourceConfig({
    account: 'demo',
    folders: [{ folder: 'INBOX' }],
    recipients: [],
    fromAllowlist: [{ address: 'alice@example.com' }],
    agentId: 'agent-a',
    threadMode: 'topic',
    maxFetchPerPoll: 10
  });
  const source = createFakeSource(sourceConfig);
  const account = pluginConfig.accounts[0];
  const first = await pollSourceOnce({ source, config: sourceConfig, account, password: PASSWORD });
  assert.deepEqual(first, { ingested: 0, skipped: 0 });
  assert.equal(source.triggers.length, 0);
  assert.deepEqual(source.stateMap.get('email.cursor.INBOX'), { uidValidity: 1, lastUid: 1 });

  const fresh = rawMail({
    from: 'Alice <alice@example.com>',
    to: 'agent@example.com',
    subject: '[sa:mesh] [sa-to:agent-a] New',
    messageId: '<fresh-2@example.com>',
    body: 'Fresh mail'
  });
  servers.imap.appendMessage('INBOX', [], false, fresh);
  const second = await pollSourceOnce({ source, config: sourceConfig, account, password: PASSWORD });
  assert.deepEqual(second, { ingested: 1, skipped: 0 });
  assert.equal(source.triggers.length, 1);
  assert.equal(source.triggers[0].meta.messageId, '<fresh-2@example.com>');
  assert.equal(source.triggers[0].text, 'Fresh mail');
  assert.deepEqual(source.stateMap.get('email.cursor.INBOX'), { uidValidity: 1, lastUid: 2 });
});
