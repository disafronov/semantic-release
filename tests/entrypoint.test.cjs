const assert = require('node:assert/strict');
const { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { createRequire } = require('node:module');
const { spawnSync } = require('node:child_process');
const { test } = require('node:test');

const root = path.resolve(__dirname, '..');
const wrapper = path.join(root, 'fallback-runner.mjs');
const message = 'No local semantic-release configuration found, using default';
// Resolve the loader from semantic-release, including if npm stops hoisting it.
const releaseRequire = createRequire(require.resolve('semantic-release'));
const { getDefaultSearchPlaces } = releaseRequire('cosmiconfig/dist/defaults.js');
const { cosmiconfig } = releaseRequire('cosmiconfig');
const searchPlaces = getDefaultSearchPlaces('release');

function fixture(t, files = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), 'release-entrypoint-'));
  const cwd = path.join(dir, 'project');
  const bin = path.join(dir, 'bin');
  const capture = path.join(dir, 'capture.json');
  mkdirSync(cwd);
  mkdirSync(bin);
  t.after(() => {
    rmSync(dir, { recursive: true, force: true });
  });
  for (const [name, content] of Object.entries(files)) {
    const target = path.join(cwd, name);
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, content);
  }
  writeFileSync(path.join(bin, 'git'), '#!/bin/sh\nexit "${GIT_STATUS:-0}"\n', { mode: 0o755 });
  // Stub only upstream CLI. The wrapper and its config selection run for real.
  writeFileSync(path.join(bin, 'semantic-release'), `#!${process.execPath}
const fs = require('node:fs');
const candidate = '.releaserc';
const config = fs.existsSync(candidate) && fs.statSync(candidate).isFile()
  ? JSON.parse(fs.readFileSync(candidate, 'utf8')) : null;
fs.writeFileSync(process.env.CAPTURE, JSON.stringify({
  runner: 'semantic-release', fallback: Boolean(config?.plugins?.length), config,
  args: process.argv.slice(2), nodePath: process.env.NODE_PATH,
}));
process.exit(Number(process.env.RELEASE_STATUS || 0));
`, { mode: 0o755 });
  return {
    cwd,
    run(args = [], overrides = {}) {
      const env = { ...process.env, PATH: `${bin}:${process.env.PATH}`, CAPTURE: capture,
        NODE_PATH: '/opt/semantic-release/node_modules' };
      Object.assign(env, overrides);
      const result = spawnSync(process.execPath, [wrapper, ...args], { cwd, env, encoding: 'utf8' });
      return { ...result, invocation: result.status === Number(env.RELEASE_STATUS || 0)
        ? JSON.parse(readFileSync(capture, 'utf8')) : undefined };
    },
  };
}

function assertInvocation(result, args, fallback) {
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(result.invocation.args, args);
  assert.equal(result.invocation.runner, 'semantic-release');
  assert.equal(result.invocation.fallback, fallback);
  assert.equal(result.stdout, fallback ? `${message}\n` : '');
  assert.equal(result.stderr, '');
  assert.equal(result.invocation.nodePath, '/opt/semantic-release/node_modules');
  return result.invocation;
}

// Inspect the policy actually handed to the upstream CLI, not only the args.
function hasMaintenancePolicy(config) {
  if (!config) return false;
  const analyzer = config.plugins?.find(([name]) => name === '@semantic-release/commit-analyzer')?.[1];
  const notes = config.plugins?.find(([name]) => name === '@semantic-release/release-notes-generator')?.[1];
  return Boolean(
    analyzer?.releaseRules?.some((rule) => rule.scope === 'deps') ||
    notes?.presetConfig?.types?.some((type) => type.section === 'Dependency Updates')
  );
}

// The expected list comes from the installed upstream loader: dependency updates
// that introduce another search place must also be handled by the wrapper.
for (const name of searchPlaces.filter((name) => name !== 'package.json')) {
  test(`local configuration: ${name}`, async (t) => {
    const extension = path.extname(name);
    const content = ['.js', '.cjs'].includes(extension) ? 'module.exports = {plugins: []};'
      : ['.mjs', '.ts'].includes(extension) ? 'export default {plugins: []};'
      : '{"plugins": []}';
    const f = fixture(t, { [name]: content });
    assertInvocation(f.run(['--dry-run']), ['--dry-run'], false);
    // TypeScript needs an optional dependency not installed in the image.
    if (extension !== '.ts') {
      const found = await cosmiconfig('release', { searchStrategy: 'none' }).search(f.cwd);
      assert.equal(found.filepath, path.join(f.cwd, name));
      assert.deepEqual(found.config, { plugins: [] });
    }
  });
}

for (const [label, pkg, fallback] of [
  ['release object', { release: { plugins: [] } }, false],
  ['empty release object', { release: {} }, false],
  ['false release value', { release: false }, false],
  ['empty release string', { release: '' }, false],
  ['zero release value', { release: 0 }, false],
  ['null release value', { release: null }, true],
  ['no release field', { name: 'fixture' }, true],
  ['npm release script', { scripts: { release: 'semantic-release' } }, true],
  ['nested release property', { metadata: { release: {} } }, true],
  ['release word in string', { description: 'release' }, true],
]) {
  test(`package.json: ${label}`, async (t) => {
    const f = fixture(t, { 'package.json': JSON.stringify(pkg) });
    assertInvocation(f.run(), [], fallback);
    const found = await cosmiconfig('release', { searchStrategy: 'none' }).search(f.cwd);
    assert.equal(found === null, fallback);
  });
}

test('fallback preserves every argument and leaves a read-only project untouched', (t) => {
  const f = fixture(t, { 'README.md': 'fixture\n' });
  const args = ['--dry-run', '--tag-format', 'release ${version} *', '--extends', './custom config.cjs', '', '--', 'literal'];
  assertInvocation(f.run(args), args, true);
  assert.deepEqual(readdirSync(f.cwd), ['README.md']);
  assert.equal(readFileSync(path.join(f.cwd, 'README.md'), 'utf8'), 'fixture\n');
});

test('local configuration preserves explicit extends and original contents', (t) => {
  const content = 'module.exports = {extends: "./shared.cjs"};\n';
  const f = fixture(t, { '.releaserc.cjs': content });
  const args = ['--extends', './cli config.cjs', '--dry-run', ''];
  assertInvocation(f.run(args), args, false);
  assert.equal(readFileSync(path.join(f.cwd, '.releaserc.cjs'), 'utf8'), content);
});

test('an unrelated package.json does not hide a local config', (t) => {
  const f = fixture(t, { 'package.json': '{"scripts":{"release":"echo release"}}', 'release.config.mjs': 'export default {};' });
  assertInvocation(f.run(), [], false);
});

test('a directory named like a config is not a config file', (t) => {
  const f = fixture(t);
  mkdirSync(path.join(f.cwd, '.releaserc.cjs'));
  assertInvocation(f.run(), [], true);
});

test('malformed package.json reports a parsing error instead of guessing its config', (t) => {
  const f = fixture(t, { 'package.json': '{"release":' });
  const result = f.run();
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /SyntaxError/);
  assert.equal(result.invocation, undefined);
});

test('forwards NODE_PATH and propagates semantic-release exit status', (t) => {
  const f = fixture(t);
  const result = f.run([], { NODE_PATH: '/custom modules:/another', RELEASE_STATUS: '23' });
  assert.equal(result.status, 23);
  assert.equal(result.invocation.nodePath, '/custom modules:/another');
});

test('fallback without version manifests does not require a Git committer identity', (t) => {
  const f = fixture(t);
  assertInvocation(f.run([], { GIT_STATUS: '17' }), [], true);
});

test('failure resolving the fallback Git identity stops the runner when version files require a commit', (t) => {
  const f = fixture(t, { 'package.json': '{"name":"fixture","version":"1.0.0"}', 'package-lock.json': '{}' });
  const result = f.run([], { GIT_STATUS: '17' });
  assert.notEqual(result.status, 0);
  assert.equal(result.invocation, undefined);
  assert.equal(result.stdout, message + '\n');
  assert.match(result.stderr, /git var|Command failed/);
});

test('fallback only consumes its own CLI flags and forwards upstream args unchanged', (t) => {
  const f = fixture(t);
  const args = ['--tag-format', 'release ${version} *', '--plugins', 'one,two', '--', 'literal'];
  assertInvocation(f.run(args), args, true);
  assert.deepEqual(readdirSync(f.cwd), []);
});

test('normal release forwards validation-only flag names verbatim', (t) => {
  const f = fixture(t);
  const args = ['--base-branch', 'main', '--diff-output', 'artifact.diff', '--dry-run'];
  assertInvocation(f.run(args), args, true);
});

test('double dash prevents validator dispatch and preserves all upstream arguments', (t) => {
  const f = fixture(t);
  const args = ['--dry-run', '--', '--validate', '--base-branch', 'rc', '--debug'];
  assertInvocation(f.run(args), args, true);
});

test('maintenance mode is consumed by the wrapper and remaining arguments are forwarded', (t) => {
  const f = fixture(t);
  const invocation = assertInvocation(f.run(['--maintenance', '--dry-run'], { GITHUB_REF: 'refs/heads/main' }), ['--dry-run'], true);
  assert.equal(hasMaintenancePolicy(invocation.config), true);
});

test('maintenance after -- is forwarded to semantic-release unchanged', (t) => {
  const f = fixture(t);
  const args = ['--dry-run', '--', '--maintenance'];
  const invocation = assertInvocation(f.run(args, { GITHUB_REF: 'refs/heads/main' }), args, true);
  assert.equal(hasMaintenancePolicy(invocation.config), false);
});

test('external maintenance variable does not enable the policy on main', (t) => {
  const f = fixture(t);
  const invocation = assertInvocation(f.run([], { GITHUB_REF: 'refs/heads/main', SEMANTIC_RELEASE_MAINTENANCE: 'true' }), [], true);
  assert.equal(hasMaintenancePolicy(invocation.config), false);
});

test('external maintenance variable does not enable the policy on rc', (t) => {
  const f = fixture(t);
  const invocation = assertInvocation(f.run([], { GITHUB_REF: 'refs/heads/rc', SEMANTIC_RELEASE_MAINTENANCE: 'true' }), [], true);
  assert.equal(hasMaintenancePolicy(invocation.config), false);
});

test('external maintenance variable does not inject policy into a local configuration', (t) => {
  const f = fixture(t, { '.releaserc.cjs': 'module.exports = { plugins: [] };\n' });
  const invocation = assertInvocation(f.run([], { GITHUB_REF: 'refs/heads/main', SEMANTIC_RELEASE_MAINTENANCE: 'true' }), [], false);
  assert.equal(invocation.config, null);
});

test('maintenance rejects non-main branches before invoking semantic-release', (t) => {
  const f = fixture(t);
  const result = f.run(['--maintenance'], { GITHUB_REF: 'refs/heads/rc' });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /--maintenance is supported only on release branches/);
  assert.equal(result.invocation, undefined);
});

test('maintenance rejects local release configuration instead of overriding it', (t) => {
  const f = fixture(t, { '.releaserc.cjs': 'module.exports = { plugins: [] };\n' });
  const result = f.run(['--maintenance'], { GITHUB_REF: 'refs/heads/main' });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /--maintenance requires the bundled default release policy/);
  assert.equal(result.invocation, undefined);
});

test('maintenance and validation are independent modes that cannot be combined', (t) => {
  const f = fixture(t);
  const result = f.run(['--validate', '--maintenance', '--base-branch', 'main']);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /--validate and --maintenance are independent modes and cannot be combined/);
  assert.equal(result.invocation, undefined);
});

test('the -- separator keeps --maintenance out of the wrapper mode check', (t) => {
  const f = fixture(t);
  const result = f.run(['--validate', '--base-branch', 'main', '--', '--maintenance']);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Validation accepts only/);
  assert.doesNotMatch(result.stderr, /cannot be combined/);
});

test('validation rejects incomplete local arguments before release invocation', (t) => {
  const f = fixture(t);
  for (const args of [
    ['--validate'],
    ['--validate', '--base-branch'],
    ['--validate', '--base-branch', 'main', '--diff-output'],
    ['--validate', '--base-branch=other'],
  ]) {
    const result = f.run(args);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /Usage:|Missing value for/);
    assert.equal(result.invocation, undefined);
  }
});
