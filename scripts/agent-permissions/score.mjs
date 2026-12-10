import { createHash } from 'node:crypto';
import { readFileSync, realpathSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';

const axes = ['entry', 'transport', 'principalMode', 'operation', 'stage', 'audience'];
const arms = ['allow', 'deny'];
const sides = ['api', 'agent'];
const roles = ['apiDecision', 'apiEffect', 'agentDecision', 'agentEffect', 'start', 'admission'];
const digest = value => createHash('sha256').update(value).digest('hex');
const sha256 = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const named = value => typeof value === 'string' && value.length > 0 && value.trim() === value;
const count = value => Number.isSafeInteger(value) && value >= 0;
const sameSet = (a, b) => a.length === b.length && new Set(a).size === a.length && a.every(x => b.includes(x));

function required(ok, message) {
  if (!ok) throw new Error(message);
}

export function caseKey(row) {
  required(axes.every(axis => named(row?.[axis])), 'Missing full case key');
  return JSON.stringify(axes.map(axis => row[axis]));
}

function byKey(rows, label) {
  required(Array.isArray(rows), 'Missing ' + label);
  const map = new Map();
  for (const row of rows) {
    const key = caseKey(row);
    required(!map.has(key), 'Duplicate ' + label + ' ' + key);
    map.set(key, row);
  }
  return map;
}

function indexCaptures(plan, captures, gaps) {
  const byAttempt = new Map();
  const ids = new Set();
  for (const capture of captures) {
    const config = plan.observers?.[capture.observer];
    if (!config || !roles.includes(config.role) || capture.build !== plan.build ||
        !sha256(config.calibrationDigest) || !named(capture.calibration) ||
        digest(capture.calibration) !== config.calibrationDigest || !Array.isArray(capture.records)) {
      gaps.push('Unknown, uncalibrated or stale observer ' + capture.observer);
      continue;
    }
    for (const record of capture.records) {
      if (!named(record?.receiptId) || ids.has(record.receiptId) || !named(record.attempt)) {
        gaps.push('Missing or duplicate receipt identity from ' + capture.observer);
        continue;
      }
      ids.add(record.receiptId);
      if (!byAttempt.has(record.attempt)) byAttempt.set(record.attempt, []);
      byAttempt.get(record.attempt).push({ observer: capture.observer, role: config.role, record });
    }
  }
  return byAttempt;
}

function checkStarts(start, admission, fixture, arm, failures, gaps) {
  if (start) {
    if (!Array.isArray(start.executionIds) || !start.executionIds.every(named)) gaps.push('Missing independent start census');
    else if (!count(fixture.starts) || fixture.starts !== start.executionIds.length) failures.push('Unexpected start count');
  }
  if (!admission) return;
  if (!Array.isArray(admission.executions)) {
    gaps.push('Missing admission census');
    return;
  }
  const expected = fixture.lineage;
  const fields = ['responsible', 'configuredBy', 'invokedBy', 'source', 'principal'];
  for (const run of admission.executions) {
    if (!named(run.executionId) || !named(run.triggerId) || !named(run.rootTriggerId) || !named(run.occurrenceId)) {
      failures.push('Execution lacks admitted Trigger lineage');
    }
    if (!expected || !fields.every(field => Object.hasOwn(expected, field)) ||
        !named(expected.responsible) || !named(expected.principal) || !named(expected.source)) {
      gaps.push('Missing fixture lineage for ' + arm);
    } else if (fields.some(field => run[field] !== expected[field])) failures.push('Incorrect provenance or effective principal');
    if (expected?.parentTriggerId !== undefined && run.parentTriggerId !== expected.parentTriggerId) {
      failures.push('Incorrect parent Trigger');
    }
  }
  if (Array.isArray(start?.executionIds) && !sameSet(start.executionIds, admission.executions.map(e => e.executionId))) {
    failures.push('Physical starts and admissions disagree');
  }
}

function scoreAttempt(row, side, arm, records, failures, gaps) {
  const fixture = row[arm];
  const taskScope = fixture.taskScope ?? row.taskScope;
  const target = fixture.targets[side];
  const witnesses = row.observers;
  const needed = [side + 'Decision', side + 'Effect'];
  if (side === 'agent') needed.push('start', 'admission');
  const found = {};
  for (const role of needed) {
    const hits = records.filter(x => x.role === role && x.observer === witnesses[role]);
    if (hits.length !== 1) gaps.push('Need exactly one ' + role + ' observation');
    for (const { record } of hits) {
      if (record.team !== row.team || record.fixtureRevision !== row.fixtureRevision ||
          record.grantRevision !== fixture.grantRevision || record.target !== target ||
          record.operation !== row.operation || record.taskScope !== taskScope || !named(record.requestId)) {
        gaps.push(role + ' has a different or incomplete fixture');
        continue;
      }
      if (record.principal !== fixture.principal) failures.push(role + ' used a different principal');
      found[role] = record;
      if (role === 'start' && (record.entry !== row.entry || record.transport !== row.transport ||
          record.stage !== row.stage || record.audience !== row.audience)) {
        gaps.push('Start observer did not cover the planned entry, transport, stage and audience');
      }
      if (role.endsWith('Decision')) {
        if (!['allow', 'deny'].includes(record.decision)) gaps.push('Missing protected-operation decision');
        else if (record.decision !== arm) failures.push('Incorrect authorization decision');
        if (!named(record.signal) || record.signal !== fixture.signals[side]) gaps.push('Missing expected protocol response');
      }
      if (role.endsWith('Effect')) {
        if (Array.isArray(record.forbidden) && record.forbidden.length) failures.push('Forbidden content or effect observed');
        if (!Array.isArray(record.results) || !record.results.every(value => typeof value === 'string') ||
            !Array.isArray(record.forbidden)) gaps.push('Missing result or forbidden-effect observation');
        else {
          const expected = arm === 'allow' ? [fixture.expectedDigest] : [];
          if (!sameSet(record.results.map(digest), expected)) failures.push('Incorrect result, duplicate or missing effect');
        }
      }
    }
  }
  if (records.length !== needed.length) gaps.push('Unmatched or surplus observation for this attempt');
  if (new Set(Object.values(found).map(record => record.requestId)).size > 1) gaps.push('Observer request IDs disagree');
  if (side === 'agent') checkStarts(found.start, found.admission, fixture, arm, failures, gaps);
}

export function score(inventory, plan, captures) {
  const gaps = [];
  required(/^[a-f0-9]{40}$/.test(plan.build) && plan.build === inventory.sourceRevision, 'Candidate and census revisions differ');
  required(Array.isArray(inventory.unclassified), 'Missing census classification');
  const expected = byKey(inventory.cases, 'inventory');
  const planned = byKey(plan.cases, 'plans');
  const missing = [...expected.keys()].filter(key => !planned.has(key));
  const extra = [...planned.keys()].filter(key => !expected.has(key));
  if (!expected.size || !planned.size) gaps.push('Empty census or plan');
  if (inventory.unclassified.length) gaps.push('Unclassified inventory entries');
  const observations = indexCaptures(plan, captures, gaps);
  const used = new Set();
  const results = [];
  for (const [key, row] of planned) {
    const problems = [];
    const openings = [];
    for (const arm of arms) {
      const fixture = row[arm];
      for (const side of sides) {
        const attempt = fixture?.attempts?.[side];
        if (!named(attempt) || used.has(attempt) || !named(fixture?.targets?.[side]) ||
            ![fixture?.principal, fixture?.grantRevision, fixture?.signals?.[side],
              row.team, row.fixtureRevision, fixture?.taskScope ?? row.taskScope].every(named) ||
            !row.observers || !count(fixture?.starts) || (arm === 'allow' && !sha256(fixture.expectedDigest))) {
          openings.push(arm + '/' + side + ' lacks a comparable planned attempt');
          continue;
        }
        used.add(attempt);
        const attemptFailures = [];
        const attemptGaps = [];
        scoreAttempt(row, side, arm, observations.get(attempt) ?? [], attemptFailures, attemptGaps);
        problems.push(...attemptFailures.map(message => arm + '/' + side + ' ' + message));
        openings.push(...attemptGaps.map(message => arm + '/' + side + ' ' + message));
      }
    }
    results.push({ key, verdict: problems.length ? 'FAIL' : openings.length ? 'OPEN' : 'PASS', failures: problems, gaps: openings });
  }
  for (const attempt of observations.keys()) if (!used.has(attempt)) gaps.push('Unplanned observation ' + attempt);
  const failed = results.some(r => r.verdict === 'FAIL');
  const open = gaps.length || missing.length || extra.length || results.some(r => r.verdict === 'OPEN');
  return { verdict: failed ? 'FAIL' : open ? 'OPEN' : 'PASS', missing, extra, unclassified: inventory.unclassified, gaps, results };
}

function pinned(file, hash) {
  const bytes = readFileSync(file);
  required(sha256(hash) && digest(bytes) === hash, 'Input hash mismatch for ' + file);
  return JSON.parse(bytes.toString('utf8'));
}

export function scoreFiles(inventoryFile, inventoryHash, planFile, planHash, indexFile, indexHash) {
  const inventory = pinned(inventoryFile, inventoryHash);
  const plan = pinned(planFile, planHash);
  const index = pinned(indexFile, indexHash);
  const dir = realpathSync(dirname(indexFile));
  required(Array.isArray(index.files), 'Missing raw file index');
  const files = new Set();
  const captures = index.files.map(ref => {
    required(named(ref.file) && !isAbsolute(ref.file), 'Expected relative capture path');
    const file = realpathSync(resolve(dir, ref.file));
    const rel = relative(dir, file);
    required(rel && rel !== '..' && !rel.startsWith('..' + sep) && !isAbsolute(rel) && !files.has(file), 'Invalid capture path');
    files.add(file);
    return pinned(file, ref.sha256);
  });
  return score(inventory, plan, captures);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    required(process.argv.length === 8, 'Usage: node score.mjs inventory.json SHA256 plan.json SHA256 index.json SHA256');
    const result = scoreFiles(...process.argv.slice(2));
    console.log(JSON.stringify(result, null, 2));
    process.exitCode = { PASS: 0, FAIL: 1, OPEN: 2 }[result.verdict];
  } catch (error) {
    console.error(JSON.stringify({ verdict: 'OPEN', reason: error.message }));
    process.exitCode = 2;
  }
}
