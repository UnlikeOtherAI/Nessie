import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'

import { DEV_SECTIONS, devMachinePath, devSessionLogPath, devTicketPath, parseDevRoute } from './dev/devRoutes'

const id = '46b2934f-1352-4474-9c10-4342d986b151'

test('every Dev address the app draws belongs to its screen', () => {
  assert.deepEqual(parseDevRoute('/dev/work'), { section: 'work', done: false })
  assert.deepEqual(parseDevRoute('/dev/work?view=done'), { section: 'work', done: true })
  assert.deepEqual(parseDevRoute('/dev/work?view=open'), { section: 'work', done: false })
  assert.deepEqual(parseDevRoute(`/dev/work/${id}`), { section: 'ticket', taskId: id })
  assert.deepEqual(parseDevRoute(`/dev/work/${id}/sessions/${id}`), { section: 'sessionLog', taskId: id, sessionId: id })
  assert.deepEqual(parseDevRoute('/dev/machines'), { section: 'machines' })
  assert.deepEqual(parseDevRoute('/dev/machines?view=capacity'), { section: 'machines' })
  assert.deepEqual(parseDevRoute(`/dev/computers/${id}?view=availability`), { section: 'machine', machineId: id })
})

test('the page keeps Dev\'s menu, failing CI, a native session and the tabs the app does not draw', () => {
  for (const address of [
    '/dev/machines?view=builds', '/dev/builds/job_00000000000000000000000000000001',
    '/dev', '/dev/failing-ci', `/dev/${id}/${id}`, '/dev/machines?view=monitor', `/dev/computers/${id}`,
    `/dev/computers/${id}?view=monitor`, `/dev/computers/${id}?view=sessions`, '/dev/work?view=open&x=1',
    `/dev/work/${id}?x=1`, '/dev//work', '/dev/work#top', '/comms/inbox', 'dev/work',
    `/dev/work/${id}/sessions`, `/dev/computers/${id}?view=availability&view=monitor`,
  ]) assert.equal(parseDevRoute(address), null, address)
})

test('addresses built for a row open the screen they name', () => {
  assert.equal(devTicketPath(id), `/dev/work/${id}`)
  assert.deepEqual(parseDevRoute(devSessionLogPath(id, 'a b/c')), { section: 'sessionLog', taskId: id, sessionId: 'a b/c' })
  assert.deepEqual(parseDevRoute(devMachinePath(id)), { section: 'machine', machineId: id })
  assert.equal(parseDevRoute(devMachinePath(id, 'monitor')), null)
})

test('the legacy Android preview advertises a subset of the installed screens', () => {
  const swift = readFileSync(join(import.meta.dirname, '../ios/DevRoute.swift'), 'utf8')
  const body = swift.slice(swift.indexOf('enum DevSection'), swift.indexOf('static var nativeSections'))
  const sections = new Set([...body.matchAll(/^\s*case (\w+)$/gm)].map(match => match[1]))
  for (const section of DEV_SECTIONS) assert.ok(sections.has(section), section)
})
