import { createHash } from 'node:crypto';
import { simpleParser } from 'mailparser';

const MESSAGE_ID_MAX = 998;
const TAG_VALUE = /^[A-Za-z0-9._-]{1,64}$/;

export function hashText(value, length = 32) {
  return createHash('sha256').update(String(value)).digest('hex').slice(0, length);
}

export function normalizeMessageId(value) {
  if (typeof value !== 'string') return '';
  const text = value.replace(/[\r\n]+/g, ' ').trim();
  if (!text) return '';
  const match = /<[^<>\s]+>/.exec(text);
  if (match) return match[0].slice(0, MESSAGE_ID_MAX).toLowerCase();
  const bare = text.replace(/^<|>$/g, '').trim();
  if (!bare) return '';
  return `<${bare.slice(0, MESSAGE_ID_MAX - 2).toLowerCase()}>`;
}

export function splitReferences(value) {
  const list = Array.isArray(value) ? value : typeof value === 'string' ? [value] : [];
  const result = [];
  for (const entry of list) {
    if (typeof entry !== 'string') continue;
    for (const token of entry.split(/\s+/)) {
      const id = normalizeMessageId(token);
      if (id && !result.includes(id)) result.push(id);
    }
  }
  return result;
}

export function messageKey(messageId) {
  const id = normalizeMessageId(messageId);
  return id ? hashText(id, 32) : '';
}

export function triggerIdForMessageId(messageId) {
  const key = messageKey(messageId);
  return key ? `email-message-${key}` : '';
}

export function fallbackTriggerId(seed) {
  return `email-message-${hashText(seed, 32)}`;
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function cleanTagValue(value) {
  if (typeof value !== 'string') return '';
  const trimmed = value.trim();
  if (!trimmed) return '';
  if (TAG_VALUE.test(trimmed)) return trimmed;
  const sanitized = trimmed.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 64);
  return TAG_VALUE.test(sanitized) ? sanitized : '';
}

export function parseSubjectTags(subject, prefix = 'sa') {
  const text = typeof subject === 'string' ? subject : '';
  const escaped = escapeRegExp(prefix);
  const topicMatch = new RegExp(`\\[${escaped}:([A-Za-z0-9._-]{1,64})\\]`, 'i').exec(text);
  const agentMatch = new RegExp(`\\[${escaped}-to:([A-Za-z0-9._-]{1,64})\\]`, 'i').exec(text);
  const cleanSubject = text
    .replace(new RegExp(`\\[${escaped}:[^\\]]*\\]\\s*`, 'gi'), '')
    .replace(new RegExp(`\\[${escaped}-to:[^\\]]*\\]\\s*`, 'gi'), '')
    .trim();
  return {
    topic: topicMatch ? cleanTagValue(topicMatch[1]) : '',
    agentId: agentMatch ? cleanTagValue(agentMatch[1]) : '',
    cleanSubject
  };
}

export function extractTags(message, prefix = 'sa') {
  const subjectTags = parseSubjectTags(message?.subject, prefix);
  const topic = subjectTags.topic || cleanTagValue(message?.headerTopic ?? '');
  const agentId = subjectTags.agentId || cleanTagValue(message?.headerAgent ?? '');
  return { topic, agentId, cleanSubject: subjectTags.cleanSubject };
}

export function collectAddresses(field) {
  const list = Array.isArray(field) ? field : field ? [field] : [];
  const result = [];
  for (const entry of list) {
    const values = Array.isArray(entry?.value) ? entry.value : [];
    for (const address of values) {
      const value = typeof address?.address === 'string' ? address.address.trim().toLowerCase() : '';
      if (value && !result.includes(value)) result.push(value);
    }
  }
  return result;
}

export function trimQuotedText(value) {
  const text = typeof value === 'string' ? value.replace(/\r\n?/g, '\n') : '';
  const kept = [];
  for (const line of text.split('\n')) {
    const trimmed = line.trim();
    if (/^>/.test(trimmed)) continue;
    if (/^-{2,}\s*$/.test(trimmed)) break;
    if (/^-{2,}\s*(?:Original Message|Forwarded message|原始邮件)/i.test(trimmed)) break;
    if (/^(?:On|Am)\s.+wrote:$/i.test(trimmed)) break;
    if (/^在.+写道[:：]$/.test(trimmed)) break;
    kept.push(line);
  }
  return kept.join('\n').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

export function truncateUtf8(value, maxBytes) {
  const text = typeof value === 'string' ? value : String(value ?? '');
  const buffer = Buffer.from(text, 'utf8');
  if (buffer.length <= maxBytes) return { text, truncated: false };
  const sliced = buffer.subarray(0, maxBytes).toString('utf8').replace(/\uFFFD+$/g, '');
  return { text: sliced, truncated: true };
}

const ENTITIES = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  ndash: '-',
  mdash: '-'
};

function decodeEntities(value) {
  return value.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, entity) => {
    const lower = entity.toLowerCase();
    if (lower.startsWith('#x')) {
      const code = Number.parseInt(lower.slice(2), 16);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match;
    }
    if (lower.startsWith('#')) {
      const code = Number.parseInt(lower.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match;
    }
    return Object.hasOwn(ENTITIES, lower) ? ENTITIES[lower] : match;
  });
}

export function htmlToText(html) {
  const source = typeof html === 'string' ? html : '';
  const withoutHidden = source
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ');
  const withBreaks = withoutHidden
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(?:p|div|li|tr|h[1-6])>/gi, '\n')
    .replace(/<[^>]+>/g, ' ');
  return decodeEntities(withBreaks)
    .replace(/\u00a0/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .replace(/ ?\n ?/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function headerValue(headers, name) {
  if (!headers || typeof headers.get !== 'function') return '';
  const value = headers.get(name);
  if (typeof value === 'string') return value.trim();
  if (value && typeof value === 'object' && typeof value.value === 'string') return value.value.trim();
  return '';
}

export function automatedMessageReason(headers) {
  const autoSubmitted = headerValue(headers, 'auto-submitted').toLowerCase();
  if (autoSubmitted && autoSubmitted !== 'no') return 'auto-submitted';
  const precedence = headerValue(headers, 'precedence').toLowerCase();
  if (['bulk', 'list', 'junk', 'auto_reply'].includes(precedence)) return `precedence:${precedence}`;
  if (headerValue(headers, 'x-autoreply') || headerValue(headers, 'x-autorespond') || headerValue(headers, 'x-auto-reply')) return 'auto-reply';
  const list = typeof headers?.get === 'function' ? headers.get('list') : undefined;
  if (list && typeof list === 'object' && Object.keys(list).length) return 'mailing-list';
  if (headerValue(headers, 'x-failed-recipients')) return 'bounce';
  if (/^multipart\/report\b/i.test(headerValue(headers, 'content-type'))) return 'delivery-report';
  return '';
}

export async function parseRawMessage(raw, options = {}) {
  const maxBodyBytes = options.maxBodyBytes ?? 262144;
  let parsed;
  try {
    parsed = await simpleParser(raw, { keepCidLinks: false, skipTextToHtml: true });
  } catch (error) {
    const wrapped = new Error(`Cannot parse the email MIME content: ${error?.message || error}`);
    wrapped.code = 'EMAIL_PARSE_FAILED';
    throw wrapped;
  }
  const fromValue = Array.isArray(parsed.from?.value) ? parsed.from.value : [];
  const from = fromValue[0]?.address ? fromValue[0].address.trim().toLowerCase() : '';
  const fromName = fromValue[0]?.name ? String(fromValue[0].name).trim().slice(0, 200) : '';
  const to = collectAddresses(parsed.to);
  const cc = collectAddresses(parsed.cc);
  const subject = typeof parsed.subject === 'string' ? parsed.subject.replace(/[\r\n]+/g, ' ').trim().slice(0, 998) : '';
  let body = typeof parsed.text === 'string' && parsed.text.trim() ? parsed.text : '';
  if (!body && typeof parsed.html === 'string' && parsed.html) body = htmlToText(parsed.html);
  const text = truncateUtf8(trimQuotedText(body), maxBodyBytes);
  const date = parsed.date instanceof Date && !Number.isNaN(parsed.date.getTime()) ? parsed.date.toISOString() : null;
  return {
    messageId: normalizeMessageId(parsed.messageId ?? ''),
    inReplyTo: normalizeMessageId(parsed.inReplyTo ?? ''),
    references: splitReferences(parsed.references),
    subject,
    from,
    fromName,
    to,
    cc,
    date,
    text: text.text,
    textTruncated: text.truncated,
    headerTopic: headerValue(parsed.headers, 'x-sa-topic'),
    headerAgent: headerValue(parsed.headers, 'x-sa-to'),
    headerSenderAgent: headerValue(parsed.headers, 'x-sa-agent'),
    automatedReason: automatedMessageReason(parsed.headers),
    attachmentCount: Array.isArray(parsed.attachments) ? parsed.attachments.length : 0
  };
}

export function replySubject(subject) {
  const value = typeof subject === 'string' ? subject.replace(/[\r\n]+/g, ' ').trim() : '';
  if (!value) return 'Re:';
  return /^re:/i.test(value) ? value : `Re: ${value}`;
}

export function conversationRoot(message) {
  return message.references?.[0] || message.inReplyTo || message.messageId || '';
}

export function threadIdFor(options) {
  const { mode, accountId, folder, topic, message, uidValidity, uid } = options;
  if (mode === 'channel') return `channel:${accountId}:${encodeURIComponent(folder)}`;
  if (mode === 'topic' && topic) return `topic:${accountId}:${topic}`;
  const root = conversationRoot(message);
  const suffix = root ? hashText(root, 16) : hashText(`${accountId}/${folder}/${uidValidity}/${uid}`, 16);
  return `conversation:${accountId}:${suffix}`;
}
