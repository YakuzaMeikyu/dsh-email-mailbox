import { MailboxError, errorDetail } from './errors.js';
import {
  createSchema,
  isEmailAddress,
  normalizeEmail,
  parseEmailPolicy,
  parseSourceConfig,
  resolvePassword,
  selectAccount,
  sourceFields
} from './config.js';
import {
  extractTags,
  fallbackTriggerId,
  hashText,
  messageKey,
  normalizeMessageId,
  parseRawMessage,
  replySubject,
  threadIdFor,
  triggerIdForMessageId,
  truncateUtf8
} from './message.js';
import {
  closeImap,
  connectImap,
  isPermanentSmtpFailure,
  outboundMessageId,
  sendMail
} from './mailbox.js';

const HEALTH_ENTRY = 'email-mailbox';
const SEEN_LIMIT = 200;
const CURSOR_PREFIX = 'email.cursor.';

function isoDate(value) {
  if (value instanceof Date && !Number.isNaN(value.getTime())) return value.toISOString();
  if (typeof value === 'string' && value.trim()) {
    const parsed = new Date(value);
    if (!Number.isNaN(parsed.getTime())) return parsed.toISOString();
  }
  return '';
}

export function pauseSignal(ms, signal) {
  return new Promise((resolve) => {
    if (signal?.aborted) {
      resolve();
      return;
    }
    const finish = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', finish);
      resolve();
    };
    const timer = setTimeout(finish, ms);
    timer.unref?.();
    signal?.addEventListener('abort', finish, { once: true });
  });
}

function parseHeaderBlock(buffer) {
  const text = Buffer.isBuffer(buffer) ? buffer.toString('utf8') : typeof buffer === 'string' ? buffer : '';
  const result = new Map();
  let current = '';
  for (const line of text.replace(/\r\n?/g, '\n').split('\n')) {
    if (/^[ \t]/.test(line) && current) {
      result.set(current, `${result.get(current)} ${line.trim()}`);
      continue;
    }
    const index = line.indexOf(':');
    if (index <= 0) continue;
    current = line.slice(0, index).trim().toLowerCase();
    result.set(current, line.slice(index + 1).trim());
  }
  return result;
}

function envelopeTags(envelope, config) {
  const headers = parseHeaderBlock(envelope?.headers);
  const headerTopic = headers.get('x-sa-topic') ?? '';
  const headerAgent = headers.get('x-sa-to') ?? '';
  const headerSenderAgent = headers.get('x-sa-agent') ?? '';
  const cleaned = extractTags({ subject: envelope?.envelope?.subject ?? '', headerTopic, headerAgent }, config.tagPrefix);
  return {
    topic: cleaned.topic,
    agentId: cleaned.agentId,
    headerSenderAgent
  };
}

function recipientMatches(recipients, to, cc) {
  if (!recipients.length) return false;
  const wanted = new Set(recipients.map((entry) => entry.address));
  for (const address of [...to, ...cc]) {
    if (wanted.has(address)) return true;
  }
  return false;
}

function agentTagMatches(config, agentId) {
  return Boolean(config.agentId && agentId && config.agentId.toLowerCase() === agentId.toLowerCase());
}

function selfAgent(config, headerSenderAgent) {
  return Boolean(config.agentId && headerSenderAgent && config.agentId.toLowerCase() === headerSenderAgent.trim().toLowerCase());
}

function readSeen(source) {
  const value = source.state.get('email.seen');
  return Array.isArray(value) ? value.filter((entry) => typeof entry === 'string') : [];
}

function rememberSeen(source, seen, key) {
  if (!key) return;
  const next = seen.filter((entry) => entry !== key);
  next.push(key);
  while (next.length > SEEN_LIMIT) next.shift();
  seen.splice(0, seen.length, ...next);
  source.state.set('email.seen', next);
}

function sourceAccount(pluginConfig, config) {
  if (!config.account) throw new MailboxError('ACCOUNT_NOT_CONFIGURED', 'Select a mailbox account in the Email Source settings');
  const account = pluginConfig.accounts.find((entry) => entry.id === config.account);
  if (!account) throw new MailboxError('ACCOUNT_NOT_FOUND', `Unknown mailbox account: ${config.account}`);
  return account;
}

function prefilterEnvelope({ envelope, config, account, seen }) {
  const from = envelope.from;
  if (!from || !isEmailAddress(from)) return { accepted: false };
  if (normalizeEmail(from) === normalizeEmail(account.address)) return { accepted: false };
  if (selfAgent(config, envelope.headerSenderAgent)) return { accepted: false };
  const allowlist = new Set(config.fromAllowlist.map((entry) => entry.address));
  if (!allowlist.has(normalizeEmail(from))) return { accepted: false };
  const key = messageKey(envelope.messageId);
  if (key && seen.includes(key)) return { accepted: false };
  const wantsRecipient = config.recipients.length > 0;
  const wantsAgent = Boolean(config.agentId);
  if (wantsRecipient || wantsAgent) {
    const matches = recipientMatches(config.recipients, envelope.to, envelope.cc) || agentTagMatches(config, envelope.agentId);
    if (!matches) return { accepted: false };
  }
  return { accepted: true, key };
}

function triggerForMessage({ parsed, envelope, config, account, folder, uid, uidValidity, seen }) {
  const from = normalizeEmail(parsed.from);
  if (!from || !isEmailAddress(from)) return undefined;
  if (from === normalizeEmail(account.address)) return undefined;
  if (selfAgent(config, parsed.headerSenderAgent)) return undefined;
  if (parsed.automatedReason) return undefined;
  const allowlist = new Set(config.fromAllowlist.map((entry) => entry.address));
  if (!allowlist.has(from)) return undefined;
  const wantsRecipient = config.recipients.length > 0;
  const wantsAgent = Boolean(config.agentId);
  const tags = extractTags(parsed, config.tagPrefix);
  if (wantsRecipient || wantsAgent) {
    const matches = recipientMatches(config.recipients, parsed.to, parsed.cc) || agentTagMatches(config, parsed.headerAgent) || agentTagMatches(config, tags.agentId);
    if (!matches) return undefined;
  }
  const key = parsed.messageId ? messageKey(parsed.messageId) : hashText(`${account.id}/${folder}/${uidValidity}/${uid}`, 32);
  if (seen.includes(key)) return undefined;
  const body = parsed.text.trim() ? parsed.text : truncateUtf8(tags.cleanSubject || parsed.subject, config.maxBodyBytes).text;
  if (!body.trim()) return undefined;
  const threadId = threadIdFor({ mode: config.threadMode, accountId: account.id, folder, topic: tags.topic, message: parsed, uidValidity, uid });
  const triggerId = parsed.messageId ? triggerIdForMessageId(parsed.messageId) : fallbackTriggerId(`${account.id}/${folder}/${uidValidity}/${uid}`);
  const bot = new Set(config.botAllowlist.map((entry) => entry.address));
  const references = [...parsed.references, ...(parsed.messageId ? [parsed.messageId] : [])];
  const channelAddress = {
    account: account.id,
    to: from,
    subject: replySubject(parsed.subject),
    inReplyTo: parsed.messageId,
    references: references.join(' '),
    topic: tags.topic,
    agentId: config.agentId
  };
  return {
    key,
    trigger: {
      id: triggerId,
      source: 'email',
      threads: [{ source: 'email', id: threadId }],
      actor: { source: 'email', id: from },
      human: !bot.has(from),
      addressed: 'direct',
      at: isoDate(envelope.internalDate) || parsed.date || new Date().toISOString(),
      text: body,
      channel: { source: 'email', thread: `email:${threadId}`, address: channelAddress },
      meta: {
        messageId: parsed.messageId,
        inReplyTo: parsed.inReplyTo,
        references: parsed.references,
        folder,
        uid,
        uidValidity,
        subject: tags.cleanSubject || parsed.subject,
        from,
        fromName: parsed.fromName,
        to: parsed.to,
        cc: parsed.cc,
        topic: tags.topic,
        agentId: tags.agentId,
        size: Number(envelope.size ?? 0),
        attachmentCount: parsed.attachmentCount
      }
    }
  };
}

async function newestUid(client) {
  const uidNext = Number(client.mailbox?.uidNext);
  if (Number.isFinite(uidNext) && uidNext > 0) return uidNext - 1;
  const found = await client.search({ all: true }, { uid: true });
  if (!Array.isArray(found) || !found.length) return 0;
  return Math.max(0, ...found.map(Number).filter((uid) => Number.isFinite(uid)));
}

function abortError() {
  const error = new Error('The mailbox poll was aborted');
  error.name = 'AbortError';
  return error;
}

export async function pollSourceOnce({ source, config, account, password, deps = {}, signal }) {
  if (signal?.aborted) throw abortError();
  const client = await connectImap(account, password, deps);
  const onAbort = () => {
    try {
      client.close?.();
    } catch {
    }
  };
  signal?.addEventListener('abort', onAbort, { once: true });
  let ingested = 0;
  let skipped = 0;
  try {
    const seen = readSeen(source);
    for (const folderEntry of config.folders) {
      const folder = folderEntry.folder;
      const lock = await client.getMailboxLock(folder, { readOnly: true, acquireTimeout: account.timeoutMs });
      try {
        const uidValidity = Number(client.mailbox?.uidValidity ?? 0);
        const cursorKey = `${CURSOR_PREFIX}${encodeURIComponent(folder)}`;
        const stored = source.state.get(cursorKey);
        let lastUid = 0;
        const storedValid = stored && typeof stored === 'object' && Number(stored.uidValidity) === uidValidity && Number.isFinite(Number(stored.lastUid));
        if (storedValid) {
          lastUid = Number(stored.lastUid);
        } else {
          if (!config.backfillExisting) lastUid = await newestUid(client);
          source.state.set(cursorKey, { uidValidity, lastUid });
        }
        const found = await client.search({ uid: `${lastUid + 1}:*` }, { uid: true });
        const uids = (Array.isArray(found) ? found : [])
          .map(Number)
          .filter((uid) => Number.isFinite(uid) && uid > lastUid)
          .sort((left, right) => left - right)
          .slice(0, config.maxFetchPerPoll);
        if (!uids.length) continue;
        const envelopes = [];
        for await (const message of client.fetch(uids.join(','), {
          uid: true,
          envelope: true,
          internalDate: true,
          size: true,
          headers: ['x-sa-topic', 'x-sa-to', 'x-sa-agent']
        }, { uid: true })) {
          envelopes.push(message);
        }
        envelopes.sort((left, right) => Number(left.uid) - Number(right.uid));
        for (const message of envelopes) {
          if (signal?.aborted) throw abortError();
          const uid = Number(message.uid);
          if (!Number.isFinite(uid) || uid <= lastUid) continue;
          const envelope = {
            uid,
            envelope: message.envelope ?? {},
            internalDate: message.internalDate,
            size: Number(message.size ?? 0),
            headers: message.headers,
            from: message.envelope?.from?.[0]?.address ?? '',
            to: (message.envelope?.to ?? []).map((entry) => normalizeEmail(entry?.address)),
            cc: (message.envelope?.cc ?? []).map((entry) => normalizeEmail(entry?.address)),
            messageId: normalizeMessageId(message.envelope?.messageId ?? ''),
            ...envelopeTags(message, config)
          };
          let advance = true;
          try {
            const prefilter = prefilterEnvelope({ envelope, config, account, seen });
            if (prefilter.accepted) {
              if (Number(envelope.size || 0) > config.maxInboundMessageBytes) {
                skipped += 1;
              } else {
                const full = await client.fetchOne(String(uid), { uid: true, source: true }, { uid: true });
                if (full && full.source) {
                  const raw = Buffer.isBuffer(full.source) ? full.source : Buffer.from(full.source);
                  if (raw.length > config.maxInboundMessageBytes) {
                    skipped += 1;
                  } else {
                    let parsed;
                    try {
                      parsed = await parseRawMessage(raw, { maxBodyBytes: config.maxBodyBytes });
                    } catch {
                      parsed = undefined;
                      skipped += 1;
                    }
                    if (parsed) {
                      const built = triggerForMessage({ parsed, envelope, config, account, folder, uid, uidValidity, seen });
                      if (built) {
                        await source.receive(built.trigger);
                        rememberSeen(source, seen, built.key);
                        ingested += 1;
                      } else {
                        skipped += 1;
                      }
                    }
                  }
                }
              }
            }
            lastUid = uid;
          } catch (error) {
            advance = false;
            throw error;
          } finally {
            if (advance) source.state.set(cursorKey, { uidValidity, lastUid: uid });
          }
        }
      } finally {
        lock.release();
      }
    }
    return { ingested, skipped };
  } finally {
    signal?.removeEventListener('abort', onAbort);
    await closeImap(client);
  }
}

export async function watchEmailSource({ source, pluginConfig, deps = {}, signal }) {
  const pause = deps.pause ?? pauseSignal;
  const report = (state, detail) => {
    try {
      source.report(HEALTH_ENTRY, { state, detail: String(detail).slice(0, 500) });
    } catch {
    }
  };
  await source.ready;
  if (typeof source.configured === 'function' && !source.configured()) {
    report('paused', 'Waiting for the deployment check');
    return;
  }
  let failures = 0;
  while (!signal.aborted) {
    let config;
    let account;
    try {
      config = source.config('email');
    } catch (error) {
      report('error', errorDetail(error));
      await pause(5000, signal);
      continue;
    }
    if (!config) {
      report('paused', 'The Email Source is off');
      await pause(5000, signal);
      continue;
    }
    if (!config.fromAllowlist.length) {
      report('paused', 'Add at least one sender to the From allowlist');
      await pause(5000, signal);
      continue;
    }
    try {
      account = sourceAccount(pluginConfig, config);
    } catch (error) {
      report('paused', errorDetail(error));
      await pause(5000, signal);
      continue;
    }
    try {
      const password = resolvePassword(account, { env: deps.env });
      const result = await pollSourceOnce({ source, config, account, password, deps, signal });
      failures = 0;
      report('ready', `Watching ${config.folders.map((entry) => entry.folder).join(', ')}; ingested ${result.ingested}, skipped ${result.skipped}`);
      await pause(config.pollSeconds * 1000, signal);
    } catch (error) {
      if (signal.aborted) break;
      failures += 1;
      if (failures >= 2) report('error', errorDetail(error));
      await pause(Math.min(60000, 2000 * 2 ** Math.min(failures, 5)), signal);
    }
  }
}

export async function sendEmailReply(pluginConfig, message, deps = {}) {
  const address = message?.channel?.address ?? {};
  let account;
  try {
    account = selectAccount(pluginConfig, address.account);
  } catch (error) {
    if (error instanceof MailboxError && error.code === 'ACCOUNT_NOT_FOUND') return 'gone';
    throw error;
  }
  const to = normalizeEmail(address.to);
  if (!isEmailAddress(to)) return 'gone';
  const password = resolvePassword(account, { env: deps.env });
  const text = typeof message?.text === 'string' ? message.text : String(message?.text ?? '');
  const result = await sendMail({
    account,
    password,
    to,
    subject: typeof address.subject === 'string' && address.subject.trim() ? address.subject : 'Re:',
    text,
    inReplyTo: address.inReplyTo,
    references: address.references,
    messageId: outboundMessageId(account, message.id),
    agentId: address.agentId,
    topic: address.topic,
    maxOutboundBytes: pluginConfig.maxOutboundBytes,
    deps
  });
  if (!result.accepted.length) return 'gone';
  return 'sent';
}

export function createEmailKind(pluginConfig, deps = {}) {
  return {
    kind: 'email',
    title: { zh: '电子邮箱信箱', en: 'Email mailbox' },
    description: {
      zh: '通过 IMAP 只读轮询邮箱并把白名单发件人的纯文本邮件接入工单线程，通过 SMTP 把确认、回复和结果发回原发件人。',
      en: 'Polls a mailbox read-only over IMAP, ingests plain-text mail from allowlisted senders as tickets/threads, and replies over SMTP.'
    },
    schema: createSchema(parseSourceConfig),
    fields: sourceFields(pluginConfig.accounts),
    health: [HEALTH_ENTRY],
    scope: () => ({ listened: true, observed: false }),
    threadContext: {
      messageId: (trigger) => String(trigger?.meta?.messageId ?? ''),
      read: async (_commands, trigger, part) => {
        const id = String(trigger?.meta?.messageId ?? '');
        if (part === 'parent') return { messages: [], body: { status: 'no_parent' }, status: 'no_parent' };
        const message = { id, from: String(trigger?.actor?.id ?? ''), at: trigger.at, text: String(trigger?.text ?? '') };
        return {
          messages: [message],
          body: part === 'thread' ? { status: 'available', messages: [message] } : { status: 'available', message }
        };
      }
    },
    channel: {
      allowed: (address) => isEmailAddress(address?.to ?? '') && pluginConfig.accounts.some((account) => account.id === address?.account),
      send: async (_host, message) => {
        try {
          return await sendEmailReply(pluginConfig, message, deps);
        } catch (error) {
          if (isPermanentSmtpFailure(error)) return 'gone';
          throw error;
        }
      },
      link: () => ({ url: '', label: { zh: '邮箱', en: 'Email' } })
    },
    find: () => ({ threads: [], terms: [] }),
    repliesTo: (trigger) => {
      const parent = normalizeMessageId(trigger?.meta?.inReplyTo ?? '');
      return parent ? triggerIdForMessageId(parent) : undefined;
    },
    policy: {
      schema: createSchema(parseEmailPolicy),
      fields: [
        {
          key: 'allowed',
          type: 'rows',
          label: { zh: '允许通过邮件发起工作的人', en: 'Senders that may originate work' },
          hint: { zh: '邮件发件地址；只有名单内的发件人可以凭直达邮件产生新工单。', en: 'Email sender addresses; only listed senders may originate new work with a direct message.' },
          columns: [{ key: 'id', type: 'text', label: { zh: '发件人', en: 'Sender' } }]
        },
        {
          key: 'bots',
          type: 'rows',
          label: { zh: '已登记的机器人发件人', en: 'Listed bot senders' },
          hint: { zh: '非人类发件人默认只送达已订阅工单；列在这里的机器人可产生推断候选。', en: 'Non-human senders reach subscribed tickets by default; bots listed here may create inferred candidates.' },
          columns: [{ key: 'id', type: 'text', label: { zh: '发件人', en: 'Sender' } }]
        }
      ],
      explicit: {
        zh: '直接发送到本实例收件地址或主题带 [sa-to:<agentId>] 标签的邮件',
        en: 'Mail sent to this instance recipient address or tagged [sa-to:<agentId>]'
      }
    }
  };
}
