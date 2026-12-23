const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { prepare, render } = require("../debian-changelog.cjs");
const control = "Source: example-package\nMaintainer: Example <dev@example.org>\n\nPackage: example-package\n";
test("renders stable and RC versions with valid Debian metadata", () => {
  const date = new Date("2026-12-23T12:00:00Z");
  for (const [version, expected] of [["1.2.3", "1.2.3"], ["1.2.3-rc.1", "1.2.3~rc.1"]]) {
    const result = render(control, version, "### Features\n\n* add feature", date);
    assert.equal(result, "example-package (" + expected + ") unstable; urgency=medium\n\n  * Features\n  * add feature\n\n -- Example <dev@example.org>  Wed, 23 Dec 2026 12:00:00 +0000\n");
    assert.equal(execFileSync("dpkg-parsechangelog", ["-l-", "-SVersion"], { input: result, encoding: "utf8" }).trim(), expected);
  }
});
test("creates changelog and prepends a new entry preserving history", t => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "debian-release-"));
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  fs.mkdirSync(path.join(cwd, "debian"));
  fs.writeFileSync(path.join(cwd, "debian/control"), control);
  const target = path.join(cwd, "debian/changelog");
  prepare({}, { cwd, nextRelease: { version: "1.0.0-rc.1", notes: "* initial" } });
  const previous = fs.readFileSync(target, "utf8");
  prepare({}, { cwd, nextRelease: { version: "1.0.0", notes: "* stable" } });
  const result = fs.readFileSync(target, "utf8");
  assert.ok(result.startsWith("example-package (1.0.0)"));
  assert.ok(result.endsWith("\n" + previous));
});
