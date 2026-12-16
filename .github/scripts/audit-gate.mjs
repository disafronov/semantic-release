#!/usr/bin/env node
/**
 * Audit gate for npm dependency advisories.
 *
 * `npm audit` also reports advisories inside the npm CLI that
 * @semantic-release/npm depends on. The npm CLI ships its own dependency
 * tree as bundled dependencies, so `overrides` cannot replace them
 * (https://github.com/npm/cli/issues/9062) and only an npm release can fix
 * them (https://github.com/npm/cli/issues/10299). Those vendor findings are
 * reported but do not fail the gate; every finding outside that bundle is
 * still gated by severity.
 */
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";

const SEVERITIES = ["info", "low", "moderate", "high", "critical"];

/** Root of the npm CLI vendor bundle in the installed dependency tree. */
export const NPM_CLI_BUNDLE = "node_modules/npm";

/**
 * Tell whether an audit node path belongs to the npm CLI or its bundle.
 *
 * @param {string} nodePath Path as reported by `npm audit --json`.
 * @returns {boolean} True for `node_modules/npm` and its descendants.
 */
export function isNpmCliBundlePath(nodePath) {
  return nodePath === NPM_CLI_BUNDLE || nodePath.startsWith(`${NPM_CLI_BUNDLE}/`);
}

/**
 * Split an audit report into actionable and vendor-bundled findings.
 *
 * A finding blocks unless every node it is reported for lives inside the
 * npm CLI bundle; a mixed or empty node list stays conservative and blocks.
 *
 * @param {object} auditReport Parsed `npm audit --json` output.
 * @param {string} minimumSeverity Lowest severity that blocks.
 * @returns {{blocking: object[], ignored: object[]}} Classified findings.
 */
export function classifyFindings(auditReport, minimumSeverity = "high") {
  const threshold = SEVERITIES.indexOf(minimumSeverity);
  if (threshold === -1) {
    throw new Error(`Unknown severity: ${minimumSeverity} (expected one of ${SEVERITIES.join(", ")})`);
  }
  const blocking = [];
  const ignored = [];
  for (const [name, vulnerability] of Object.entries(auditReport.vulnerabilities ?? {})) {
    if (SEVERITIES.indexOf(vulnerability.severity) < threshold) continue;
    const nodes = vulnerability.nodes ?? [];
    const finding = { name, severity: vulnerability.severity, nodes };
    if (nodes.length > 0 && nodes.every(isNpmCliBundlePath)) {
      ignored.push(finding);
    } else {
      blocking.push(finding);
    }
  }
  return { blocking, ignored };
}

const format = (finding) => `${finding.severity} ${finding.name}`;

/**
 * Run the gate against the npm CLI's audit report.
 *
 * @param {string[]} argv CLI arguments (`--audit-level=<severity>`).
 * @returns {number} Process exit status.
 */
function main(argv) {
  const levelArgument = argv.find((argument) => argument.startsWith("--audit-level="));
  const minimumSeverity = levelArgument ? levelArgument.slice("--audit-level=".length) : "high";
  const audit = spawnSync("npm", ["audit", "--json"], { encoding: "utf8" });
  let auditReport;
  try {
    auditReport = JSON.parse(audit.stdout);
  } catch {
    process.stderr.write(`audit gate: could not read npm audit output\n${audit.stderr ?? ""}`);
    return 2;
  }
  if (!auditReport.vulnerabilities) {
    process.stderr.write(`audit gate: npm audit did not return a report\n${audit.stderr ?? ""}`);
    return 2;
  }
  const { blocking, ignored } = classifyFindings(auditReport, minimumSeverity);
  if (ignored.length > 0) {
    process.stdout.write(
      `audit gate (${minimumSeverity}): ignored ${ignored.map(format).join(", ")} from the npm CLI ` +
      `bundle (${NPM_CLI_BUNDLE}); bundled dependencies are fixed only by npm releases\n`,
    );
  }
  if (blocking.length > 0) {
    process.stderr.write(
      `audit gate (${minimumSeverity}): blocking findings outside the npm CLI bundle:\n` +
      blocking.map((finding) => `  ${format(finding)} (${finding.nodes.join(", ") || "no nodes"})\n`).join(""),
    );
    return 1;
  }
  process.stdout.write(`audit gate (${minimumSeverity}): no actionable findings\n`);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main(process.argv.slice(2));
}
