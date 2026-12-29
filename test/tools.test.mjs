import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { apply, inject, name } from '../index.js';
import { parsePluginConfig } from '../lib/config.js';
import { createMailTools } from '../lib/tools.js';
import { buildFakeMessage, createFakeImap, rawMail } from './helpers.mjs';

const PASSWORD_ENV = 'TEST_MAIL_PASSWORD';
const PASSWORD = 'test-password';

function pluginConfig(overrides = {}) {
  return parsePluginConfig({
    accounts: [{
      id: 'demo',
      address: 'bot@example.com',
      imapHost: 'imap.example.com',
      smtpHost: 'smtp.example.com',
      passwordEnv: PASSWORD_ENV
    }],
    ...overrides
  });
}

function transportSpy() {
  const calls = [];
  const transport = {
    calls,
    async sendMail(message) {
      calls.push(message);
      return { messageId: message.messageId, accepted: [String(message.to)], rejected: [], response: '250 queued' };
    },
    close() {
      this.closed = (this.closed ?? 0) + 1;
    }
  };
  return transport;
}

async function fakeMailbox(entries) {
  const mailboxes = { INBOX: { uidValidity: 3, messages: [] } };
  for (const entry of entries) {
    const folder = entry.folder ?? 'INBOX';
    mailboxes[folder] ??= { uidValidity: 3, messages: [] };
    mailboxes[folder].messages.push(await buildFakeMessage(entry.uid, entry.raw, { flags: entry.flags }));
  }
  return createFakeImap({ mailboxes });
}

function exec() {
  const controller = new AbortController();
  return { signal: controller.signal };
}

test('apply registers the four mail tools and parses plugin config', async () => {
  assert.equal(name, 'dsh-email-mailbox');
  assert.deepEqual(inject, ['tools']);
  const tools = [];
  let injected;
  const ctx = {
    tools: { register: (tool) => tools.push(tool) },
    inject: (deps, callback) => {
      injected = deps;
    }
  };
  apply(ctx, { accounts: [{ id: 'demo', address: 'bot@qq.com', passwordEnv: PASSWORD_ENV }] });
  assert.deepEqual(injected, ['orchestrator']);
  assert.deepEqual(tools.map((tool) => tool.name), ['mail_send', 'mail_reply', 'mail_list', 'mail_read']);
  for (const tool of tools) {
    assert.equal(typeof tool.description, 'string');
    assert.equal(typeof tool.execute, 'function');
    assert.equal(typeof tool.output.render, 'function');
    assert.equal(tool.parameters.type, 'object');
    for (const schema of Object.values(tool.parameters.properties)) assert.equal(Object.hasOwn(schema, 'required'), false);
    for (const [key, schema] of Object.entries(tool.parameters.properties)) {
      if (tool.parameters.required?.includes(key)) assert.equal(Object.hasOwn(schema, 'required'), false);
    }
  }
  assert.throws(() => apply(ctx, { accounts: [{ id: 'bad', address: 'nope' }] }), /email address/);
});

test('apply registers the email SourceKind and starts the watcher when orchestrator exists', async () => {
  const tools = [];
  const registered = [];
  const effects = [];
  let disposed = false;
  const source = {
    ready: Promise.resolve(),
    configured: () => false,
    config: () => undefined,
    state: { get: () => undefined, set: () => {}, keys: () => [] },
    receive: async () => 'stored',
    report: () => {},
    threadContext: null
  };
  const ctx = {
    tools: { register: (tool) => tools.push(tool) },
    inject: (deps, callback) => {
      assert.deepEqual(deps, ['orchestrator']);
      const child = {
        orchestrator: {
          sources: {
            register: (kind) => {
              registered.push(kind);
              return () => {
                disposed = true;
              };
            }
          },
          context: (kind) => {
            assert.equal(kind.kind, 'email');
            return source;
          }
        },
        effect: (fn) => {
          const run = fn();
          effects.push(run);
        }
      };
      callback(child);
    }
  };
  apply(ctx, { accounts: [{ id: 'demo', address: 'bot@qq.com', passwordEnv: PASSWORD_ENV }] });
  assert.equal(registered.length, 1);
  assert.equal(registered[0].kind, 'email');
  assert.equal(effects.length, 2);
  assert.equal(typeof effects[0], 'function');
  assert.equal(typeof effects[1], 'function');
  effects[0]();
  assert.equal(disposed, true);
  await effects[1]();
});

test('mail_send validates and sends through an injected transport', async () => {
  const transport = transportSpy();
  const tools = createMailTools(pluginConfig(), { env: { [PASSWORD_ENV]: PASSWORD }, createTransport: () => transport });
  const send = tools.find((tool) => tool.name === 'mail_send');
  const result = await send.execute({ to: 'Alice@Example.com', subject: 'Hello', body: 'Mail body' }, exec());
  assert.equal(result.account, 'demo');
  assert.match(result.messageId, /^<sa\.[0-9a-f]{32}@example\.com>$/);
  assert.deepEqual(result.accepted, ['alice@example.com']);
  assert.equal(transport.calls.length, 1);
  assert.equal(transport.calls[0].to, 'alice@example.com');
  assert.equal(transport.calls[0].subject, 'Hello');
  assert.equal(transport.calls[0].text, 'Mail body');
  assert.equal(transport.closed, 1);
  assert.match(send.output.render({}, result)[0].text, /accepted by alice@example\.com/);
  await assert.rejects(() => send.execute({ to: 'bad', subject: 'x', body: 'y' }, exec()), /Invalid recipient/);
  await assert.rejects(() => send.execute({ to: 'alice@example.com', subject: 'bad\nsubject', body: 'y' }, exec()), /line breaks/);
  await assert.rejects(() => send.execute({ to: 'alice@example.com', subject: 'x', body: 'y', account: 'missing' }, exec()), /Unknown mailbox account/);
});

test('mail_send and mail_reply enforce the optional allowedRecipients list', async () => {
  const transport = transportSpy();
  const client = await fakeMailbox([{ uid: 1, raw: rawMail({ from: 'bob@example.com', to: 'bot@example.com', subject: 'From Bob', messageId: '<bob@example.com>', body: 'hello' }) }]);
  const config = pluginConfig({ allowedRecipients: ['alice@example.com'] });
  const tools = createMailTools(config, { env: { [PASSWORD_ENV]: PASSWORD }, createTransport: () => transport, createImap: () => client });
  const send = tools.find((tool) => tool.name === 'mail_send');
  const reply = tools.find((tool) => tool.name === 'mail_reply');
  await send.execute({ to: 'alice@example.com', subject: 'Allowed', body: 'body' }, exec());
  await assert.rejects(() => send.execute({ to: 'bob@example.com', subject: 'Blocked', body: 'body' }, exec()), /not allowed by allowedRecipients/);
  await assert.rejects(() => send.execute({ to: 'alice@example.com, bob@example.com', subject: 'Blocked', body: 'body' }, exec()), /not allowed by allowedRecipients/);
  await assert.rejects(() => reply.execute({ uid: 1, body: 'Blocked reply' }, exec()), /not allowed by allowedRecipients/);
  assert.equal(transport.calls.length, 1);
});

test('mail_list and mail_read operate read-only and return bounded plain text', async () => {
  const rawOne = rawMail({ from: 'Alice <alice@example.com>', to: 'bot@example.com', subject: 'One', messageId: '<one@example.com>', body: 'First body' });
  const rawTwo = rawMail({ from: 'Bob <bob@example.com>', to: 'bot@example.com', subject: 'Two', messageId: '<two@example.com>', body: 'Second body', cc: 'carol@example.com' });
  const client = await fakeMailbox([
    { uid: 1, raw: rawOne, flags: ['\\Seen'] },
    { uid: 2, raw: rawTwo, flags: [] }
  ]);
  const tools = createMailTools(pluginConfig({ maxBodyBytes: 2048 }), { env: { [PASSWORD_ENV]: PASSWORD }, createImap: () => client });
  const list = tools.find((tool) => tool.name === 'mail_list');
  const read = tools.find((tool) => tool.name === 'mail_read');
  const listed = await list.execute({ limit: 1 }, exec());
  assert.equal(listed.messages.length, 1);
  assert.equal(listed.messages[0].uid, 2);
  assert.equal(listed.messages[0].subject, 'Two');
  assert.equal(listed.messages[0].from, 'bob@example.com');
  assert.deepEqual(listed.messages[0].to, ['bot@example.com']);
  assert.deepEqual(listed.messages[0].cc, ['carol@example.com']);
  assert.match(list.output.render({}, listed)[0].text, /2 message\(s\)|1 message\(s\)/);
  const readResult = await read.execute({ uid: 2 }, exec());
  assert.equal(readResult.text, 'Second body');
  assert.equal(readResult.textTruncated, false);
  assert.equal(readResult.fromName, 'Bob');
  assert.equal(readResult.attachmentCount, 0);
  assert.match(read.output.render({}, readResult)[0].text, /untrusted external content/);
  await assert.rejects(() => read.execute({ uid: 99 }, exec()), /No message with uid 99/);
  await assert.rejects(() => list.execute({ limit: 0 }, exec()), /between 1 and 50/);
  assert.equal(client.connects, 3);
  assert.equal(client.logouts, 3);
  assert.ok(client.locks.every((lock) => lock.options.readOnly === true));
});

test('mail_read truncates bodies and prefers plain text over html', async () => {
  const rawHtml = [
    'From: alice@example.com',
    'To: bot@example.com',
    'Subject: Rich',
    'Message-ID: <rich@example.com>',
    'Content-Type: text/html; charset=utf-8',
    '',
    '<p>Hello <b>Rich</b></p><p>' + 'x'.repeat(2000) + '</p>'
  ].join('\r\n');
  const client = await fakeMailbox([{ uid: 1, raw: rawHtml }]);
  const tools = createMailTools(pluginConfig({ maxBodyBytes: 1024 }), { env: { [PASSWORD_ENV]: PASSWORD }, createImap: () => client });
  const read = tools.find((tool) => tool.name === 'mail_read');
  const result = await read.execute({ uid: 1 }, exec());
  assert.equal(result.textTruncated, true);
  assert.ok(Buffer.byteLength(result.text, 'utf8') <= 1024);
  assert.match(result.text, /^Hello Rich/);
  assert.doesNotMatch(result.text, /<b>Rich<\/b>/);
});

test('mail_reply reads the original and sends threading headers to its sender', async () => {
  const raw = rawMail({
    from: 'Alice <alice@example.com>',
    to: 'bot@example.com',
    subject: 'Question',
    messageId: '<orig@example.com>',
    references: '<root@example.com>',
    body: 'Original body'
  });
  const client = await fakeMailbox([{ uid: 5, raw }]);
  const transport = transportSpy();
  const tools = createMailTools(pluginConfig(), {
    env: { [PASSWORD_ENV]: PASSWORD },
    createImap: () => client,
    createTransport: () => transport
  });
  const reply = tools.find((tool) => tool.name === 'mail_reply');
  const result = await reply.execute({ uid: 5, body: 'Answer' }, exec());
  assert.equal(result.accepted.length, 1);
  assert.equal(transport.calls.length, 1);
  assert.equal(transport.calls[0].to, 'alice@example.com');
  assert.equal(transport.calls[0].subject, 'Re: Question');
  assert.equal(transport.calls[0].inReplyTo, '<orig@example.com>');
  assert.equal(transport.calls[0].references, '<root@example.com> <orig@example.com>');
  assert.equal(transport.calls[0].text, 'Answer');
  await assert.rejects(() => reply.execute({ uid: 99, body: 'x' }, exec()), /No message with uid 99/);
});

test('package manifest and cordis patch describe an installable DSH bundle', async () => {
  const manifest = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
  assert.equal(manifest.name, '@yakuzaryo/dsh-email-mailbox');
  assert.equal(manifest.dsh.bundle.patch, './cordis.patch.yml');
  assert.ok(manifest.files.includes('cordis.patch.yml'));
  assert.ok(manifest.files.includes('lib'));
  assert.match(manifest.engines.dsh, />=0\.3\.0-rc\.4/);
  const patch = await readFile(new URL('../cordis.patch.yml', import.meta.url), 'utf8');
  assert.match(patch, /id: dsh-email-mailbox/);
  assert.match(patch, /name: '@yakuzaryo\/dsh-email-mailbox'/);
});
