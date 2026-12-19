'use strict';

// Locating and loading TierDecay state for one project root. Shared by the CLI
// and the MCP server so every entry point resolves state identically.
const fs = require('node:fs');
const path = require('node:path');
const { parseLedger, parsePlaybook, StateError } = require('./markdown');
const { validateConfig } = require('./statistics');

class UsageError extends Error {
  constructor(message) {
    super(message);
    this.name = 'UsageError';
    this.exitCode = 2;
  }
}

// Non-native adapters keep state in .tierdecay/; the native Claude Code
// adapter and plugin keep it in .claude/. A playbook alone can hold a
// quarantine. Its presence is evidence of a layout even without a ledger.
function statePaths(root, overrides = {}) {
  const base = path.resolve(root || process.cwd());
  const portable = {
    layout: 'portable',
    ledger: path.join(base, '.tierdecay', 'ledger.md'),
    playbook: path.join(base, '.tierdecay', 'playbook.md')
  };
  const native = {
    layout: 'claude-native',
    ledger: path.join(base, '.claude', 'routing-ledger.md'),
    playbook: path.join(base, '.claude', 'skills', 'repo-playbook', 'SKILL.md')
  };
  const present = (layout) => fs.existsSync(layout.ledger) || fs.existsSync(layout.playbook);
  const hasNative = present(native);
  if (hasNative && present(portable) && !(overrides.ledger && overrides.playbook)) {
    throw new StateError('ambiguous routing history: found both .claude and .tierdecay state. Select one pair with --ledger and --playbook before routing');
  }
  const chosen = hasNative ? native : portable;
  const ledger = overrides.ledger ? path.resolve(base, overrides.ledger) : chosen.ledger;
  const playbook = overrides.playbook ? path.resolve(base, overrides.playbook) : chosen.playbook;
  const same = (left, right) => path.relative(left, right) === '';
  if ((same(ledger, native.ledger) && same(playbook, portable.playbook))
      || (same(ledger, portable.ledger) && same(playbook, native.playbook))) {
    throw new StateError('mixed routing history: --ledger and --playbook must belong to the same layout');
  }
  return {
    root: base,
    layout: overrides.ledger || overrides.playbook ? 'explicit' : chosen.layout,
    ledger,
    playbook,
    config: overrides.config ? path.resolve(base, overrides.config) : path.join(base, '.tierdecay', 'router-config.json'),
    explicitConfig: Boolean(overrides.config),
    models: path.join(base, '.tierdecay', 'MODELS.md')
  };
}

function readText(file, label) {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') throw new UsageError(`${label} not found: ${file}`);
    throw error;
  }
}

function loadState(paths) {
  const playbookText = readText(paths.playbook, 'playbook');
  return {
    ledger: parseLedger(readText(paths.ledger, 'ledger')),
    playbook: parsePlaybook(playbookText),
    playbookText
  };
}

// An explicit path must resolve. Only the default location may be absent.
function loadConfig(paths) {
  if (!paths.explicitConfig && !fs.existsSync(paths.config)) return null;
  const source = readText(paths.config, 'router config');
  let config;
  try {
    config = JSON.parse(source);
  } catch (error) {
    throw new UsageError(`invalid JSON in ${paths.config}: ${error.message}`);
  }
  return validateConfig(config);
}

// Views may explicitly preview a different epoch. Otherwise use the same
// active configuration as routing. Doctor passes the config it already read.
function resolveEpoch(paths, explicitEpoch, config) {
  const active = config === undefined ? loadConfig(paths) : config;
  if (explicitEpoch !== undefined) {
    if (typeof explicitEpoch !== 'string' || !explicitEpoch || /\s/.test(explicitEpoch)) {
      throw new UsageError('epoch must be a non-empty token');
    }
    return explicitEpoch;
  }
  return active?.enabled ? active.bindingEpoch : undefined;
}

module.exports = { UsageError, statePaths, loadState, loadConfig, readText, resolveEpoch };
