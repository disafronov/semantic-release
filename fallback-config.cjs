const fs = require("node:fs");
const { execFileSync } = require("node:child_process");

// Only opt in when both the manifest and its lockfile are present.
const hasUv = fs.existsSync("pyproject.toml") && fs.existsSync("uv.lock");
const hasNpm = fs.existsSync("package.json") && fs.existsSync("package-lock.json");
const hasDebian = fs.existsSync("debian/control") && fs.existsSync("debian/rules");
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

if (hasDebian) {
  versionPlugins.push([require.resolve("./debian-changelog.cjs"), {}]);
  assets.push("debian/changelog");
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
        { type: "refactor", release: "patch" },
        { type: "feat", release: "minor" },
        { type: "fix", release: "patch" },
        { type: "perf", release: "patch" },
        { type: "revert", release: "patch" },
        { type: "docs", release: false },
        { type: "style", release: false },
        { type: "test", release: false },
        { type: "build", release: false },
        { type: "ci", release: false },
        { type: "chore", release: false }
      ]
    }],
    ["@semantic-release/release-notes-generator", {
      preset: "conventionalcommits",
      presetConfig: {
        types: [
          { type: "feat", section: "Features" },
          { type: "fix", section: "Bug Fixes" },
          { type: "perf", section: "Performance Improvements" },
          { type: "revert", section: "Reverts" },
          { type: "refactor", section: "Code Refactoring" },
          { type: "docs", section: "Documentation", effect: "hidden" },
          { type: "style", section: "Styles", effect: "hidden" },
          { type: "test", section: "Tests", effect: "hidden" },
          { type: "build", section: "Build System", effect: "hidden" },
          { type: "ci", section: "Continuous Integration", effect: "hidden" },
          { type: "chore", section: "Miscellaneous Chores", effect: "hidden" }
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
