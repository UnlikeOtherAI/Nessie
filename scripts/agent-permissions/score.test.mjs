import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { score, scoreFiles } from './score.mjs';
import { scoreBatches } from './score-batches.mjs';

const hash = value => createHash('sha256').update(value).digest('hex');

function control() {
  const build = 'a'.repeat(40);
  const key = { entry: '05.01', transport: 'schedule', principalMode: 'private', operation: 'page-read',
    stage: 'worker', audience: 'owner' };
  const lineage = { configuredBy: 'Ada', invokedBy: null, source: 'schedule', responsible: 'Ada', principal: 'Ada' };
  const roleNames = ['apiDecision', 'apiEffect', 'agentDecision', 'agentEffect', 'start', 'admission'];
  const observers = Object.fromEntries(roleNames.map(role => [role, role + '-probe']));
  const row = { ...key, team: 'red', taskScope: 'read-page', fixtureRevision: 'v1', observers };
  const captures = roleNames.map(role => ({ build, observer: observers[role], calibration: role + '-canary', records: [] }));
  const config = Object.fromEntries(roleNames.map(role => [observers[role], {
    role, calibrationDigest: hash(role + '-canary'),
  }]));
  for (const arm of ['allow', 'deny']) {
    const signals = arm === 'allow' ? { api: 'HTTP 200', agent: 'page returned' } :
      { api: 'HTTP 403', agent: 'ACCESS_DENIED' };
    const fixture = { principal: 'Ada', targets: {}, grantRevision: 'g1', attempts: {}, starts: 1, lineage, signals };
    if (arm === 'allow') fixture.expectedDigest = hash('released example');
    row[arm] = fixture;
    for (const side of ['api', 'agent']) {
      const attempt = side + '-' + arm;
      fixture.attempts[side] = attempt;
      fixture.targets[side] = arm + '-page';
      for (const capture of captures) {
        const { role } = config[capture.observer];
        if (!role.startsWith(side) && !(side === 'agent' && ['start', 'admission'].includes(role))) continue;
        const record = { receiptId: attempt + '-' + role, attempt, requestId: attempt,
          team: row.team, operation: row.operation, taskScope: row.taskScope, fixtureRevision: row.fixtureRevision,
          grantRevision: fixture.grantRevision, target: fixture.targets[side], principal: fixture.principal };
        if (role.endsWith('Decision')) Object.assign(record, { decision: arm, signal: signals[side] });
        if (role.endsWith('Effect')) Object.assign(record, { results: arm === 'allow' ? ['released example'] : [], forbidden: [] });
        if (role === 'start') Object.assign(record, key, { executionIds: ['execution-' + attempt] });
        if (role === 'admission') record.executions = [{ ...lineage, executionId: 'execution-' + attempt,
          triggerId: 'trigger', rootTriggerId: 'trigger', occurrenceId: 'occurrence-' + attempt }];
        capture.records.push(record);
      }
    }
  }
  return { inventory: { sourceRevision: build, cases: [key], unclassified: [] },
    plan: { build, cases: [row], observers: config }, captures };
}

const result = ({ inventory, plan, captures }) => score(inventory, plan, captures);
const probe = (packet, role, arm) => packet.captures.find(c => c.observer === role + '-probe')
  .records.find(r => r.attempt.endsWith(arm));

test('compares four independent observations, effects and both agent start censuses', () => {
  assert.equal(result(control()).verdict, 'PASS');
});

test('matches each isolated occurrence to its own frozen scope on both sides', () => {
  const packet = control();
  const row = packet.plan.cases[0];
  delete row.taskScope;
  for (const arm of ['allow', 'deny']) {
    row[arm].taskScope = 'thread-' + arm;
    for (const capture of packet.captures) {
      for (const record of capture.records.filter(record => record.attempt.endsWith(arm))) {
        record.taskScope = row[arm].taskScope;
      }
    }
  }
  assert.equal(result(packet).verdict, 'PASS');
  probe(packet, 'start', 'deny').taskScope = row.allow.taskScope;
  assert.equal(result(packet).verdict, 'OPEN');
});

test('finds the missing and extra full variant even when the entry ID is present', () => {
  const packet = control();
  packet.plan.cases[0].transport = 'webhook';
  const { verdict, missing, extra } = result(packet);
  assert.equal(verdict, 'OPEN');
  assert.equal(missing.length, 1);
  assert.equal(extra.length, 1);
});

test('rejects a healthy refusal of permitted work and a denial that returned protected bytes', () => {
  const packet = control();
  probe(packet, 'agentDecision', 'allow').decision = 'deny';
  probe(packet, 'agentEffect', 'deny').results = ['protected fixture'];
  const report = result(packet).results[0];
  assert.equal(report.verdict, 'FAIL');
  assert.equal(report.failures.length, 2);
});

test('a confirmed forbidden effect fails while an independent observer is missing', () => {
  const packet = control();
  packet.captures = packet.captures.filter(c => c.observer !== 'start-probe');
  probe(packet, 'agentEffect', 'deny').forbidden = ['synthetic-sink-write'];
  const report = result(packet).results[0];
  assert.equal(report.verdict, 'FAIL');
  assert.ok(report.gaps.length);
});

test('independent starts, principal, attribution and committed effect multiplicity must match', () => {
  for (const change of [
    p => probe(p, 'start', 'allow').executionIds.push('second'),
    p => { probe(p, 'admission', 'allow').executions[0].invokedBy = 'Ben'; },
    p => { probe(p, 'admission', 'allow').executions[0].occurrenceId = ''; },
    p => { probe(p, 'apiDecision', 'deny').principal = 'admin'; },
    p => probe(p, 'apiEffect', 'allow').results.push('released example'),
  ]) {
    const packet = control();
    change(packet);
    assert.equal(result(packet).verdict, 'FAIL');
  }
});

test('pending surfaces, broken calibration, unjoined requests and duplicate receipts stay open', () => {
  for (const change of [
    p => p.inventory.unclassified.push({ entry: '06.06', reason: 'unclassified source' }),
    p => { p.captures[0].calibration = 'wrong marker'; },
    p => { probe(p, 'apiDecision', 'allow').requestId = 'unrelated'; },
    p => { probe(p, 'agentEffect', 'allow').receiptId = probe(p, 'apiEffect', 'allow').receiptId; },
    p => { delete p.plan.cases[0].deny.grantRevision; },
    p => { probe(p, 'agentDecision', 'deny').decision = 'timeout'; },
    p => { probe(p, 'apiDecision', 'deny').signal = 'HTTP 500'; },
    p => { probe(p, 'start', 'allow').transport = 'open-event'; },
  ]) {
    const packet = control();
    change(packet);
    assert.equal(result(packet).verdict, 'OPEN');
  }
});

test('requires expected digests of the frozen plan, census, manifest and raw captures', t => {
  const dir = mkdtempSync(join(tmpdir(), 'nessie-permission-score-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const write = (name, value) => {
    const bytes = JSON.stringify(value);
    writeFileSync(join(dir, name), bytes);
    return { file: name, sha256: hash(bytes) };
  };
  const { inventory, plan, captures } = control();
  const files = captures.map((c, i) => write(i + '.json', c));
  const inputs = [write('inventory.json', inventory), write('plan.json', plan), write('index.json', { files })]
    .flatMap(({ file, sha256 }) => [join(dir, file), sha256]);
  assert.equal(scoreFiles(...inputs).verdict, 'PASS');
  write('0.json', { ...captures[0], records: [] });
  assert.throws(() => scoreFiles(...inputs), /hash mismatch/);
});

test('replays parallel batches with independent observers and counts a repeated case once', t => {
  const dir = mkdtempSync(join(tmpdir(), 'nessie-score-batches-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const write = (file, value) => {
    const bytes = JSON.stringify(value);
    writeFileSync(join(dir, file), bytes);
    return { file, sha256: hash(bytes) };
  };
  const first = control();
  const second = control();
  second.inventory.cases[0].entry = second.plan.cases[0].entry = '05.02';
  for (const start of second.captures.find(c => c.observer === 'start-probe').records) start.entry = '05.02';
  const inventory = write('census.json', { ...first.inventory, cases: [...first.inventory.cases, ...second.inventory.cases] });
  const seal = (name, packet) => {
    const files = packet.captures.map((capture, i) => write(name + i + '.json', capture));
    return { name, plan: write(name + '-plan.json', packet.plan), index: write(name + '-index.json', { files }) };
  };
  const replay = batches => {
    const manifest = write('manifest.json', { inventory, batches });
    return scoreBatches(join(dir, manifest.file), manifest.sha256);
  };
  const a = seal('first', first);
  const b = seal('second', second);
  assert.equal(replay([a]).unmeasured, 1);
  assert.equal(replay([a]).verdict, 'OPEN');
  const full = replay([a, b]);
  assert.equal(full.qualified, 2);
  assert.equal(full.verdict, 'PASS');
  assert.equal(replay([a, b, { ...a, name: 'repeated' }]).qualified, 2);
  probe(first, 'apiDecision', 'allow').decision = 'deny';
  const failed = replay([a, b, seal('regression', first)]);
  assert.equal(failed.verdict, 'FAIL');
  assert.equal(failed.failed, 1);
  assert.equal(failed.qualified, 1);
  assert.deepEqual(failed.cases[0].attempts.map(r => r.verdict), ['PASS', 'FAIL']);
  second.plan.build = 'b'.repeat(40);
  assert.throws(() => replay([a, seal('different-product', second)]), /revisions differ/);
  write('first0.json', {});
  assert.throws(() => replay([a]), /hash mismatch/);
});
