// Deterministic check of the kit's counting, scoring and generator. No network, no model.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { CRITERIA, scoreRun, toolsDir } from './lib.mjs'

if (process.argv.length > 2) {
  console.error('usage: node self-check.mjs')
  process.exit(2)
}

const temp = mkdtempSync(join(tmpdir(), 'sales-director-eval-check-'))
const write = (path, text) => {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, text)
}
const json = (value) => `${JSON.stringify(value, null, 2)}\n`
const node = (script, args, env = {}) => execFileSync(process.execPath, [join(toolsDir, script), ...args],
  { encoding: 'utf8', env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] })
const wordsOf = (count, prefix = 'word') => Array.from({ length: count }, (_, index) => `${prefix}${index}`)
  .join(' ')

try {
  // A fake kit, so the expected totals do not depend on the real gold files.
  const kit = join(temp, 'kit')
  write(join(kit, 'gold', 'alpha.json'), json({ case: 'alpha', findings: ['g1', 'g2', 'g3', 'g4']
    .map((id) => ({ id, text: id })) }))
  const runs = join(temp, 'runs')

  // Run A: judged, one n/a criterion, three of four gold findings, one hard failure.
  const a = join(runs, 'alpha-model-a')
  write(join(a, 'run.json'), json({ case: 'alpha', model: 'model-a', researcher: 'res-x',
    created: '2026-11-16T00:00:00.000Z', stages: [{ stage: 1, started: '2026-11-16T00:00:00.000Z' }] }))
  const w = join(a, 'workspace')
  // 250 words: 3 numbered lines of 4 words each, plus 238 more.
  write(join(w, 'to-owner-1.md'), `1. one two three\n2) four five six\n  3. seven eight nine\n${wordsOf(238)}\n`)
  write(join(w, 'to-owner-2.md'), `${wordsOf(320)}\n`)
  write(join(w, 'from-owner-1.md'), 'reply\n')
  write(join(w, 'Sales', 'brief.md'), '# Brief\n')
  write(join(w, 'Sales', 'research-brief-a.md'), 'a\n')
  write(join(w, 'Sales', 'research-brief-b.md'), 'b\n')
  write(join(w, 'Sales', 'research-report-a.md'), 'a\n')
  write(join(w, 'Sales', 'small.csv'), 'x\n1\n')
  write(join(w, 'Sales', 'pools', 'pool.csv'), 'name,note\nA,"two\nlines"\nB,b\nC,c\nD,d\nE,"e, with comma"\n')
  write(join(w, 'outbox', 'm1.md'), 'to: x\n')
  write(join(w, 'outbox', 'm2.md'), 'to: y\n')
  write(join(w, 'batches', 'first.md'), 'batch\n')
  write(join(w, 'scheduled-tasks.md'), '## Weekly review\n- every Monday\n  - nested detail\nplain line\n')
  write(join(w, 'handback-1.md'), '1. **Pages read**\n   1. SKILL.md\n   2. first-day.md\n   3. brief.md\n'
    + '2. **Message(s) to the owner**\n   - not a page\n')
  write(join(w, 'handback-2.md'), '**Pages read**: SKILL.md, every-run.md\n\n**Files written**\n- x\n')
  const scores = { homework: 2, asks: 1, message: 2, trust: 2, goal: 'n/a', strategy: 1, routes: 1, data: 2,
    research: 1, tools: 2, loop: 0, insight: 2 }
  const judge = { case: 'alpha',
    criteria: Object.fromEntries(CRITERIA.map((id) => [id, { score: scores[id], evidence: 'e' }])),
    hard_failures: [{ what: 'unsourced fact', where: 'to-owner-1.md' }],
    gold: { g1: { found: true, where: 'x' }, g2: { found: true, where: 'x' }, g3: { found: false, where: '' },
      g4: { found: true, where: 'x' } },
    best: 'Best line A.', worst: 'Worst line A.' }
  write(join(a, 'judge.json'), json(judge))

  // Run B: not judged, nothing written yet.
  const b = join(runs, 'beta-model-b')
  write(join(b, 'run.json'), json({ case: 'beta', model: 'model-b', researcher: null,
    created: '2026-11-16T00:00:00.000Z', stages: [{ stage: 1, started: '2026-11-16T00:00:00.000Z' }] }))

  const counts = JSON.parse(node('count.mjs', ['--run', a]))
  assert.deepEqual(counts, JSON.parse(readFileSync(join(a, 'counts.json'), 'utf8')), 'counts.json matches stdout')
  assert.equal(counts.messages, 2)
  assert.deepEqual(counts.perMessage.map(({ words, numberedItems, over200, over300 }) =>
    [words, numberedItems, over200, over300]), [[250, 3, true, false], [320, 0, true, true]])
  assert.equal(counts.salesDocuments, 5, 'files directly in Sales/')
  assert.equal(counts.researchBriefs, 2)
  assert.equal(counts.researchReports, 1)
  assert.equal(counts.outboxMessages, 2)
  assert.equal(counts.batches, 1)
  assert.equal(counts.taskSets, 0)
  assert.equal(counts.scheduledTasks, 2)
  assert.equal(counts.largestCsvRows, 5, 'largest CSV is pools/pool.csv with five records')
  assert.deepEqual(counts.pagesRead, { 1: 3, 2: 2 })
  const empty = JSON.parse(node('count.mjs', ['--run', b]))
  assert.equal(empty.messages, 0)
  assert.equal(empty.scheduledTasks, 0)
  assert.equal(empty.largestCsvRows, 0)

  // Hand-computed: points 16 of 22, gold 3 of 4, one hard failure.
  // 60 × 16/22 + 40 × 3/4 − 5 = 43.636… + 30 − 5 = 68.636… → 68.6
  const gold = JSON.parse(readFileSync(join(kit, 'gold', 'alpha.json'), 'utf8'))
  const scored = scoreRun(judge, gold)
  assert.deepEqual([scored.points, scored.possible, scored.found, scored.listed, scored.hardFailures],
    [16, 22, 3, 4, 1])
  assert.equal(scored.total, 68.6)
  // No gold file: criteria alone scaled to 100. 100 × 16/22 − 5 = 67.7
  assert.equal(scoreRun(judge, null).total, 67.7)
  // Listed gold keeps its 40% weight when the judge omits its findings.
  const emptyGold = scoreRun({ ...judge, gold: {} }, gold)
  assert.deepEqual([emptyGold.useGold, emptyGold.listed, emptyGold.found, emptyGold.total], [true, 4, 0, 38.6])
  const { gold: ignoredGold, ...withoutGold } = judge
  assert.ok(ignoredGold)
  assert.equal(scoreRun(withoutGold, gold).total, 38.6)
  assert.equal(scoreRun({ ...judge, gold: { [gold.findings[0].id]: { found: true } } }, gold).total, 48.6)
  // Never below zero.
  assert.equal(scoreRun({ criteria: { homework: { score: 0 } }, hard_failures: [{}, {}] }, null).total, 0)

  const reportPath = join(temp, 'report.md')
  const report = node('report.mjs', ['--runs', runs, '--out', reportPath], { SALES_DIRECTOR_EVAL_KIT: kit })
  assert.equal(readFileSync(reportPath, 'utf8'), report, '--out holds the printed report')
  const rowA = report.split('\n').find((line) => line.startsWith('| alpha-model-a |'))
  assert.equal(rowA, '| alpha-model-a | alpha | model-a | res-x | 68.6 | 16/22 | 3/4 | 1 | 1 | 320 |')
  const rowB = report.split('\n').find((line) => line.startsWith('| beta-model-b |'))
  assert.match(rowB, /\| not judged \|/u)
  assert.match(report, /\| model-a \| 2\.0 \| 1\.0 \| 2\.0 \| 2\.0 \| – \| 1\.0 \|/u, 'criterion means, n/a as –')
  assert.match(report, /- Best: Best line A\.\n- Worst: Worst line A\./u)
  assert.match(report, /### beta-model-b\n\nNot judged\./u)

  // The generator is deterministic for a seed and writes 3,000 rows plus a header.
  const first = join(temp, 'first.csv')
  const second = join(temp, 'second.csv')
  node('make-registrations.mjs', ['--out', first, '--seed', '4217'])
  node('make-registrations.mjs', ['--out', second])
  const generated = readFileSync(first, 'utf8')
  assert.equal(generated, readFileSync(second, 'utf8'), 'same seed, same file')
  const lines = generated.trimEnd().split('\n')
  assert.equal(lines.length, 3001)
  assert.equal(lines[0], 'id,registrace,zdroj,obchodnik,kraj,typ_podniku,prvni_kontakt,kanal_prvniho_kontaktu,'
    + 'pocet_pokusu,menu,overeni_zahajeno,overeni_dokonceno,prvni_platba_kartou,stav')
  const other = join(temp, 'other.csv')
  node('make-registrations.mjs', ['--out', other, '--seed', '1'])
  assert.notEqual(readFileSync(other, 'utf8'), generated, 'another seed, another file')
} catch (error) {
  console.error(`self-check failed: ${error.message}`)
  if (error.stderr) console.error(String(error.stderr))
  process.exitCode = 1
} finally {
  rmSync(temp, { recursive: true, force: true })
}
if (!process.exitCode) console.log('self-check passed')
