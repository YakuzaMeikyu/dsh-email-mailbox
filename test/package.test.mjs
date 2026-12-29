import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('package manifest and cordis patch describe a publishable DSH bundle', async () => {
  const manifest = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));
  assert.equal(manifest.name, '@yakuzaryo/dsh-email-mailbox');
  assert.equal(manifest.version, '0.1.0');
  assert.equal(Object.hasOwn(manifest, 'private'), false);
  assert.equal(manifest.publishConfig.access, 'public');
  assert.equal(manifest.publishConfig.registry, 'https://registry.npmjs.org');
  assert.equal(manifest.dsh.bundle.patch, './cordis.patch.yml');
  assert.equal(manifest.main, 'index.js');
  assert.equal(manifest.exports['.'], './index.js');
  assert.equal(manifest.license, 'MIT');
  assert.match(manifest.repository.url, /github\.com\/YakuzaMeikyu\/dsh-email-mailbox/);
  assert.ok(manifest.files.includes('index.js'));
  assert.ok(manifest.files.includes('lib'));
  assert.ok(manifest.files.includes('docs'));
  assert.ok(manifest.files.includes('cordis.patch.yml'));
  assert.ok(manifest.files.includes('README.md'));
  assert.ok(manifest.files.includes('LICENSE'));
  assert.match(manifest.engines.dsh, />=0\.3\.0-rc\.4/);
  const patch = await readFile(path.join(root, 'cordis.patch.yml'), 'utf8');
  assert.match(patch, /id: dsh-email-mailbox/);
  assert.match(patch, /name: '@yakuzaryo\/dsh-email-mailbox'/);
});

test('npm pack contains the runtime bundle and excludes repository development files', async () => {
  const manifest = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));
  const output = execFileSync('npm', ['pack', '--dry-run', '--json', '--ignore-scripts'], {
    cwd: root,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe']
  });
  const packed = JSON.parse(output)[0];
  assert.equal(packed.name, manifest.name);
  assert.equal(packed.version, manifest.version);
  assert.equal(packed.filename, 'yakuzaryo-dsh-email-mailbox-0.1.0.tgz');
  const files = new Set(packed.files.map((file) => file.path));
  for (const required of [
    'package.json',
    'index.js',
    'lib/config.js',
    'lib/errors.js',
    'lib/mailbox.js',
    'lib/message.js',
    'lib/source.js',
    'lib/tools.js',
    'cordis.patch.yml',
    'docs/development.md',
    'docs/superagent.md',
    'README.md',
    'LICENSE'
  ]) {
    assert.ok(files.has(required), '缺少打包文件: ' + required);
  }
  for (const prefix of ['test/', 'scripts/', '.github/', '.task/', '.agents/', 'node_modules/', 'state-machine-evidence/']) {
    assert.equal([...files].some((file) => file.startsWith(prefix)), false, '不应打包开发目录: ' + prefix);
  }
});

test('GitHub Actions workflows install the latest DSH release instead of a pinned version', async () => {
  for (const workflowName of ['ci.yml', 'publish.yml']) {
    const workflow = await readFile(path.join(root, '.github', 'workflows', workflowName), 'utf8');
    const dshSpecs = [...workflow.matchAll(/@deepseek-ai\/dsh@([^\s]+)/g)].map((match) => match[1]);
    assert.deepEqual(dshSpecs, ['latest'], workflowName + ' 应安装 @deepseek-ai/dsh@latest');
  }
});
