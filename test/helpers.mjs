import { simpleParser } from 'mailparser';

function addressEntries(field) {
  const list = Array.isArray(field) ? field : field ? [field] : [];
  return list.flatMap((entry) => (Array.isArray(entry?.value) ? entry.value : [])).map((entry) => ({ name: entry.name ?? '', address: entry.address ?? '' }));
}

export async function buildFakeMessage(uid, raw, options = {}) {
  const parsed = await simpleParser(raw);
  const headerLines = [];
  for (const name of ['x-sa-topic', 'x-sa-to', 'x-sa-agent']) {
    const value = parsed.headers.get(name);
    if (typeof value === 'string' && value.trim()) headerLines.push(`${name}: ${value}`);
  }
  return {
    uid,
    raw: Buffer.isBuffer(raw) ? raw : Buffer.from(raw),
    flags: options.flags ?? [],
    envelope: {
      from: addressEntries(parsed.from),
      to: addressEntries(parsed.to),
      cc: addressEntries(parsed.cc),
      subject: parsed.subject ?? '',
      messageId: parsed.messageId,
      inReplyTo: parsed.inReplyTo,
      date: parsed.date
    },
    internalDate: options.internalDate ?? new Date('2026-12-29T10:00:00Z'),
    size: Buffer.byteLength(raw),
    headers: headerLines.length ? Buffer.from(`${headerLines.join('\r\n')}\r\n`) : undefined
  };
}

export function createFakeImap(state) {
  const client = {
    state,
    connects: 0,
    logouts: 0,
    locks: [],
    async connect() {
      this.connects += 1;
    },
    async logout() {
      this.logouts += 1;
    },
    close() {
      this.closes = (this.closes ?? 0) + 1;
    },
    getMailbox(folder) {
      if (!state.mailboxes[folder]) throw new Error(`No such mailbox: ${folder}`);
      return state.mailboxes[folder];
    },
    async getMailboxLock(folder, options) {
      const mailbox = this.getMailbox(folder);
      const highest = mailbox.messages.reduce((max, message) => Math.max(max, Number(message.uid) || 0), 0);
      this.mailbox = { uidValidity: BigInt(mailbox.uidValidity), exists: mailbox.messages.length, uidNext: highest + 1 };
      this.locks.push({ folder, options });
      return {
        release: () => {
          this.released = (this.released ?? 0) + 1;
        }
      };
    },
    async search(query, options) {
      const mailbox = this.getMailbox(this.currentFolder());
      const range = options?.uid ? query.uid : '';
      const match = /^(\d+):\*$/.exec(String(range));
      if (!match) throw new Error(`Unexpected search range: ${range}`);
      const start = Number(match[1]);
      if (!this.mailbox || this.mailbox.exists === 0) return [];
      return mailbox.messages.map((message) => message.uid).filter((uid) => uid >= start).sort((a, b) => a - b);
    },
    async *fetch(range, query, options) {
      const mailbox = this.getMailbox(this.currentFolder());
      const text = String(range);
      const span = /^(\d+):\*$/.exec(text);
      const wanted = span ? undefined : new Set(text.split(',').map(Number));
      const min = span ? Number(span[1]) : 0;
      for (const message of [...mailbox.messages].sort((a, b) => a.uid - b.uid)) {
        if (wanted ? !wanted.has(message.uid) : message.uid < min) continue;
        const payload = { uid: message.uid, envelope: message.envelope, internalDate: message.internalDate, size: message.size };
        if (query?.headers) payload.headers = message.headers;
        yield payload;
      }
    },
    async fetchOne(uid, query, options) {
      const mailbox = this.getMailbox(this.currentFolder());
      const message = mailbox.messages.find((entry) => entry.uid === Number(uid));
      if (!message) return false;
      return { uid: message.uid, source: message.raw };
    },
    currentFolder() {
      return this.currentFolderName;
    }
  };
  const originalLock = client.getMailboxLock.bind(client);
  client.getMailboxLock = async function getMailboxLock(folder, options) {
    this.currentFolderName = folder;
    return originalLock(folder, options);
  };
  return client;
}

export function createFakeSource(config, options = {}) {
  const stateMap = new Map();
  const triggers = [];
  const health = [];
  const source = {
    ready: Promise.resolve(),
    configured: () => options.configured ?? true,
    config: () => (Object.hasOwn(options, 'currentConfig') ? options.currentConfig : config),
    state: {
      get: (key) => stateMap.get(key),
      set: (key, value) => {
        if (value === undefined) stateMap.delete(key);
        else stateMap.set(key, value);
      },
      keys: () => [...stateMap.keys()]
    },
    receive: async (trigger) => {
      if (options.receiveError) throw options.receiveError;
      triggers.push(trigger);
      return 'stored';
    },
    report: (entry, value) => health.push({ entry, ...value }),
    triggers,
    health,
    stateMap
  };
  return source;
}

export function simpleConfig(overrides = {}) {
  return {
    account: 'demo',
    folders: [{ folder: 'INBOX' }],
    recipients: [{ address: 'agent@example.com' }],
    fromAllowlist: [{ address: 'alice@example.com' }],
    botAllowlist: [],
    agentId: 'agent-a',
    tagPrefix: 'sa',
    threadMode: 'topic',
    pollSeconds: 30,
    maxFetchPerPoll: 20,
    maxBodyBytes: 262144,
    maxInboundMessageBytes: 5242880,
    backfillExisting: true,
    ...overrides
  };
}

export function simpleAccount(overrides = {}) {
  return {
    id: 'demo',
    address: 'bot@example.com',
    fromName: '',
    imapHost: 'imap.example.com',
    imapPort: 993,
    imapSecure: true,
    smtpHost: 'smtp.example.com',
    smtpPort: 465,
    smtpSecure: true,
    passwordEnv: 'TEST_MAIL_PASSWORD',
    passwordFile: '',
    timeoutMs: 5000,
    ...overrides
  };
}

export function rawMail({ from, to = 'agent@example.com', cc, subject = 'Hello', messageId, inReplyTo, references, agent, topic, body = 'Body', extraHeaders = [] }) {
  const headers = [`From: ${from}`, `To: ${to}`];
  if (cc) headers.push(`Cc: ${cc}`);
  headers.push(`Subject: ${subject}`);
  if (messageId) headers.push(`Message-ID: ${messageId}`);
  if (inReplyTo) headers.push(`In-Reply-To: ${inReplyTo}`);
  if (references) headers.push(`References: ${references}`);
  if (agent) headers.push(`X-SA-Agent: ${agent}`);
  if (topic) headers.push(`X-SA-Topic: ${topic}`);
  headers.push(...extraHeaders);
  headers.push('Date: Mon, 29 Dec 2026 10:00:00 +0000');
  headers.push('MIME-Version: 1.0');
  headers.push('Content-Type: text/plain; charset=utf-8');
  return `${headers.join('\r\n')}\r\n\r\n${body}`;
}
