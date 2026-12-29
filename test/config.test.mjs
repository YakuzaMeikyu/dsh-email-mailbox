import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  createSchema,
  defaultPasswordFile,
  parseEmailPolicy,
  parsePluginConfig,
  parseSourceConfig,
  resolvePassword,
  selectAccount,
  sourceFields
} from '../lib/config.js';

test('plugin config infers common provider hosts and defaults', () => {
  const config = parsePluginConfig({
    accounts: [
      { id: 'qq', address: 'agent@qq.com' },
      { id: 'custom', address: 'agent@example.org', imapHost: 'imap.example.org', smtpHost: 'smtp.example.org', imapPort: 143, smtpPort: 587, passwordEnv: 'MAIL_PASS' }
    ]
  });
  assert.equal(config.defaultAccount, 'qq');
  const qq = selectAccount(config, 'qq');
  assert.equal(qq.imapHost, 'imap.qq.com');
  assert.equal(qq.smtpHost, 'smtp.qq.com');
  assert.equal(qq.imapPort, 993);
  assert.equal(qq.smtpPort, 465);
  assert.equal(qq.imapSecure, true);
  assert.equal(qq.smtpSecure, true);
  const custom = selectAccount(config, 'custom');
  assert.equal(custom.imapSecure, false);
  assert.equal(custom.smtpSecure, false);
  assert.equal(config.maxBodyBytes, 262144);
  assert.equal(config.maxOutboundBytes, 1048576);
  assert.deepEqual(config.allowedRecipients, []);
  const limited = parsePluginConfig({ accounts: [{ id: 'qq', address: 'agent@qq.com' }], allowedRecipients: ['Alice@Example.com', { address: 'bob@example.com' }, { address: 'alice@example.com' }] });
  assert.deepEqual(limited.allowedRecipients, [{ address: 'alice@example.com' }, { address: 'bob@example.com' }]);
  assert.throws(() => parsePluginConfig({ accounts: [], allowedRecipients: ['not-an-email'] }), /email address/);
});

test('plugin config rejects invalid account data', () => {
  assert.throws(() => parsePluginConfig({ accounts: [{ id: 'a', address: 'not-an-email' }] }), /email address/);
  assert.throws(() => parsePluginConfig({ accounts: [{ id: 'a', address: 'a@example.org' }] }), /imapHost/);
  assert.throws(() => parsePluginConfig({ accounts: [{ id: 'a', address: 'a@example.org', imapHost: 'imap.example.org', smtpHost: 'smtp.example.org' }, { id: 'a', address: 'b@example.org', imapHost: 'imap.example.org', smtpHost: 'smtp.example.org' }] }), /duplicated/);
  assert.throws(() => parsePluginConfig({ accounts: [], defaultAccount: 'missing' }), /unknown account/);
  assert.throws(() => parsePluginConfig({ accounts: 'x' }), /must be a list/);
  assert.throws(() => parsePluginConfig({ maxBodyBytes: 10 }), /between 1024/);
});

test('password resolution prefers env and reads a file otherwise', () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'mailbox-config-'));
  try {
    const account = { id: 'demo', passwordEnv: 'DEMO_PASSWORD', passwordFile: '' };
    assert.equal(resolvePassword(account, { env: { DEMO_PASSWORD: ' secret ' } }), 'secret');
    assert.throws(() => resolvePassword(account, { env: {} }), /DEMO_PASSWORD/);
    const file = path.join(dir, 'demo.pass');
    writeFileSync(file, 'file-secret\n', { mode: 0o600 });
    assert.equal(resolvePassword({ id: 'demo', passwordEnv: '', passwordFile: file }, { env: {} }), 'file-secret');
    assert.throws(() => resolvePassword({ id: 'demo', passwordEnv: '', passwordFile: path.join(dir, 'missing') }, { env: {} }), /Cannot read/);
    assert.equal(defaultPasswordFile('demo', { DSH_HOME: dir }), path.join(dir, 'email-mailbox', 'demo.password'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('source config normalizes rows and defaults', () => {
  const config = parseSourceConfig({
    account: 'qq',
    folders: [{ folder: 'INBOX' }, { folder: 'Mesh' }, { folder: 'INBOX' }],
    recipients: [{ address: 'Agent@Example.com' }],
    fromAllowlist: ['Alice@Example.com'],
    botAllowlist: [{ address: 'peer@example.com' }, { address: 'PEER@example.com' }],
    agentId: 'agent-a',
    pollSeconds: 15
  });
  assert.deepEqual(config.folders, [{ folder: 'INBOX' }, { folder: 'Mesh' }]);
  assert.deepEqual(config.recipients, [{ address: 'agent@example.com' }]);
  assert.deepEqual(config.fromAllowlist, [{ address: 'alice@example.com' }]);
  assert.deepEqual(config.botAllowlist, [{ address: 'peer@example.com' }]);
  assert.equal(config.threadMode, 'topic');
  assert.equal(config.tagPrefix, 'sa');
  assert.equal(config.maxFetchPerPoll, 20);
  assert.equal(config.maxInboundMessageBytes, 5242880);
  assert.equal(config.backfillExisting, false);
  assert.equal(parseSourceConfig({ backfillExisting: true }).backfillExisting, true);
  assert.throws(() => parseSourceConfig({ backfillExisting: 'yes' }), /true or false/);
  assert.throws(() => parseSourceConfig({ threadMode: 'invalid' }), /threadMode/);
  assert.throws(() => parseSourceConfig({ polls: 1 }), /./);
  assert.throws(() => parseSourceConfig({ pollSeconds: 5 }), /between 10/);
  assert.throws(() => parseSourceConfig({ recipients: ['bad'] }), /email address/);
});

test('policy schema keeps allowed and bots rows', () => {
  const policy = parseEmailPolicy({ allowed: [{ id: 'Alice@Example.com', name: 'Alice' }, { id: 'bob@example.com' }], bots: [{ id: 'peer@example.com' }], extra: true });
  assert.deepEqual(policy.allowed, [{ id: 'Alice@Example.com', name: 'Alice' }, { id: 'bob@example.com' }]);
  assert.deepEqual(policy.bots, [{ id: 'peer@example.com' }]);
  assert.equal(policy.extra, true);
  assert.throws(() => parseEmailPolicy({ allowed: 'nope' }), /must be a list/);
  assert.throws(() => parseEmailPolicy({ allowed: [{ id: '' }] }), /must not be empty/);
});

test('schema adapter exposes parse and safeParse', () => {
  const schema = createSchema((value) => ({ value: value?.value ?? 0 }));
  assert.deepEqual(schema.parse({ value: 3 }), { value: 3 });
  assert.deepEqual(schema.safeParse({}), { success: true, data: { value: 0 } });
  const broken = createSchema(() => {
    throw new Error('bad');
  });
  const result = broken.safeParse({});
  assert.equal(result.success, false);
  assert.match(result.error.message, /bad/);
});

test('source fields reference configured accounts', () => {
  const fields = sourceFields([{ id: 'qq' }]);
  const accountField = fields.find((field) => field.key === 'account');
  assert.deepEqual(accountField.options.map((option) => option.value), ['', 'qq']);
  assert.ok(fields.find((field) => field.key === 'threadMode').options.some((option) => option.value === 'channel'));
  assert.equal(fields.find((field) => field.key === 'backfillExisting').type, 'switch');
});
