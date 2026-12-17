const fs = require("node:fs");
const { execFileSync } = require("node:child_process");

// Maintenance mode is an opt-in policy for scheduled or manual releases on
// the stable branch. The wrapper consumes its --maintenance switch and
// communicates it through this environment variable; the upstream CLI never
// receives the switch.
const maintenance = process.env.SEMANTIC_RELEASE_MAINTENANCE === "true";

// Production dependency updates from Dependabot are normally non-releasing.
// Maintenance mode turns the two production syntaxes into patch releases.
// Scope matching is exact, so deps-dev and unrelated scopes stay excluded.
const maintenanceRules = maintenance ? [
  { type: "build", scope: "deps", release: "patch" },
  { type: "chore", scope: "deps", release: "patch" },
  { type: "build", scope: "deps-dev", release: false },
  { type: "chore", scope: "deps-dev", release: false },
] : [];

// The notes generator resolves the first matching type entry. Production
// dependency commits get a visible section in maintenance mode; the generic
// hidden build/chore entries keep development updates out of the notes.
const maintenanceTypes = maintenance ? [
  { type: "build", scope: "deps", section: "Dependency Updates" },
  { type: "chore", scope: "deps", section: "Dependency Updates" },
] : [];

// The commit analyzer treats `release: false` as a candidate for the highest
// release type, so a generic non-releasing build/chore rule would cancel the
// production dependency patch above. In maintenance mode exclude the deps
// scope exactly; deps-dev and unrelated scopes remain non-releasing.
const buildChoreRules = maintenance ? [
  { type: "build", scope: "!deps", release: false },
  { type: "chore", scope: "!deps", release: false },
] : [
  { type: "build", release: false },
  { type: "chore", release: false },
];

// Only opt in when both the manifest and its lockfile are present.
const hasUv = fs.existsSync("pyproject.toml") && fs.existsSync("uv.lock");
const hasNpm = fs.existsSync("package.json") && fs.existsSync("package-lock.json");
const assets = [];
const versionPlugins = [];
if (hasUv) {
  versionPlugins.push(["@semantic-release/exec", {
    prepareCmd: 'uv version --no-sync "${nextRelease.version}"'
  }]);
  assets.push("pyproject.toml", "uv.lock");
}
if (hasNpm) {
  versionPlugins.push(["@semantic-release/npm", { npmPublish: false }]);
  assets.push("package.json", "package-lock.json");
}

const committer = assets.length ? execFileSync("git", ["var", "GIT_COMMITTER_IDENT"], {
  encoding: "utf8"
}).trim().replace(/>.*$/, ">") : null;

module.exports = {
  branches: ["main", { name: "rc", prerelease: "rc" }],
  plugins: [
    ["@semantic-release/commit-analyzer", {
      preset: "conventionalcommits",
      releaseRules: [
        { breaking: true, release: "major" },
        ...maintenanceRules,
        { type: "refactor", release: "patch" },
        { type: "feat", release: "minor" },
        { type: "fix", release: "patch" },
        { type: "perf", release: "patch" },
        { type: "revert", release: "patch" },
        { type: "docs", release: false },
        { type: "style", release: false },
        { type: "test", release: false },
        ...buildChoreRules,
        { type: "ci", release: false }
      ]
    }],
    ["@semantic-release/release-notes-generator", {
      preset: "conventionalcommits",
      presetConfig: {
        types: [
          ...maintenanceTypes,
          { type: "feat", section: "Features" },
          { type: "fix", section: "Bug Fixes" },
          { type: "perf", section: "Performance Improvements" },
          { type: "revert", section: "Reverts" },
          { type: "refactor", section: "Code Refactoring" },
          { type: "docs", section: "Documentation", hidden: true },
          { type: "style", section: "Styles", hidden: true },
          { type: "test", section: "Tests", hidden: true },
          { type: "build", section: "Build System", hidden: true },
          { type: "ci", section: "Continuous Integration", hidden: true },
          { type: "chore", section: "Miscellaneous Chores", hidden: true }
        ]
      }
    }],
    ...versionPlugins,
    ...(assets.length ? [["@semantic-release/git", {
      assets,
      message: "chore(${branch === 'rc' ? 'prerelease' : 'release'}): ${nextRelease.version}\n\n${nextRelease.notes}\n\nSigned-off-by: " + committer
    }]] : []),
    ["@semantic-release/github", {}]
  ]
};
