import { accessSync, constants, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parsePluginConfig } from '../lib/config.js';
import { createMailTools } from '../lib/tools.js';
import { buildFakeMessage, createFakeImap, rawMail } from '../test/helpers.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function findExecutable(name) {
  for (const dir of (process.env.PATH ?? '').split(path.delimiter)) {
    if (!dir) continue;
    const candidate = path.join(dir, name);
    try {
      accessSync(candidate, constants.X_OK);
      return candidate;
    } catch {
    }
  }
  throw new Error(`Cannot find ${name} on PATH`);
}

function packageRootOf(executable) {
  let current = path.dirname(realpathSync(executable));
  for (let depth = 0; depth < 8; depth += 1) {
    const manifest = path.join(current, 'package.json');
    try {
      const parsed = JSON.parse(readFileSync(manifest, 'utf8'));
      if (parsed.name === '@deepseek-ai/dsh') return current;
    } catch {
    }
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }
  throw new Error(`Cannot locate the @deepseek-ai/dsh package root from ${executable}`);
}

const dshRoot = packageRootOf(findExecutable('dsh'));
const requireFromDsh = createRequire(path.join(dshRoot, 'package.json'));
const toolsModulePath = requireFromDsh.resolve('@deepseek-ai/dsh-tools');
const cordisModulePath = requireFromDsh.resolve('@deepseek-ai/cordis');
const dshTools = await import(pathToFileURL(toolsModulePath).href);
const { Context } = await import(pathToFileURL(cordisModulePath).href);
const plugin = await import(pathToFileURL(path.join(root, 'index.js')).href);

async function waitFor(check, label) {
  const deadline = Date.now() + 3000;
  while (Date.now() < deadline) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error(`Timed out waiting for ${label}`);
}

const config = parsePluginConfig({
  accounts: [{
    id: 'demo',
    address: 'bot@example.com',
    imapHost: 'imap.example.com',
    smtpHost: 'smtp.example.com',
    passwordEnv: 'DSH_EMAIL_MAILBOX_PASSWORD'
  }]
});
const raw = rawMail({
  from: 'Alice <alice@example.com>',
  to: 'bot@example.com',
  subject: 'Contract check',
  messageId: '<contract@example.com>',
  body: 'Contract body'
});
const message = await buildFakeMessage(1, raw);
const imap = createFakeImap({ mailboxes: { INBOX: { uidValidity: 1, messages: [message] } } });
const transport = {
  async sendMail(mail) {
    return { messageId: mail.messageId, accepted: [String(mail.to)], rejected: [], response: '250 ok' };
  },
  close() {}
};
const tools = createMailTools(config, {
  env: { DSH_EMAIL_MAILBOX_PASSWORD: 'contract-test-password' },
  createImap: () => imap,
  createTransport: () => transport
});
const exec = { signal: new AbortController().signal };
const invocations = {
  mail_send: { arguments: { to: 'alice@example.com', subject: 'Hello', body: 'Body' } },
  mail_reply: { arguments: { uid: 1, body: 'Reply' } },
  mail_list: { arguments: { limit: 5 } },
  mail_read: { arguments: { uid: 1 } }
};
const lines = [];
for (const tool of tools) {
  dshTools.assertObjectJsonSchema(tool.parameters, `${tool.name}.parameters`);
  dshTools.assertSupportedJsonSchema(tool.output.schema);
  dshTools.projectToolSchema(tool, false);
  const args = invocations[tool.name].arguments;
  const argViolations = dshTools.validateJsonSchemaValue(tool.parameters, args);
  if (argViolations.length) throw new Error(`${tool.name} arguments are invalid: ${argViolations.join('; ')}`);
  const value = await tool.execute(args, exec);
  const outputViolations = dshTools.validateJsonSchemaValue(tool.output.schema, value);
  if (outputViolations.length) throw new Error(`${tool.name} output is invalid: ${outputViolations.join('; ')}`);
  const rendered = tool.output.render(args, value);
  if (!Array.isArray(rendered) || rendered.length === 0 || rendered.some((block) => block.type !== 'text' || typeof block.text !== 'string')) {
    throw new Error(`${tool.name} render did not return text content blocks`);
  }
  lines.push(`${tool.name}: ok`);
}
const ctx = new Context();
const registered = [];
ctx.plugin({
  name: 'contract-tools',
  apply(child) {
    child.provide('tools', {
      register(tool) {
        registered.push(tool.name);
        return () => {
          const index = registered.indexOf(tool.name);
          if (index >= 0) registered.splice(index, 1);
        };
      }
    });
  }
});
const pluginFiber = ctx.plugin({ name: plugin.name, inject: plugin.inject, apply: plugin.apply }, {
  accounts: [{
    id: 'demo',
    address: 'bot@example.com',
    imapHost: 'imap.example.com',
    smtpHost: 'smtp.example.com',
    passwordEnv: 'DSH_EMAIL_MAILBOX_PASSWORD'
  }]
});
await waitFor(() => registered.length === 4, 'four mail tools');
const expectedTools = ['mail_send', 'mail_reply', 'mail_list', 'mail_read'];
if (JSON.stringify([...registered].sort()) !== JSON.stringify([...expectedTools].sort())) throw new Error(`Unexpected registered tools: ${registered.join(', ')}`);
const kinds = [];
const health = [];
ctx.plugin({
  name: 'contract-orchestrator',
  apply(child) {
    child.provide('orchestrator', {
      sources: {
        register(kind) {
          kinds.push(kind.kind);
          return () => {};
        }
      },
      context(kind) {
        return {
          ready: Promise.resolve(),
          configured: () => false,
          config: () => undefined,
          state: { get: () => undefined, set: () => {} },
          receive: () => 'stored',
          report: (entry, value) => health.push({ entry, ...value })
        };
      }
    });
  }
});
await waitFor(() => kinds.length === 1, 'email SourceKind registration');
if (kinds[0] !== 'email') throw new Error(`Unexpected SourceKind: ${kinds.join(', ')}`);
await waitFor(() => health.some((item) => item.entry === 'email-mailbox' && item.state === 'paused'), 'watcher health report');
await pluginFiber.dispose();
lines.push('cordis: tools, optional orchestrator SourceKind and watcher ok');
mkdirSync(path.join(root, '.task', 'e2e'), { recursive: true });
writeFileSync(path.join(root, '.task', 'e2e', 'dsh-tools.txt'), `${lines.join('\n')}\n`);
console.log(`dsh tool contract passed (${dshRoot}): ${lines.join(', ')}`);
