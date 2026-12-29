import { readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { MailboxError } from './errors.js';

const ACCOUNT_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
const EMAIL = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;
const HEADER_SAFE = /^[^\r\n]*$/;
const HOST = /^[A-Za-z0-9.-]+$/;
const SOURCE_MODES = ['channel', 'topic', 'conversation'];
const PROVIDERS = {
  'qq.com': { imapHost: 'imap.qq.com', smtpHost: 'smtp.qq.com' },
  'foxmail.com': { imapHost: 'imap.qq.com', smtpHost: 'smtp.qq.com' },
  '163.com': { imapHost: 'imap.163.com', smtpHost: 'smtp.163.com' },
  '126.com': { imapHost: 'imap.126.com', smtpHost: 'smtp.126.com' },
  'gmail.com': { imapHost: 'imap.gmail.com', smtpHost: 'smtp.gmail.com' }
};

export function isEmailAddress(value) {
  return typeof value === 'string' && value.length <= 254 && EMAIL.test(value.trim());
}

export function normalizeEmail(value) {
  return typeof value === 'string' ? value.trim().toLowerCase() : '';
}

function fail(field, message) {
  throw new MailboxError('INVALID_CONFIG', `${field}: ${message}`);
}

function plainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value : undefined;
}

function stringField(value, field, options = {}) {
  const { required = false, fallback = '', max = 512, pattern, patternHint } = options;
  if (value === undefined || value === null) {
    if (required) fail(field, 'is required');
    return fallback;
  }
  if (typeof value !== 'string') fail(field, 'must be a string');
  const text = value.trim();
  if (!text) {
    if (required) fail(field, 'must not be empty');
    return fallback;
  }
  if (text.length > max) fail(field, `must be at most ${max} characters`);
  if (!HEADER_SAFE.test(text)) fail(field, 'must not contain line breaks');
  if (pattern && !pattern.test(text)) fail(field, patternHint ?? 'has an invalid format');
  return text;
}

function integerField(value, field, options) {
  const { fallback, min, max } = options;
  if (value === undefined || value === null) return fallback;
  if (typeof value !== 'number' || !Number.isInteger(value)) fail(field, 'must be an integer');
  if (value < min || value > max) fail(field, `must be between ${min} and ${max}`);
  return value;
}

function booleanField(value, field, fallback) {
  if (value === undefined || value === null) return fallback;
  if (typeof value !== 'boolean') fail(field, 'must be true or false');
  return value;
}

function rejectUnknown(value, allowed, field) {
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) fail(`${field}.${key}`, 'is not supported');
  }
}

function defaultHosts(address) {
  const domain = address.split('@')[1]?.toLowerCase() ?? '';
  return PROVIDERS[domain] ?? {};
}

function parseAccount(raw, index) {
  const input = plainObject(raw);
  if (!input) fail(`accounts[${index}]`, 'must be an object');
  rejectUnknown(input, ['id', 'address', 'fromName', 'imapHost', 'imapPort', 'imapSecure', 'smtpHost', 'smtpPort', 'smtpSecure', 'passwordEnv', 'passwordFile', 'timeoutMs'], `accounts[${index}]`);
  const id = stringField(input.id, `accounts[${index}].id`, {
    required: true,
    max: 64,
    pattern: ACCOUNT_ID,
    patternHint: 'must start with a letter or digit and contain only letters, digits, underscore and hyphen'
  });
  const address = stringField(input.address, `accounts[${index}].address`, { required: true, max: 254 });
  if (!isEmailAddress(address)) fail(`accounts[${index}].address`, 'must be an email address');
  const inferred = defaultHosts(address);
  const imapHost = stringField(input.imapHost, `accounts[${index}].imapHost`, {
    fallback: inferred.imapHost ?? '',
    max: 253,
    pattern: HOST,
    patternHint: 'must be a host name'
  });
  const smtpHost = stringField(input.smtpHost, `accounts[${index}].smtpHost`, {
    fallback: inferred.smtpHost ?? '',
    max: 253,
    pattern: HOST,
    patternHint: 'must be a host name'
  });
  if (!imapHost) fail(`accounts[${index}].imapHost`, 'is required when the address domain has no built-in provider defaults');
  if (!smtpHost) fail(`accounts[${index}].smtpHost`, 'is required when the address domain has no built-in provider defaults');
  const imapPort = integerField(input.imapPort, `accounts[${index}].imapPort`, { fallback: 993, min: 1, max: 65535 });
  const smtpPort = integerField(input.smtpPort, `accounts[${index}].smtpPort`, { fallback: 465, min: 1, max: 65535 });
  const imapSecure = booleanField(input.imapSecure, `accounts[${index}].imapSecure`, imapPort === 993);
  const smtpSecure = booleanField(input.smtpSecure, `accounts[${index}].smtpSecure`, smtpPort === 465);
  const passwordEnv = stringField(input.passwordEnv, `accounts[${index}].passwordEnv`, {
    max: 128,
    pattern: /^[A-Za-z_][A-Za-z0-9_]*$/,
    patternHint: 'must be an environment variable name'
  });
  const passwordFile = stringField(input.passwordFile, `accounts[${index}].passwordFile`, { max: 1024 });
  const fromName = stringField(input.fromName, `accounts[${index}].fromName`, { max: 200 });
  const timeoutMs = integerField(input.timeoutMs, `accounts[${index}].timeoutMs`, { fallback: 30000, min: 1000, max: 300000 });
  return { id, address, fromName, imapHost, imapPort, imapSecure, smtpHost, smtpPort, smtpSecure, passwordEnv, passwordFile, timeoutMs };
}

export function parsePluginConfig(raw) {
  const input = raw === undefined || raw === null ? {} : raw;
  const root = plainObject(input);
  if (!root) fail('config', 'must be an object');
  rejectUnknown(root, ['accounts', 'defaultAccount', 'maxBodyBytes', 'maxOutboundBytes', 'allowedRecipients'], 'config');
  if (root.accounts !== undefined && !Array.isArray(root.accounts)) fail('accounts', 'must be a list');
  const accounts = (root.accounts ?? []).map(parseAccount);
  const seen = new Set();
  for (const account of accounts) {
    if (seen.has(account.id)) fail(`accounts.${account.id}`, 'is duplicated');
    seen.add(account.id);
  }
  const defaultAccount = stringField(root.defaultAccount, 'defaultAccount', { max: 64 });
  if (defaultAccount && !seen.has(defaultAccount)) fail('defaultAccount', `references unknown account ${defaultAccount}`);
  const maxBodyBytes = integerField(root.maxBodyBytes, 'maxBodyBytes', { fallback: 262144, min: 1024, max: 1048576 });
  const maxOutboundBytes = integerField(root.maxOutboundBytes, 'maxOutboundBytes', { fallback: 1048576, min: 1024, max: 10485760 });
  const allowedRecipients = addressRows(root.allowedRecipients, 'allowedRecipients');
  return { accounts, defaultAccount: defaultAccount || accounts[0]?.id || '', maxBodyBytes, maxOutboundBytes, allowedRecipients };
}

export function assertRecipientsAllowed(pluginConfig, recipients) {
  const allowlist = new Set((pluginConfig.allowedRecipients ?? []).map((entry) => entry.address));
  if (!allowlist.size) return;
  const blocked = [];
  for (const entry of Array.isArray(recipients) ? recipients : [recipients]) {
    const address = normalizeEmail(entry);
    if (address && !allowlist.has(address)) blocked.push(address);
  }
  if (blocked.length) throw new MailboxError('RECIPIENT_NOT_ALLOWED', `Recipient not allowed by allowedRecipients: ${blocked.join(', ')}`);
}

export function selectAccount(pluginConfig, accountId) {
  const id = stringField(accountId, 'account', { fallback: pluginConfig.defaultAccount, max: 64 });
  if (!id) throw new MailboxError('ACCOUNT_NOT_CONFIGURED', 'No mailbox account is configured; add at least one account under accounts in the plugin configuration');
  const account = pluginConfig.accounts.find((entry) => entry.id === id);
  if (!account) throw new MailboxError('ACCOUNT_NOT_FOUND', `Unknown mailbox account: ${id}`);
  return account;
}

function expandHome(file, env) {
  if (file === '~') return env.HOME || os.homedir();
  if (file.startsWith('~/')) return path.join(env.HOME || os.homedir(), file.slice(2));
  return file;
}

export function defaultPasswordFile(accountId, env = process.env) {
  const home = env.DSH_HOME && env.DSH_HOME.trim() ? env.DSH_HOME.trim() : path.join(env.HOME || os.homedir(), '.dsh');
  return path.join(home, 'email-mailbox', `${accountId}.password`);
}

export function resolvePassword(account, options = {}) {
  const env = options.env ?? process.env;
  if (account.passwordEnv) {
    const value = env[account.passwordEnv];
    if (typeof value !== 'string' || !value.trim()) {
      throw new MailboxError('ACCOUNT_PASSWORD_MISSING', `Environment variable ${account.passwordEnv} for account ${account.id} is not set`);
    }
    return value.trim();
  }
  const file = expandHome(account.passwordFile || defaultPasswordFile(account.id, env), env);
  let content;
  try {
    content = readFileSync(file, 'utf8');
  } catch (error) {
    throw new MailboxError('ACCOUNT_PASSWORD_MISSING', `Cannot read the password file for account ${account.id}: ${error?.code || error?.message || 'unknown error'}`);
  }
  const password = content.trim();
  if (!password) throw new MailboxError('ACCOUNT_PASSWORD_MISSING', `The password file for account ${account.id} is empty`);
  return password;
}

export function passwordFilePath(account, options = {}) {
  const env = options.env ?? process.env;
  return expandHome(account.passwordFile || defaultPasswordFile(account.id, env), env);
}

function rowValues(raw, field, key, options = {}) {
  const { fallback = [], transform = (value) => value } = options;
  if (raw === undefined || raw === null) return fallback;
  if (!Array.isArray(raw)) fail(field, 'must be a list');
  const result = [];
  const seen = new Set();
  for (const [index, entry] of raw.entries()) {
    const value = typeof entry === 'string' ? entry : plainObject(entry)?.[key];
    const text = stringField(value, `${field}[${index}].${key}`, { required: true, max: 512 });
    const normalized = transform(text);
    if (seen.has(normalized)) continue;
    seen.add(normalized);
    result.push({ [key]: normalized });
  }
  return result;
}

function addressRows(raw, field) {
  return rowValues(raw, field, 'address', {
    transform: (value) => {
      if (!isEmailAddress(value)) fail(field, `${value} is not an email address`);
      return normalizeEmail(value);
    }
  });
}

export function parseSourceConfig(raw) {
  const input = raw === undefined || raw === null ? {} : raw;
  const root = plainObject(input);
  if (!root) fail('source config', 'must be an object');
  rejectUnknown(root, ['account', 'folders', 'recipients', 'fromAllowlist', 'botAllowlist', 'agentId', 'tagPrefix', 'threadMode', 'pollSeconds', 'maxFetchPerPoll', 'maxBodyBytes', 'maxInboundMessageBytes', 'backfillExisting'], 'source config');
  const account = stringField(root.account, 'account', { max: 64, pattern: ACCOUNT_ID, patternHint: 'must be a valid account id' });
  const folders = rowValues(root.folders, 'folders', 'folder', { fallback: [{ folder: 'INBOX' }] });
  for (const entry of folders) {
    if (!entry.folder || entry.folder.length > 512) fail('folders', 'contains an invalid folder name');
  }
  const recipients = addressRows(root.recipients, 'recipients');
  const fromAllowlist = addressRows(root.fromAllowlist, 'fromAllowlist');
  const botAllowlist = addressRows(root.botAllowlist, 'botAllowlist');
  const agentId = stringField(root.agentId, 'agentId', { max: 100, pattern: /^[A-Za-z0-9._-]*$/, patternHint: 'must contain only letters, digits, dot, underscore and hyphen' });
  const tagPrefix = stringField(root.tagPrefix, 'tagPrefix', { fallback: 'sa', max: 16, pattern: /^[A-Za-z][A-Za-z0-9_-]{0,15}$/, patternHint: 'must start with a letter and contain at most 16 letters, digits, underscore and hyphen' });
  const mode = root.threadMode === undefined || root.threadMode === null ? 'topic' : root.threadMode;
  if (!SOURCE_MODES.includes(mode)) fail('threadMode', `must be one of ${SOURCE_MODES.join(', ')}`);
  const pollSeconds = integerField(root.pollSeconds, 'pollSeconds', { fallback: 30, min: 10, max: 300 });
  const maxFetchPerPoll = integerField(root.maxFetchPerPoll, 'maxFetchPerPoll', { fallback: 20, min: 1, max: 100 });
  const maxBodyBytes = integerField(root.maxBodyBytes, 'maxBodyBytes', { fallback: 262144, min: 1024, max: 1048576 });
  const maxInboundMessageBytes = integerField(root.maxInboundMessageBytes, 'maxInboundMessageBytes', { fallback: 5242880, min: 65536, max: 10485760 });
  const backfillExisting = booleanField(root.backfillExisting, 'backfillExisting', false);
  return { account, folders, recipients, fromAllowlist, botAllowlist, agentId, tagPrefix, threadMode: mode, pollSeconds, maxFetchPerPoll, maxBodyBytes, maxInboundMessageBytes, backfillExisting };
}

function allowedRows(raw, field) {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) fail(field, 'must be a list');
  return raw.map((entry, index) => {
    const value = plainObject(entry);
    if (!value) fail(`${field}[${index}]`, 'must be an object');
    const id = stringField(value.id, `${field}[${index}].id`, { required: true, max: 200 });
    const name = stringField(value.name, `${field}[${index}].name`, { max: 100 });
    return name ? { id, name } : { id };
  });
}

export function parseEmailPolicy(raw) {
  const input = raw === undefined || raw === null ? {} : raw;
  const root = plainObject(input);
  if (!root) fail('policy', 'must be an object');
  return { ...root, allowed: allowedRows(root.allowed, 'allowed'), bots: allowedRows(root.bots, 'bots') };
}

export function createSchema(parse) {
  return {
    parse(value) {
      return parse(value);
    },
    safeParse(value) {
      try {
        return { success: true, data: parse(value) };
      } catch (error) {
        return { success: false, error };
      }
    }
  };
}

export function sourceFields(accounts) {
  const accountOptions = [{ value: '', label: { zh: '未选择', en: 'Not selected' } }, ...accounts.map((account) => ({ value: account.id, label: { zh: account.id, en: account.id } }))];
  const row = (key, zh, en) => ({ key, label: { zh, en }, type: 'text' });
  return [
    {
      key: 'account',
      type: 'select',
      label: { zh: '邮箱账号', en: 'Mailbox account' },
      hint: { zh: '引用插件 accounts 配置中的账号 ID；凭据不在 Source 配置中保存。', en: 'References an account ID from the plugin accounts configuration; credentials stay out of the Source configuration.' },
      options: accountOptions
    },
    {
      key: 'folders',
      type: 'rows',
      label: { zh: '监听的文件夹', en: 'Watched folders' },
      hint: { zh: '按只读方式轮询，不修改已读标志。', en: 'Polled read-only without changing seen flags.' },
      columns: [row('folder', '文件夹', 'Folder')]
    },
    {
      key: 'recipients',
      type: 'rows',
      label: { zh: '本实例收件地址', en: 'This instance recipient addresses' },
      hint: { zh: '为空时接收白名单发件人在文件夹中的所有邮件。', en: 'When empty, every message from an allowlisted sender in the folders is considered.' },
      columns: [row('address', '地址', 'Address')]
    },
    {
      key: 'agentId',
      type: 'text',
      label: { zh: '代理标签 ID', en: 'Agent tag id' },
      hint: { zh: '主题中的 [sa-to:<agentId>] 标签或 X-SA-To 头。', en: 'Matched by the [sa-to:<agentId>] subject tag or the X-SA-To header.' },
      pattern: '[A-Za-z0-9._-]*'
    },
    {
      key: 'fromAllowlist',
      type: 'rows',
      label: { zh: '允许进入的发件人', en: 'Senders allowed to enter' },
      hint: { zh: '为空时 Source 保持暂停，不接收任何邮件。', en: 'When empty the Source stays paused and ingests nothing.' },
      columns: [row('address', '地址', 'Address')]
    },
    {
      key: 'botAllowlist',
      type: 'rows',
      label: { zh: '机器人/代理发件人', en: 'Bot and agent senders' },
      hint: { zh: '这些发件人的邮件标记为非人类；只送达已订阅的工单，除非策略 bots 明确列出。', en: 'Their messages are marked non-human and only reach subscribed tickets unless listed under policy bots.' },
      columns: [row('address', '地址', 'Address')]
    },
    {
      key: 'tagPrefix',
      type: 'text',
      label: { zh: '主题标签前缀', en: 'Subject tag prefix' },
      hint: { zh: '默认 sa，生成 [sa:<topic>] 与 [sa-to:<agentId>] 标签。', en: 'Defaults to sa, producing [sa:<topic>] and [sa-to:<agentId>] tags.' },
      advanced: true,
      pattern: '[A-Za-z][A-Za-z0-9_-]{0,15}'
    },
    {
      key: 'threadMode',
      type: 'select',
      label: { zh: '线程映射', en: 'Thread mapping' },
      hint: { zh: 'channel 固定订阅整个文件夹；topic 按主题标签；conversation 按 References 会话。', en: 'channel subscribes the whole folder; topic groups by subject tag; conversation follows References.' },
      options: [
        { value: 'channel', label: { zh: '固定频道 (channel)', en: 'Fixed channel' } },
        { value: 'topic', label: { zh: '主题标签 (topic)', en: 'Topic tag' } },
        { value: 'conversation', label: { zh: '会话 (conversation)', en: 'Conversation' } }
      ]
    },
    {
      key: 'pollSeconds',
      type: 'number',
      label: { zh: '轮询间隔 / 秒', en: 'Polling interval / seconds' },
      min: 10,
      max: 300,
      advanced: true
    },
    {
      key: 'maxFetchPerPoll',
      type: 'number',
      label: { zh: '每轮最多处理邮件数', en: 'Maximum messages per poll' },
      min: 1,
      max: 100,
      advanced: true
    },
    {
      key: 'maxBodyBytes',
      type: 'number',
      label: { zh: '正文上限 / 字节', en: 'Body limit / bytes' },
      min: 1024,
      max: 1048576,
      advanced: true
    },
    {
      key: 'maxInboundMessageBytes',
      type: 'number',
      label: { zh: '单封邮件上限 / 字节', en: 'Inbound message limit / bytes' },
      min: 65536,
      max: 10485760,
      advanced: true
    },
    {
      key: 'backfillExisting',
      type: 'switch',
      label: { zh: '首次启用回灌历史邮件', en: 'Backfill existing mail on first run' },
      hint: { zh: '默认关闭：首次启用或 UIDVALIDITY 变化时从当前最新 UID 之后开始接收，避免把历史邮件全部变成工单。', en: 'Off by default: the first run and a UIDVALIDITY change start after the current newest UID so old mail is not turned into tickets.' },
      advanced: true
    }
  ];
}
