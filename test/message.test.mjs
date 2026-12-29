import test from 'node:test';
import assert from 'node:assert/strict';
import {
  extractTags,
  htmlToText,
  normalizeMessageId,
  parseRawMessage,
  parseSubjectTags,
  replySubject,
  splitReferences,
  threadIdFor,
  trimQuotedText,
  truncateUtf8,
  triggerIdForMessageId
} from '../lib/message.js';

test('message ids normalize deterministically', () => {
  assert.equal(normalizeMessageId('  <ABC@Example.COM> '), '<abc@example.com>');
  assert.equal(normalizeMessageId('abc@example.com'), '<abc@example.com>');
  assert.equal(normalizeMessageId(''), '');
  assert.equal(normalizeMessageId(null), '');
  assert.equal(triggerIdForMessageId('<a@b>'), triggerIdForMessageId('<a@b>'));
  assert.notEqual(triggerIdForMessageId('<a@b>'), triggerIdForMessageId('<c@d>'));
});

test('subject tags route topic and agent and strip from clean subject', () => {
  assert.deepEqual(parseSubjectTags('[sa:debug-mesh] [sa-to:agent-a] Check queue', 'sa'), {
    topic: 'debug-mesh',
    agentId: 'agent-a',
    cleanSubject: 'Check queue'
  });
  assert.deepEqual(parseSubjectTags('Hello [x:one]', 'sa'), { topic: '', agentId: '', cleanSubject: 'Hello [x:one]' });
  const tags = extractTags({ subject: 'Plain', headerTopic: 'Header Topic', headerAgent: 'agent-x' }, 'sa');
  assert.deepEqual(tags, { topic: 'Header-Topic', agentId: 'agent-x', cleanSubject: 'Plain' });
});

test('quoted history and signature separators are trimmed', () => {
  const input = 'First line\n\nSecond line\n> old quoted\n> more old\n\n-- \nSignature';
  assert.equal(trimQuotedText(input), 'First line\n\nSecond line');
  assert.equal(trimQuotedText('Latest\nOn Mon, Alice wrote:\nold'), 'Latest');
  assert.equal(trimQuotedText('Latest\n在 2026年12月29日 写道：\nold'), 'Latest');
});

test('html fallback strips markup and scripts', () => {
  const html = '<html><head><style>.x{}</style></head><body><p>Hello&nbsp;<b>world</b></p><script>alert(1)</script><div>Second &amp; last</div></body></html>';
  assert.equal(htmlToText(html), 'Hello world\nSecond & last');
});

test('utf8 truncation stays within the byte limit', () => {
  const short = truncateUtf8('hello', 10);
  assert.deepEqual(short, { text: 'hello', truncated: false });
  const long = truncateUtf8('你好世界', 7);
  assert.equal(long.truncated, true);
  assert.ok(Buffer.byteLength(long.text, 'utf8') <= 7);
  assert.equal(long.text, '你好');
});

test('reference chains split into normalized ids', () => {
  assert.deepEqual(splitReferences('<a@b> <c@d>'), ['<a@b>', '<c@d>']);
  assert.deepEqual(splitReferences(['<a@b>', '<a@b> <c@d>']), ['<a@b>', '<c@d>']);
});

test('thread mapping supports channel, topic and conversation modes', () => {
  const message = { messageId: '<root@example.com>', inReplyTo: '', references: [] };
  assert.equal(threadIdFor({ mode: 'channel', accountId: 'a', folder: 'INBOX', message }), 'channel:a:INBOX');
  assert.equal(threadIdFor({ mode: 'topic', accountId: 'a', folder: 'INBOX', topic: 'mesh', message }), 'topic:a:mesh');
  const conversation = threadIdFor({ mode: 'topic', accountId: 'a', folder: 'INBOX', topic: '', message });
  assert.match(conversation, /^conversation:a:[0-9a-f]{16}$/);
  assert.equal(threadIdFor({ mode: 'conversation', accountId: 'a', folder: 'INBOX', message: { ...message, references: ['<older@example.com>', '<root@example.com>'] } }), threadIdFor({ mode: 'conversation', accountId: 'a', folder: 'INBOX', message: { messageId: '<older@example.com>' } }));
});

test('automated, list and bounce headers are detected', async () => {
  const make = (extra) => ['From: alice@example.com', 'To: bot@example.com', 'Subject: Auto', 'Message-ID: <auto@example.com>', ...extra, '', 'Body'].join('\r\n');
  assert.equal((await parseRawMessage(Buffer.from(make(['Auto-Submitted: auto-replied'])), { maxBodyBytes: 1024 })).automatedReason, 'auto-submitted');
  assert.equal((await parseRawMessage(Buffer.from(make(['Precedence: bulk'])), { maxBodyBytes: 1024 })).automatedReason, 'precedence:bulk');
  assert.equal((await parseRawMessage(Buffer.from(make(['X-Autoreply: yes'])), { maxBodyBytes: 1024 })).automatedReason, 'auto-reply');
  assert.equal((await parseRawMessage(Buffer.from(make(['List-Id: <list.example.com>'])), { maxBodyBytes: 1024 })).automatedReason, 'mailing-list');
  assert.equal((await parseRawMessage(Buffer.from(make(['X-Failed-Recipients: alice@example.com'])), { maxBodyBytes: 1024 })).automatedReason, 'bounce');
  assert.equal((await parseRawMessage(Buffer.from(make(['Content-Type: multipart/report; report-type=delivery-status; boundary=abc'])), { maxBodyBytes: 1024 })).automatedReason, 'delivery-report');
  assert.equal((await parseRawMessage(Buffer.from(make(['Auto-Submitted: no'])), { maxBodyBytes: 1024 })).automatedReason, '');
});

test('raw mime parsing prefers text, falls back to html and reads tags', async () => {
  const textRaw = [
    'From: Alice <Alice@Example.com>',
    'To: bot@example.com, Other <other@example.com>',
    'Cc: cc@example.com',
    'Subject: [sa:mesh] Hello',
    'Message-ID: <M1@Example.com>',
    'In-Reply-To: <parent@example.com>',
    'References: <root@example.com> <parent@example.com>',
    'X-SA-Agent: peer-a',
    'Date: Mon, 29 Dec 2026 10:00:00 +0000',
    '',
    'Body line',
    '> quoted line',
    '',
    '-- ',
    'signature'
  ].join('\r\n');
  const parsed = await parseRawMessage(Buffer.from(textRaw), { maxBodyBytes: 1024 });
  assert.equal(parsed.messageId, '<m1@example.com>');
  assert.equal(parsed.inReplyTo, '<parent@example.com>');
  assert.deepEqual(parsed.references, ['<root@example.com>', '<parent@example.com>']);
  assert.equal(parsed.from, 'alice@example.com');
  assert.equal(parsed.fromName, 'Alice');
  assert.deepEqual(parsed.to, ['bot@example.com', 'other@example.com']);
  assert.deepEqual(parsed.cc, ['cc@example.com']);
  assert.equal(parsed.subject, '[sa:mesh] Hello');
  assert.equal(parsed.text, 'Body line');
  assert.equal(parsed.headerSenderAgent, 'peer-a');
  assert.equal(parsed.attachmentCount, 0);

  const htmlRaw = [
    'From: bob@example.com',
    'Subject: HTML only',
    'Message-ID: <m2@example.com>',
    'Content-Type: text/html; charset=utf-8',
    '',
    '<p>Hello <strong>HTML</strong></p><p>Line two</p>'
  ].join('\r\n');
  const parsedHtml = await parseRawMessage(Buffer.from(htmlRaw), { maxBodyBytes: 1024 });
  assert.equal(parsedHtml.text, 'Hello HTML\n\nLine two');
  assert.equal(replySubject(parsedHtml.subject), 'Re: HTML only');
  assert.equal(replySubject('Re: already'), 'Re: already');
});
