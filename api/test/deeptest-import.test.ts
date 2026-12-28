import assert from 'node:assert/strict'

import { ensureFindingTicket, getFindingDetail } from '../src/services/deeptest-findings.js'
import { ignoreFindings, importFindings } from '../src/services/deeptest-import.js'
import { setReviewRepository, startProjectReview } from '../src/services/deeptest-start.js'
import { finding, inWorld } from './support/deeptest-review-world.js'

// An ordinary project has its architecture reviewed, and the findings become tickets in epics, against a
// real database: what is chosen, what is put aside, and what a second import or a second review does.
const hasCode = (code: string) => (error: { code?: string }) => error.code === code

inWorld('an ordinary project has only its architecture reviewed, by people who may change it', async (w) => {
  const before = await w.detail()
  assert.deepEqual([before.project.security, before.project.repository, before.reviewId], [false, null, null])
  await assert.rejects(startProjectReview(w.deps, w.actor, 'req', w.project.id), hasCode('REPOSITORY_REQUIRED'))
  await assert.rejects(
    startProjectReview(w.deps, w.actor, 'req', w.project.id, { tracks: ['security', 'architecture'] }),
    hasCode('SECURITY_PROJECT_REQUIRED'))
  await assert.rejects(
    startProjectReview(w.deps, w.actor, 'req', w.project.id, {
      inference: 'nessie', repository: { host: 'github', repository: 'northwind/orders', branch: 'main' },
    }),
    hasCode('DEEPTEST_INFERENCE_UNAVAILABLE'))
  assert.equal(w.state.jobBody, null)

  await w.start()
  assert.deepEqual([w.state.jobBody?.tracks, w.state.jobBody?.inference_option], [['architecture'], 'external'])
  const after = await w.detail()
  assert.equal(after.project.repository?.hasToken, true)
  assert.deepEqual(after.findings.map((row) => [row.id, row.decision, row.rule?.title, row.area]), [
    ['a', 'new', 'Layers point one way', null],
    ['b', 'new', 'Layers point one way', 'src/orders/api'],
    ['c', 'new', 'No cycles', 'src/orders/api'],
    ['d', 'new', 'Layers point one way', 'src/orders/api'],
  ])

  w.state.access = { read: true, change: false }
  assert.equal((await w.detail()).project.canEdit, false)
  await assert.rejects(w.start(), hasCode('PROJECT_CHANGE_REFUSED'))
  w.state.access = { read: false, change: false }
  await assert.rejects(w.detail(), hasCode('PROJECT_NOT_FOUND'))
})

inWorld('a stored access token is never sent to another repository', async (w) => {
  await w.start()
  assert.deepEqual(w.state.tokens, ['pat_1'])
  const change = (repository: string, token?: string | null) =>
    setReviewRepository(w.deps, w.actor, 'req', w.project.id, { host: 'github', repository, branch: 'main', token })
      .then((saved) => saved.repository.hasToken)
  assert.equal(await change('northwind/orders'), true)
  assert.equal(await change('elsewhere/orders'), false)
  assert.equal(await change('elsewhere/orders', 'pat_2'), true)
  assert.equal(await change('elsewhere/orders', null), false)
})

inWorld('an import makes one ticket for each finding, in an epic for each severity', async (w) => {
  await w.start()
  await ignoreFindings(w.deps, w.actor, 'req', w.project.id, { findingIds: ['d'], ignored: true })
  const made = await importFindings(w.deps, w.actor, 'req', w.project.id, { groupBy: 'severity' })
  assert.deepEqual([made.tickets.map((ticket) => ticket.findingId), made.remaining], [['b', 'c', 'a'], 0],
    'the worst last, which a board shows on top')
  assert.deepEqual(made.epics.map((epic) => epic.title), ['Architecture review: High', 'Architecture review: Critical'])
  assert.equal(w.state.announced.length, 1)

  const tasks = await w.tasks()
  assert.deepEqual(tasks.map((task) => [task.title, task.parentTask?.title ?? null, task.priority]), [
    ['Architecture review: High', null, 'high'],
    ['Problem b', 'Architecture review: High', 'high'],
    ['Problem c', 'Architecture review: High', 'high'],
    ['Architecture review: Critical', null, 'urgent'],
    ['Problem a', 'Architecture review: Critical', 'urgent'],
  ])
  const body = tasks.find((task) => task.title === 'Problem b')!.detail ?? ''
  assert.match(body, /The module does b\.[\s\S]*A change breaks two features\.[\s\S]*`src\/orders\/api\/route\.ts:12`/)
  assert.match(body, new RegExp(`/projects/${w.project.id}/architecture/findings/b`))

  const again = await importFindings(w.deps, w.actor, 'req', w.project.id, { groupBy: 'severity' })
  assert.deepEqual([again.tickets, again.epics, again.remaining], [[], [], 0])
  const detail = await w.detail()
  assert.deepEqual(detail.findings.map((row) => row.decision), ['ticket', 'ticket', 'ticket', 'ignored'])
  assert.equal(detail.findings[3]?.ignored?.by, 'Owner')
  assert.deepEqual(detail.project.open, { critical: 1, high: 2, medium: 0, low: 0 })
  assert.match(detail.findings[0]?.ticket?.key ?? '', /-\d+$/)
})

inWorld('two imports at once make nothing twice', async (w) => {
  await w.start()
  const both = await Promise.all([1, 2].map(() =>
    importFindings(w.deps, w.actor, 'req', w.project.id, { groupBy: 'rule' })))
  assert.equal(both.flatMap((made) => made.tickets).length, 4)
  const tasks = await w.tasks()
  assert.deepEqual(tasks.map((task) => task.title).sort(), [
    'Architecture review: Layers point one way', 'Architecture review: No cycles',
    'Problem a', 'Problem b', 'Problem c', 'Problem d',
  ])
  const epics = tasks.filter((task) => !task.parentTask).map((task) => [task.title, task.priority]).sort()
  assert.deepEqual(epics, [
    ['Architecture review: Layers point one way', 'urgent'], ['Architecture review: No cycles', 'high'],
  ], 'an epic is as pressing as the worst finding in it')
})

inWorld('chosen findings go into the epic already open, under the name it was given', async (w, prisma) => {
  await w.start()
  const key = 'architecture|severity|high'
  const first = await importFindings(w.deps, w.actor, 'req', w.project.id, {
    findingIds: ['b'], groupBy: 'severity', epicTitles: { [key]: 'Prověrka architektury: vysoká' },
  })
  const second = await importFindings(w.deps, w.actor, 'req', w.project.id, { findingIds: ['c'], groupBy: 'severity' })
  assert.deepEqual([first.epics[0]?.title, second.epics[0]?.taskId], ['Prověrka architektury: vysoká', first.epics[0]?.taskId])

  // A closed epic is finished work: what is found later starts a new one.
  await prisma.task.update({ where: { id: first.epics[0]!.taskId }, data: { status: 'done' } })
  w.state.findings.push(finding('e', { severity: 'high' }))
  const third = await importFindings(w.deps, w.actor, 'req', w.project.id, { findingIds: ['e'], groupBy: 'severity' })
  assert.notEqual(third.epics[0]?.taskId, first.epics[0]?.taskId)
  await assert.rejects(
    importFindings(w.deps, w.actor, 'req', w.project.id, { findingIds: ['gone', 'b'], groupBy: 'none' }),
    hasCode('FINDING_NOT_FOUND'))
})

inWorld('the next review remembers what was decided, and asks again about a problem whose ticket was closed', async (w, prisma) => {
  await w.start()
  await importFindings(w.deps, w.actor, 'req', w.project.id, { findingIds: ['a', 'b'], groupBy: 'none' })
  await ignoreFindings(w.deps, w.actor, 'req', w.project.id, { findingIds: ['c'], ignored: true })
  const closed = await prisma.deepTestFindingTicket.findFirstOrThrow({ where: { projectId: w.project.id, findingId: 'b' } })
  await prisma.task.update({ where: { id: closed.taskId }, data: { status: 'done' } })

  // The same problems, found again under new ids.
  await w.start()
  w.state.findings = w.state.findings.slice(0, 4).map((row) => ({ ...row, id: `${row.id}2`, investigation_id: 'inv-job-2', job_id: 'job-2' }))
  const detail = await w.detail()
  assert.deepEqual(detail.findings.map((row) => [row.id, row.decision]), [
    ['a2', 'ticket'], ['b2', 'new'], ['c2', 'ignored'], ['d2', 'new'],
  ])

  assert.deepEqual(await ignoreFindings(w.deps, w.actor, 'req', w.project.id, { findingIds: ['a2', 'd2'], ignored: true }),
    { changed: 1, withTicket: 1 })
  assert.deepEqual(await ignoreFindings(w.deps, w.actor, 'req', w.project.id, { findingIds: ['c2'], ignored: false }),
    { changed: 1, withTicket: 0 })
  assert.equal((await getFindingDetail(w.deps, w.actor, 'req', w.project.id, 'c2')).finding.decision, 'new')
})

inWorld('one finding gets one ticket, however often it is asked for, and stops being ignored', async (w) => {
  await w.start()
  await ignoreFindings(w.deps, w.actor, 'req', w.project.id, { findingIds: ['d'], ignored: true })
  const first = await ensureFindingTicket(w.deps, w.actor, 'req', w.project.id, 'd')
  const second = await ensureFindingTicket(w.deps, w.actor, 'req', w.project.id, 'd')
  assert.deepEqual([second.taskId, second.key], [first.taskId, first.key])
  assert.equal((await getFindingDetail(w.deps, w.actor, 'req', w.project.id, 'd')).finding.decision, 'ticket')
})
