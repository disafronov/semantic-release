// Opt-in maintenance policy for the bundled release configuration.
//
// The wrapper applies this module only for the explicit --maintenance
// argument. Nothing here reads the environment, so an externally defined
// SEMANTIC_RELEASE_MAINTENANCE variable cannot activate maintenance mode.

// Production dependency updates from Dependabot justify a patch release.
// Scope matching is exact, so deps-dev and unrelated scopes stay excluded.
const RELEASE_RULES = [
  { type: "build", scope: "deps", release: "patch" },
  { type: "chore", scope: "deps", release: "patch" },
  { type: "build", scope: "deps-dev", release: false },
  { type: "chore", scope: "deps-dev", release: false },
];

// The commit analyzer treats `release: false` as a candidate for the highest
// release type, so the generic non-releasing build/chore rules must not match
// the deps scope once it releases a patch. Exact negation keeps deps-dev and
// unrelated scopes non-releasing.
const BUILD_CHORE_RULES = [
  { type: "build", scope: "!deps", release: false },
  { type: "chore", scope: "!deps", release: false },
];

// The notes generator resolves the first matching type entry. Maintenance
// dependency commits get a visible section; the generic hidden build/chore
// entries still hide development updates.
const NOTES_TYPES = [
  { type: "build", scope: "deps", section: "Dependency Updates" },
  { type: "chore", scope: "deps", section: "Dependency Updates" },
];

function findPlugin(config, name) {
  return config.plugins.find(([plugin]) => plugin === name)?.[1];
}

function isGenericBuildChoreRule(rule) {
  return (rule.type === "build" || rule.type === "chore") &&
    rule.scope === undefined && rule.release === false;
}

/**
 * Apply the maintenance release policy to a bundled configuration object.
 * The configuration is modified in place and returned for convenience.
 *
 * @param {object} config configuration loaded from fallback-config.cjs
 * @return {object} the same configuration with maintenance rules applied
 */
function applyMaintenance(config) {
  const analyzer = findPlugin(config, "@semantic-release/commit-analyzer");
  const notes = findPlugin(config, "@semantic-release/release-notes-generator");
  if (!analyzer || !notes) {
    throw new Error("Maintenance policy requires the bundled commit analyzer and notes generator");
  }
  analyzer.releaseRules = [
    ...analyzer.releaseRules.filter((rule) => !isGenericBuildChoreRule(rule)),
    ...RELEASE_RULES,
    ...BUILD_CHORE_RULES,
  ];
  notes.presetConfig.types = [...NOTES_TYPES, ...notes.presetConfig.types];
  return config;
}

module.exports = { applyMaintenance };
