import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const frameworkName = '@yakuzaryo/project-framework-kit';
const frameworkRoot = path.join(root, 'node_modules', '@yakuzaryo', 'project-framework-kit');

async function readJson(file) {
  return JSON.parse(await readFile(file, 'utf8'));
}

test('project-framework-kit is a pinned dev dependency wired into npm scripts', async () => {
  const manifest = await readJson(path.join(root, 'package.json'));
  const pinned = manifest.devDependencies[frameworkName];
  assert.match(pinned, /^\d+\.\d+\.\d+$/);
  assert.equal(manifest.scripts.lint, 'pfk lint');
  assert.equal(manifest.scripts['state-machine'], 'pfk state-machine');
  assert.equal(manifest.scripts.verify, 'pfk verify');
  const installed = await readJson(path.join(frameworkRoot, 'package.json'));
  assert.equal(installed.version, pinned);
});

test('local pfk CLI runs from the installed dev dependency', async () => {
  const manifest = await readJson(path.join(root, 'package.json'));
  const cli = path.join(frameworkRoot, 'dist', 'cli.js');
  const output = execFileSync(process.execPath, [cli, 'version', '--json'], { cwd: root, encoding: 'utf8' });
  const version = JSON.parse(output);
  assert.equal(version.product, 'project-framework-kit');
  assert.equal(version.version, manifest.devDependencies[frameworkName]);
});

test('repository skills match the installed project-framework-kit skills', async () => {
  const sourceDir = path.join(frameworkRoot, '.agents', 'skills');
  const targetDir = path.join(root, '.agents', 'skills');
  const skills = (await readdir(sourceDir)).sort();
  assert.deepEqual(skills, ['no-comment-lint', 'state-machine-evidence', 'ui-evidence', 'verify']);
  for (const skill of skills) {
    const expected = await readFile(path.join(sourceDir, skill, 'SKILL.md'), 'utf8');
    const actual = await readFile(path.join(targetDir, skill, 'SKILL.md'), 'utf8');
    assert.equal(actual, expected, '.agents/skills/' + skill + '/SKILL.md 应与已安装 pfk 的内置 skill 一致');
  }
});

test('framework instructions, PR template, verify config and ignore rules are integrated', async () => {
  const agents = await readFile(path.join(root, 'AGENTS.md'), 'utf8');
  for (const marker of ['pfk verify', 'pfk lint', 'pfk state-machine', 'pfk evidence', 'verdict=pass', '.agents/skills/']) {
    assert.ok(agents.includes(marker), 'AGENTS.md 应包含框架规则: ' + marker);
  }
  const expectedPrTemplate = await readFile(path.join(frameworkRoot, 'templates', 'PULL_REQUEST_TEMPLATE.md'), 'utf8');
  const actualPrTemplate = await readFile(path.join(root, '.github', 'PULL_REQUEST_TEMPLATE.md'), 'utf8');
  assert.equal(actualPrTemplate, expectedPrTemplate, 'PR 模板应与已安装 pfk 的模板一致');
  const config = await readJson(path.join(root, 'verify.config.json'));
  assert.equal(config.schemaVersion, 1);
  const feature = config.features.mailbox;
  assert.ok(feature, 'verify.config.json 应声明 mailbox feature');
  assert.ok(feature.finishCondition.length > 0);
  assert.ok(feature.checks.length >= 3);
  assert.equal(new Set(feature.checks.map((check) => check.name)).size, feature.checks.length);
  for (const command of ['npm test', 'npm run lint']) {
    assert.ok(feature.checks.some((check) => check.run === command), 'mailbox feature 应包含检查: ' + command);
  }
  assert.ok(feature.artifacts.length > 0);
  const ignore = await readFile(path.join(root, '.gitignore'), 'utf8');
  for (const pattern of [
    'state-machine-evidence/acceptance/**/*.png',
    'state-machine-evidence/acceptance/**/*.svg',
    'state-machine-evidence/acceptance/**/index.html',
    'docs/evidence/**/*.png'
  ]) {
    assert.ok(ignore.includes(pattern), '.gitignore 应忽略证据产物: ' + pattern);
  }
});
