const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { mkdtempSync, writeFileSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { test } = require('node:test');

const root = path.resolve(__dirname, '..');
const gate = path.join(root, '.github', 'scripts', 'audit-gate.mjs');

// The audit report shape produced by `npm audit --json`.
function report(vulnerabilities) {
  return { auditReportVersion: 2, vulnerabilities, metadata: {} };
}

function finding(severity, nodes) {
  return { severity, isDirect: false, via: [], effects: [], range: '*', nodes };
}

const load = () => import(gate);

test('npm CLI bundle paths are recognized without matching sibling prefixes', async () => {
  const { isNpmCliBundlePath } = await load();
  assert.equal(isNpmCliBundlePath('node_modules/npm'), true);
  assert.equal(isNpmCliBundlePath('node_modules/npm/node_modules/tar'), true);
  assert.equal(isNpmCliBundlePath('node_modules/npm-other/tar'), false);
  assert.equal(isNpmCliBundlePath('node_modules/tar'), false);
});

test('findings confined to the npm CLI bundle do not block the gate', async () => {
  const { classifyFindings } = await load();
  const result = classifyFindings(report({
    npm: finding('high', ['node_modules/npm']),
    tar: finding('high', ['node_modules/npm/node_modules/tar']),
    minimatch: finding('moderate', ['node_modules/npm/node_modules/minimatch']),
  }), 'high');
  assert.deepEqual(result.blocking, []);
  assert.deepEqual(result.ignored.map(({ name }) => name).sort(), ['npm', 'tar']);
});

test('findings outside the npm CLI bundle block the gate', async () => {
  const { classifyFindings } = await load();
  const result = classifyFindings(report({
    semver: finding('high', ['node_modules/semver']),
  }), 'high');
  assert.deepEqual(result.blocking.map(({ name, severity }) => `${severity} ${name}`), ['high semver']);
  assert.deepEqual(result.ignored, []);
});

test('a finding with any node outside the npm CLI bundle blocks the gate', async () => {
  const { classifyFindings } = await load();
  const result = classifyFindings(report({
    minimatch: finding('high', ['node_modules/npm/node_modules/minimatch', 'node_modules/minimatch']),
  }), 'high');
  assert.deepEqual(result.blocking.map(({ name }) => name), ['minimatch']);
});

test('the severity threshold is honored', async () => {
  const { classifyFindings } = await load();
  const data = report({ semver: finding('moderate', ['node_modules/semver']) });
  assert.deepEqual(classifyFindings(data, 'high').blocking, []);
  assert.deepEqual(classifyFindings(data, 'moderate').blocking.map(({ name }) => name), ['semver']);
});

test('a finding without nodes is treated as blocking', async () => {
  const { classifyFindings } = await load();
  const result = classifyFindings(report({ unknown: finding('high', []) }), 'high');
  assert.deepEqual(result.blocking.map(({ name }) => name), ['unknown']);
});

function fixture(t, vulnerabilities) {
  const dir = mkdtempSync(path.join(tmpdir(), 'audit-gate-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  // Stub the npm CLI: the gate must only interpret its JSON report.
  writeFileSync(path.join(dir, 'npm'), [
    '#!/bin/sh',
    `printf '%s\\n' '${JSON.stringify(report(vulnerabilities))}'`,
    'exit 1',
    '',
  ].join('\n'), { mode: 0o755 });
  return {
    run(...args) {
      return spawnSync(process.execPath, [gate, ...args], {
        env: { ...process.env, PATH: `${dir}:${process.env.PATH}` },
        encoding: 'utf8',
      });
    },
  };
}

test('gate passes when only the npm CLI bundle is reported', (t) => {
  const f = fixture(t, { tar: finding('high', ['node_modules/npm/node_modules/tar']) });
  const result = f.run('--audit-level=high');
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /ignored.*npm CLI bundle/);
});

test('gate fails when an actionable finding is reported', (t) => {
  const f = fixture(t, { semver: finding('high', ['node_modules/semver']) });
  const result = f.run('--audit-level=high');
  assert.notEqual(result.status, 0, result.stdout);
  assert.match(result.stderr, /high semver/);
});
