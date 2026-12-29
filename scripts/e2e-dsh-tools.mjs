import { accessSync, constants, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parsePluginConfig } from '../lib/config.js';
import { createMailTools } from '../lib/tools.js';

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
const dshTools = await import(pathToFileURL(toolsModulePath).href);

const config = parsePluginConfig({
  accounts: [{
    id: 'demo',
    address: 'bot@example.com',
    imapHost: 'imap.example.com',
    smtpHost: 'smtp.example.com',
    passwordEnv: 'DSH_EMAIL_MAILBOX_PASSWORD'
  }]
});
const tools = createMailTools(config);
const samples = {
  mail_send: { to: 'alice@example.com', subject: 'Hello', body: 'Body' },
  mail_reply: { uid: 1, body: 'Reply' },
  mail_list: { limit: 5 },
  mail_read: { uid: 1 }
};
const lines = [];
for (const tool of tools) {
  dshTools.assertObjectJsonSchema(tool.parameters, `${tool.name}.parameters`);
  dshTools.assertSupportedJsonSchema(tool.output.schema);
  dshTools.projectToolSchema(tool, false);
  const violations = dshTools.validateJsonSchemaValue(tool.parameters, samples[tool.name]);
  if (violations.length) throw new Error(`${tool.name} sample arguments are invalid: ${violations.join('; ')}`);
  lines.push(`${tool.name}: ok`);
}
mkdirSync(path.join(root, '.task', 'e2e'), { recursive: true });
writeFileSync(path.join(root, '.task', 'e2e', 'dsh-tools.txt'), `${lines.join('\n')}\n`);
console.log(`dsh tool contract passed (${dshRoot}): ${lines.join(', ')}`);
