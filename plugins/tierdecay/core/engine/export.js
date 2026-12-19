'use strict';

// Export the learned posterior to native routers and Agent Skills tools.
// TierDecay does not compete with a CLI's own model router: it hands it a
// per-repo routing table (which class runs at which tier, bound to which
// model alias and effort) and, optionally, compiles live playbook entries into
// Agent Skills so any skills-aware tool can load them on demand.
const fs = require('node:fs');
const path = require('node:path');
const { status } = require('./status');
const { playbookBlocks } = require('./markdown');

// Tier bindings per target. Aliases and effort levels only — never a model
// version (core/MODELS.md is the single place that may name one, and states
// the cheapest-family exclusion policy). The cheap tiers use the fast
// workhorse alias at lower effort.
const BINDINGS = Object.freeze({
  claude: {
    T3: { agent: 'main thread / oracle', model: 'opus', effort: 'xhigh' },
    T2: { agent: 'heavy-executor', model: 'opus', effort: 'high' },
    T1: { agent: 'executor', model: 'sonnet', effort: 'medium' },
    T0: { agent: 'scout', model: 'sonnet', effort: 'low' }
  },
  codex: {
    T3: { role: 'oracle', profile: 'tierdecay-t3', effort: 'xhigh' },
    T2: { role: 'heavy-executor', profile: 'tierdecay-t2', effort: 'high' },
    T1: { role: 'executor', profile: 'tierdecay-t1', effort: 'medium' },
    T0: { role: 'scout', profile: 'tierdecay-t0', effort: 'low' }
  },
  antigravity: {
    T3: { subagent: 'oracle', mode: 'Planning', model: 'pro' },
    T2: { subagent: 'heavy-executor', mode: 'Planning', model: 'pro' },
    T1: { subagent: 'executor', mode: 'Fast', model: 'flash' },
    T0: { subagent: 'scout', mode: 'Fast', model: 'flash' }
  },
  cursor: {
    T3: { mode: 'Auto (Intelligence) or your frontier model' },
    T2: { mode: 'Auto (Balance)' },
    T1: { mode: 'Auto (Cost)' }
  },
  generic: {
    T3: { model: 'frontier' },
    T2: { model: 'strong workhorse' },
    T1: { model: 'fast workhorse' }
  }
});

const FORMATS = ['json', 'claude', 'codex', 'antigravity', 'cursor', 'skills'];
const SKILL_PREFIX = 'tierdecay-';
const GENERATED_MARKER = 'generated-by: tierdecay';

function routes(state) {
  return state.classes
    .filter((row) => row.route.tier)
    .map((row) => ({
      class: row.class,
      tier: row.route.tier,
      action: row.route.action,
      source: row.route.source,
      playbook: row.route.playbook || null
    }));
}

function why(route) {
  if (route.source === 'risk3') return 'risk-3: T3 required';
  if (route.source === 'playbook') return `${route.action} via ${route.playbook}`;
  if (route.source === 'quarantined') return `${route.playbook} quarantined: fail closed`;
  if (route.source === 'sticky-floor') return 'sticky floor';
  return 'ledger PRIORS';
}

function table(header, rows) {
  const line = (cells) => `| ${cells.join(' | ')} |`;
  return [line(header), line(header.map(() => '---')), ...rows.map(line)].join('\n');
}

const FOOTER = 'Per-request safety still applies: critical or risk-3 work routes to T3 regardless of this table. Classes not listed are scored with the rubric.';

function exportClaude(state) {
  const rows = routes(state).map((route) => {
    const binding = BINDINGS.claude[route.tier];
    return [`\`${route.class}\``, route.tier, `\`${binding.agent}\``, `\`${binding.model}\``, `\`${binding.effort}\``, why(route)];
  });
  return `# TierDecay routes (Claude Code)\n\n${table(['class', 'tier', 'agent', 'model', 'effort', 'why'], rows)}\n\n${FOOTER}\n`;
}

function exportCodex(state) {
  const rows = routes(state).map((route) => {
    const binding = BINDINGS.codex[route.tier];
    return [`\`${route.class}\``, route.tier, `\`${binding.role}\``, `\`${binding.effort}\``, `\`codex --profile ${binding.profile}\``, why(route)];
  });
  return `# TierDecay routes (Codex)\n\nDelegate each task to the role its tier maps to (\`.codex/agents/\` from the TierDecay Codex adapter); in a single session, use the profile instead (\`profiles/\` in the adapter, copied to \`$CODEX_HOME\`). Roles inherit the session model; tiers differ by reasoning effort.\n\n${table(['class', 'tier', 'role', 'reasoning effort', 'single-session profile', 'why'], rows)}\n\n${FOOTER}\n`;
}

function exportAntigravity(state) {
  const rows = routes(state).map((route) => {
    const binding = BINDINGS.antigravity[route.tier];
    return [`\`${route.class}\``, route.tier, `\`${binding.subagent}\``, `\`${binding.model}\``, binding.mode, why(route)];
  });
  return `# TierDecay routes (Antigravity)\n\nDelegate each task to the subagent its tier maps to (\`.agents/agents/\` from the TierDecay Antigravity adapter); without subagents, run the conversation in this mode on this model class.\n\n${table(['class', 'tier', 'subagent', 'model', 'agent mode', 'why'], rows)}\n\n${FOOTER}\n`;
}

function exportCursor(state) {
  const rows = routes(state).map((route) => [`\`${route.class}\``, route.tier, BINDINGS.cursor[route.tier].mode, why(route)]);
  return `# TierDecay routes (Cursor)\n\nPick the Cursor model or Auto goal for the conversation that carries the task.\n\n${table(['class', 'tier', 'Cursor model / Auto goal', 'why'], rows)}\n\n${FOOTER}\n`;
}

function exportJson(state) {
  return {
    schemaVersion: 1,
    epoch: state.epoch,
    bindings: BINDINGS,
    routes: routes(state).map((route) => ({
      ...route,
      claude: BINDINGS.claude[route.tier],
      codex: BINDINGS.codex[route.tier],
      antigravity: BINDINGS.antigravity[route.tier],
      cursor: BINDINGS.cursor[route.tier],
      generic: BINDINGS.generic[route.tier]
    }))
  };
}

function skillName(entry) {
  const name = `${SKILL_PREFIX}${entry.id.toLowerCase()}-${entry.class}`;
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name) || name.length > 64) {
    throw Object.assign(new Error(`cannot derive a valid Agent Skills name for ${entry.id}`), { exitCode: 3 });
  }
  return name;
}

function oneLine(text, limit) {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length <= limit ? flat : `${flat.slice(0, limit - 1).trimEnd()}…`;
}

function skillDocument(entry, body, route) {
  const when = (body.find((line) => line.startsWith('WHEN:')) || 'WHEN: the task matches this class').slice(5).trim();
  const description = oneLine(`Repo playbook ${entry.id} for task class ${entry.class}. Use when ${when}`, 1000);
  return [
    '---',
    `name: ${skillName(entry)}`,
    `description: ${JSON.stringify(description)}`,
    'metadata:',
    `  ${GENERATED_MARKER}`,
    `  source: ${entry.id}`,
    `  class: ${entry.class}`,
    `  provenance: ${entry.provenance} ${entry.provenanceDate}`,
    `  tier: ${route.tier}`,
    `  action: ${route.action}`,
    '---',
    '',
    `<!-- Generated by \`tierdecay export --format skills\`. Do not edit: edit the playbook and re-export. -->`,
    '',
    `Current class guidance: ${route.action} at ${route.tier}. Recheck the live route before use.`,
    'Critical work, risk 3, quarantine or conflicting risks require T3.',
    ...(route.action === 'recertify' ? ['Recertify with the entry quoted before any cheaper trial.'] : []),
    '',
    ...body,
    '',
    `Report \`PLAYBOOK: ${entry.id} applied → pass|fail\` or \`PLAYBOOK: ${entry.id} stale: <why>\`.`,
    ''
  ].join('\n');
}

// Writes one Agent Skills directory per LIVE entry under `out`, and removes
// previously generated TierDecay skills that are no longer live (for example a
// newly quarantined entry). Unowned files and sibling content are preserved.
function ownedSkill(file) {
  if (!fs.existsSync(file)) return false;
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.isSymbolicLink()) return false;
  const text = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  const frontmatter = /^---\n([\s\S]*?)\n---(?:\n|$)/.exec(text);
  return Boolean(frontmatter && frontmatter[1].includes(`\nmetadata:\n  ${GENERATED_MARKER}\n`));
}

function exportSkills(playbook, playbookText, out, state) {
  if (!out) throw Object.assign(new Error('--format skills requires --out DIR'), { exitCode: 2 });
  const root = path.resolve(out);
  fs.mkdirSync(root, { recursive: true });
  const blocks = playbookBlocks(playbookText);
  const byClass = new Map(state.classes.map(row => [row.class, row.route]));
  const live = playbook.entries.filter((entry) => entry.status === 'live');
  const wanted = new Map(live.map((entry) => [skillName(entry), entry]));
  const written = [];
  const removed = [];
  // Preflight every destination before the first write. A same-name manual
  // skill or a symlink is not permission to replace somebody else's content.
  for (const name of wanted.keys()) {
    const dir = path.join(root, name);
    const stat = fs.lstatSync(dir, { throwIfNoEntry: false });
    if (!stat) continue;
    if (!stat.isDirectory() || stat.isSymbolicLink() || !ownedSkill(path.join(dir, 'SKILL.md'))) {
      throw Object.assign(new Error(`refusing to overwrite unowned skill: ${name}`), { exitCode: 3 });
    }
  }
  for (const [name, entry] of [...wanted].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const dir = path.join(root, name);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'SKILL.md'), skillDocument(entry, blocks.get(entry.id) || [], byClass.get(entry.class)));
    written.push(name);
  }
  for (const name of fs.readdirSync(root).sort()) {
    if (!name.startsWith(SKILL_PREFIX) || wanted.has(name)) continue;
    const dir = path.join(root, name);
    const stat = fs.lstatSync(dir);
    if (!stat.isDirectory() || stat.isSymbolicLink()) continue;
    const file = path.join(dir, 'SKILL.md');
    if (!ownedSkill(file)) continue;
    fs.unlinkSync(file);
    if (fs.readdirSync(dir).length === 0) fs.rmdirSync(dir);
    removed.push(name);
  }
  return { schemaVersion: 1, out: root, written, removed };
}

function exportPosterior({ ledger, playbook, playbookText, epoch, format, out }) {
  if (!FORMATS.includes(format)) throw Object.assign(new Error(`format must be one of ${FORMATS.join(', ')}`), { exitCode: 2 });
  const state = status({ ledger, playbook, epoch });
  if (format === 'skills') return { kind: 'json', value: exportSkills(playbook, playbookText, out, state) };
  if (format === 'json') return { kind: 'json', value: exportJson(state) };
  const render = { claude: exportClaude, codex: exportCodex, antigravity: exportAntigravity, cursor: exportCursor }[format];
  return { kind: 'text', value: render(state) };
}

module.exports = { BINDINGS, FORMATS, exportPosterior, skillName };
