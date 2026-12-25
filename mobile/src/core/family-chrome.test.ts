import assert from 'node:assert/strict'
import test from 'node:test'
import { DEFAULT_NATIVE_SHELL_PRESENTATION } from '../components/native-shell-presentation'
import type { MeResponse } from './contract'
import { answer, meOf } from './core-fixtures'
import { navigationCopy } from './navigation/copy'
import { familyChromeModel, familyColumnWidth, familyPlace, familyTabOf } from './navigation/family-chrome'
import { FAMILY_MORE } from './navigation/family-tabs'
import { sectionsFor } from './navigation/sections'
import { stage } from './service-fixtures'
import { FAMILY_LOOK_MS, FamilyLookWatch, familyPeople } from './services/family-look'

const PEOPLE = '/api/v1/tasks/assignees'
const COPY = navigationCopy('en-GB')
const inFamily = (context: object = {}): MeResponse =>
  ({ ...meOf(), context: { ...meOf().context, teamInterface: 'family', ...context } }) as MeResponse
const member = inFamily()
const young = inFamily({ supervised: true, ageBand: '6-7' })
const drawn = (over: object = {}) => ({
  ...DEFAULT_NATIVE_SHELL_PRESENTATION,
  nativeAccount: { ...DEFAULT_NATIVE_SHELL_PRESENTATION.nativeAccount, userId: 'ada', name: 'Ada Lovelace' }, ...over,
})

test('a phone gets its own tabs and everything else behind More, a young child no More at all', () => {
  const { tabs, barCount } = sectionsFor('family', member, COPY)
  const model = familyChromeModel(tabs, barCount, 'family-lists', 'bar', drawn())
  assert.deepEqual(model.tabs, ['home', 'chat', 'lists', 'calendar'])
  assert.equal(model.selected, 'lists')
  assert.ok(model.more.includes('me') && !model.more.includes('more'))
  const child = sectionsFor('family', young, COPY)
  assert.ok(child.tabs.every(({ key }) => key !== FAMILY_MORE))
  assert.deepEqual(familyChromeModel(child.tabs, child.barCount, 'family-home', 'bar', drawn()).more, [])
})

test('the numbers of the chrome are the sections’ own, and the person stands in their colour', () => {
  const { tabs, barCount } = sectionsFor('family', member, COPY)
  const model = familyChromeModel(tabs, barCount, 'family-home', 'column', drawn({
    attentionBadges: { 'family-chat': 5, 'family-home': 0, channels: 9 },
    family: { view: 'grown-up', people: [{ id: 'ada', name: 'Ada', colour: 'green' }] },
  }))
  assert.deepEqual(model.waiting, { chat: 5 })
  assert.deepEqual(model.reader, { id: 'ada', name: 'Ada', colour: 'green' })
})

test('the sections stand in a bar, a column of icons or a column of names, by width', () => {
  assert.equal(familyPlace({ width: 390, wide: false }), 'bar')
  assert.equal(familyPlace({ width: 834, wide: true }), 'narrow')
  assert.equal(familyPlace({ width: 1194, wide: true }), 'column')
  assert.equal(familyColumnWidth('bar', 'young'), 0)
  assert.ok(familyColumnWidth('column', 'young') > familyColumnWidth('column', 'grown-up'))
  assert.equal(familyTabOf('lists'), 'family-lists')
  assert.equal(familyTabOf('ledger'), null)
})

test('everybody keeps one colour: the one they chose, or their turn in the order of their ids', () => {
  const rows = [{ id: 'c', displayName: 'Cy' }, { id: 'a', displayName: 'Ann', colour: 'orange' },
    { id: 'b', displayName: 'Bo', colour: 'no-such-colour' }, { displayName: 'Nobody' }]
  const people = familyPeople(rows)
  assert.deepEqual(people.map(({ id }) => id), ['a', 'b', 'c'])
  assert.equal(people[0]?.colour, 'orange')
  assert.equal(new Set(people.map(({ colour }) => colour)).size, 3)
  assert.deepEqual(familyPeople([...rows].reverse()), people)
})

test('whose screens they are is known at once, and the colours follow and are read again', async () => {
  const set = await stage({ me: young })
  let colour = 'green'
  set.answers[PEOPLE] = () => answer([{ id: 'ada', displayName: 'Ada', colour }])
  const watch = new FamilyLookWatch({ front: set.front, report: set.report })
  watch.attach(set)
  const stop = watch.service.start(set.context)
  assert.deepEqual(set.chrome.getState().family, { view: 'young', people: [] })
  await set.rest()
  assert.equal(set.chrome.getState().family?.people[0]?.colour, 'green')
  colour = 'pink'
  await set.pass(FAMILY_LOOK_MS)
  assert.equal(set.chrome.getState().family?.people[0]?.colour, 'pink')
  stop()
  assert.equal(set.listening(), 0)
})
