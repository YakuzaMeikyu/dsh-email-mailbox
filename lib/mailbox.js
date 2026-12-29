import { randomUUID } from 'node:crypto';
import { ImapFlow } from 'imapflow';
import nodemailer from 'nodemailer';
import { MailboxError } from './errors.js';
import { isEmailAddress, normalizeEmail } from './config.js';
import { normalizeMessageId, parseRawMessage, splitReferences, hashText } from './message.js';

export function createImapClient(account, password) {
  return new ImapFlow({
    host: account.imapHost,
    port: account.imapPort,
    secure: account.imapSecure,
    auth: { user: account.address, pass: password },
    logger: false,
    connectionTimeout: account.timeoutMs,
    greetingTimeout: account.timeoutMs,
    socketTimeout: account.timeoutMs
  });
}

export function createSmtpTransport(account, password) {
  return nodemailer.createTransport({
    host: account.smtpHost,
    port: account.smtpPort,
    secure: account.smtpSecure,
    auth: { user: account.address, pass: password },
    connectionTimeout: account.timeoutMs,
    greetingTimeout: account.timeoutMs,
    socketTimeout: account.timeoutMs,
    logger: false,
    debug: false,
    disableFileAccess: true,
    disableUrlAccess: true
  });
}

export async function closeImap(client) {
  try {
    await client.logout();
  } catch {
    try {
      client.close?.();
    } catch {
    }
  }
}

export async function connectImap(account, password, deps = {}) {
  const client = deps.createImap ? await deps.createImap(account, password) : createImapClient(account, password);
  try {
    await client.connect();
  } catch (error) {
    await closeImap(client);
    throw error;
  }
  return client;
}

function addressOf(entry) {
  return typeof entry?.address === 'string' ? entry.address.trim().toLowerCase() : '';
}

function nameOf(entry) {
  return typeof entry?.name === 'string' ? entry.name.trim().slice(0, 200) : '';
}

function lowerList(entries) {
  const result = [];
  for (const entry of Array.isArray(entries) ? entries : []) {
    const address = addressOf(entry);
    if (address && !result.includes(address)) result.push(address);
  }
  return result;
}

function isoDate(value) {
  if (value instanceof Date && !Number.isNaN(value.getTime())) return value.toISOString();
  if (typeof value === 'string' && value.trim()) {
    const parsed = new Date(value);
    if (!Number.isNaN(parsed.getTime())) return parsed.toISOString();
  }
  return '';
}

export function envelopeSummary(folder, message) {
  const envelope = message?.envelope ?? {};
  const from = Array.isArray(envelope.from) ? envelope.from[0] : undefined;
  return {
    uid: Number(message?.uid ?? 0),
    messageId: normalizeMessageId(envelope.messageId ?? ''),
    subject: typeof envelope.subject === 'string' ? envelope.subject.replace(/[\r\n]+/g, ' ').trim() : '',
    from: addressOf(from),
    fromName: nameOf(from),
    to: lowerList(envelope.to),
    cc: lowerList(envelope.cc),
    date: isoDate(message?.internalDate) || isoDate(envelope.date),
    size: Number(message?.size ?? 0)
  };
}

export async function listMessages(options) {
  const { account, password, folder = 'INBOX', limit = 20, deps = {} } = options;
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new MailboxError('INVALID_ARGUMENT', 'limit must be an integer between 1 and 100');
  const client = await connectImap(account, password, deps);
  try {
    const lock = await client.getMailboxLock(folder, { readOnly: true, acquireTimeout: account.timeoutMs });
    try {
      const exists = Number(client.mailbox?.exists ?? 0);
      if (!exists) return [];
      const start = Math.max(1, exists - limit + 1);
      const messages = [];
      for await (const message of client.fetch(`${start}:*`, { uid: true, envelope: true, internalDate: true, size: true })) {
        messages.push(envelopeSummary(folder, message));
      }
      messages.sort((left, right) => right.uid - left.uid);
      return messages.slice(0, limit);
    } finally {
      lock.release();
    }
  } finally {
    await closeImap(client);
  }
}

export async function readMessage(options) {
  const { account, password, folder = 'INBOX', uid, maxBodyBytes = 262144, deps = {} } = options;
  if (!Number.isInteger(uid) || uid < 1) throw new MailboxError('INVALID_ARGUMENT', 'uid must be a positive integer');
  const client = await connectImap(account, password, deps);
  try {
    const lock = await client.getMailboxLock(folder, { readOnly: true, acquireTimeout: account.timeoutMs });
    try {
      const message = await client.fetchOne(String(uid), { uid: true, source: true, envelope: true, internalDate: true }, { uid: true });
      if (!message || !message.source) throw new MailboxError('MESSAGE_NOT_FOUND', `No message with uid ${uid} in folder ${folder}`);
      const raw = Buffer.isBuffer(message.source) ? message.source : Buffer.from(message.source);
      const parsed = await parseRawMessage(raw, { maxBodyBytes });
      return {
        uid: Number(message.uid ?? uid),
        folder,
        messageId: parsed.messageId,
        inReplyTo: parsed.inReplyTo,
        references: parsed.references,
        subject: parsed.subject,
        from: parsed.from,
        fromName: parsed.fromName,
        to: parsed.to,
        cc: parsed.cc,
        date: parsed.date ?? isoDate(message.internalDate) ?? '',
        text: parsed.text,
        textTruncated: parsed.textTruncated,
        attachmentCount: parsed.attachmentCount
      };
    } finally {
      lock.release();
    }
  } finally {
    await closeImap(client);
  }
}

function messageIdDomain(address) {
  const domain = address.split('@')[1]?.trim().toLowerCase();
  return domain && /^[a-z0-9.-]+$/.test(domain) ? domain : 'localhost';
}

export function generateMessageId(address) {
  return `<sa.${randomUUID().replace(/-/g, '')}@${messageIdDomain(address)}>`;
}

export function outboundMessageId(account, seed) {
  return `<sa.${hashText(seed, 32)}@${messageIdDomain(account.address)}>`;
}

function recipientList(to) {
  const raw = Array.isArray(to) ? to : String(to ?? '').split(/[,;]/);
  const result = [];
  for (const entry of raw) {
    const address = normalizeEmail(entry);
    if (!address) continue;
    if (!isEmailAddress(address)) throw new MailboxError('INVALID_ARGUMENT', `Invalid recipient address: ${String(entry).trim()}`);
    if (!result.includes(address)) result.push(address);
  }
  if (!result.length) throw new MailboxError('INVALID_ARGUMENT', 'At least one recipient address is required');
  if (result.length > 50) throw new MailboxError('INVALID_ARGUMENT', 'At most 50 recipient addresses are allowed');
  return result;
}

function singleLine(value, field, maxLength) {
  const text = typeof value === 'string' ? value : '';
  if (/[\r\n]/.test(text)) throw new MailboxError('INVALID_ARGUMENT', `${field} must not contain line breaks`);
  if (text.length > maxLength) throw new MailboxError('INVALID_ARGUMENT', `${field} must be at most ${maxLength} characters`);
  return text.trim();
}

export async function sendMail(options) {
  const { account, password, to, subject, text, inReplyTo, references, messageId, agentId, topic, maxOutboundBytes = 1048576, deps = {} } = options;
  if (typeof text !== 'string') throw new MailboxError('INVALID_ARGUMENT', 'body must be a string');
  if (Buffer.byteLength(text, 'utf8') > maxOutboundBytes) throw new MailboxError('INVALID_ARGUMENT', `The message body exceeds the configured limit of ${maxOutboundBytes} bytes`);
  const recipients = recipientList(to);
  const cleanSubject = singleLine(subject, 'subject', 998);
  if (!cleanSubject) throw new MailboxError('INVALID_ARGUMENT', 'subject is required');
  const replyToId = normalizeMessageId(inReplyTo ?? '');
  const referenceIds = [];
  for (const id of splitReferences(references)) {
    if (!referenceIds.includes(id)) referenceIds.push(id);
  }
  const replyMessageId = messageId ? normalizeMessageId(messageId) : generateMessageId(account.address);
  if (!replyMessageId) throw new MailboxError('INVALID_ARGUMENT', 'messageId is invalid');
  const headers = {};
  const cleanAgent = singleLine(agentId ?? '', 'agentId', 100);
  const cleanTopic = singleLine(topic ?? '', 'topic', 64);
  if (cleanAgent) headers['X-SA-Agent'] = cleanAgent;
  if (cleanTopic) headers['X-SA-Topic'] = cleanTopic;
  const from = account.fromName ? `${account.fromName} <${account.address}>` : account.address;
  const transport = deps.createTransport ? await deps.createTransport(account, password) : createSmtpTransport(account, password);
  try {
    const info = await transport.sendMail({
      from,
      to: recipients.join(', '),
      subject: cleanSubject,
      text,
      messageId: replyMessageId,
      inReplyTo: replyToId || undefined,
      references: referenceIds.length ? referenceIds.join(' ') : undefined,
      headers: Object.keys(headers).length ? headers : undefined
    });
    return {
      messageId: normalizeMessageId(info?.messageId ?? replyMessageId) || replyMessageId,
      accepted: (Array.isArray(info?.accepted) ? info.accepted : []).map(String),
      rejected: (Array.isArray(info?.rejected) ? info.rejected : []).map(String),
      response: typeof info?.response === 'string' ? info.response : ''
    };
  } finally {
    try {
      transport.close?.();
    } catch {
    }
  }
}

const AUTH_SMTP_CODES = new Set([530, 534, 535, 538]);

export function isPermanentSmtpFailure(error) {
  if (error?.code === 'EAUTH' || error?.code === 'ETIMEDOUT' || error?.code === 'ECONNECTION' || error?.code === 'ESOCKET') return false;
  const code = Number(error?.responseCode ?? 0);
  if (AUTH_SMTP_CODES.has(code)) return false;
  if (code >= 500 && code <= 599) return true;
  const response = typeof error?.response === 'string' ? error.response : '';
  const match = /^(5\d\d)\b/.exec(response);
  if (!match) return false;
  const parsed = Number(match[1]);
  return !AUTH_SMTP_CODES.has(parsed);
}
