import assert from 'node:assert/strict'
import test from 'node:test'
import type { AdminHostNotice, AdminHostShell } from '../admin-host'
import { answer, meOf } from './core-fixtures'
import { stage } from './service-fixtures'
import { ANNOUNCEMENT_MS, Announcements } from './services/announcements'
import { RECORD_MS, RecordReader, timeZoneService } from './services/person'
import { PersonRecord } from './session/person-record'

const BANNER = '/api/v1/billing-platform/announcements/banner'
const NEWS = '/api/v1/billing-platform/news'
const CLOSED = 'nessie.announcement.dismissedRevision'

const banner = (revision: string, linkUrl: string | null = null) =>
  ({ id: 'current', text: `Text ${revision}`, linkUrl, active: true, revision, updatedAt: '2026-12-24T00:00:00.000Z' })

/** The news asks the shell for nothing but notices. */
const shellThatNotes = (notices: AdminHostNotice[]): AdminHostShell => {
  const unused = (): never => { throw new Error('The news does not ask the shell for this.') }
  return {
    notice: notice => { notices.push(notice) },
    renew: unused, sessionRefused: unused, signOut: unused, switchTeam: unused, meChanged: unused,
    pictureChanged: unused,
  }
}

const published = (version: number, more: object = {}) => ({
  articles: [{ id: 'story', title: `Story ${version}`, publicationVersion: version }],
  unreadCount: 1, notificationsMuted: false, ...more,
})

const announced = async (stored: Record<string, string> = {}) => {
  const set = await stage()
  set.answers[BANNER] = () => answer(banner('one', '/news'))
  set.answers[NEWS] = () => answer({ articles: [], unreadCount: 3, notificationsMuted: false })
  const notices: AdminHostNotice[] = []
  const announcements = new Announcements({
    front: set.front, report: set.report,
    storage: {
      getItem: key => Promise.resolve(stored[key] ?? null),
      setItem: (key, value) => {
        stored[key] = value
        return Promise.resolve()
      },
    },
  })
  announcements.attach({ ...set, adminShell: shellThatNotes(notices) })
  return { ...set, announcements, notices, stored }
}

test('a publication that arrives is said once, and not while muted or being read', async () => {
  const { announcements, answers, context, navigation, notices, pass, rest } = await announced()
  answers[NEWS] = () => answer(published(1))
  announcements.service.start(context)
  await rest()
  assert.equal(notices.length, 0)
  answers[NEWS] = () => answer(published(2))
  await pass(ANNOUNCEMENT_MS)
  await pass(ANNOUNCEMENT_MS)
  assert.deepEqual(notices.map(notice => notice.body), ['Story 2'])
  answers[NEWS] = () => answer(published(3, { notificationsMuted: true }))
  await pass(ANNOUNCEMENT_MS)
  navigation.open('/news')
  answers[NEWS] = () => answer(published(4))
  await pass(ANNOUNCEMENT_MS)
  assert.equal(notices.length, 1)
})

test('an announcement stays until the person closes it, and comes back when it says something else', async () => {
  const { announcements, answers, context, messages, pass, rest, stored } = await announced()
  let heard = 0
  announcements.subscribe(() => { heard += 1 })
  announcements.service.start(context)
  assert.equal(announcements.getState(), null)
  await rest()
  assert.deepEqual(announcements.getState(), { text: 'Text one', link: '/news', revision: 'one' })
  await pass(ANNOUNCEMENT_MS)
  assert.equal(heard, 1)
  announcements.close()
  assert.equal(announcements.getState(), null)
  assert.equal(stored[CLOSED], 'one')
  await pass(ANNOUNCEMENT_MS)
  assert.equal(announcements.getState(), null)
  answers[BANNER] = () => answer(banner('two'))
  await pass(ANNOUNCEMENT_MS)
  assert.deepEqual(announcements.getState(), { text: 'Text two', link: null, revision: 'two' })
  assert.deepEqual(messages(), [])
})

test('one that was closed before is not shown again, and one taken back goes away', async () => {
  const closed = await announced({ [CLOSED]: 'one' })
  closed.announcements.service.start(closed.context)
  await closed.rest()
  assert.equal(closed.announcements.getState(), null)

  const { announcements, answers, context, pass, rest } = await announced()
  announcements.service.start(context)
  await rest()
  answers[BANNER] = () => answer(null)
  await pass(ANNOUNCEMENT_MS)
  assert.equal(announcements.getState(), null)
})

test('the news says how much of it is unread, and is asked again when the person leaves it', async () => {
  const { announcements, answers, chrome, context, navigation, rest } = await announced()
  announcements.service.start(context)
  await rest()
  assert.equal(chrome.getState().unreadNews, 3)
  navigation.open('/news')
  answers[NEWS] = () => answer({ articles: [], unreadCount: 0, notificationsMuted: false })
  await rest()
  assert.equal(chrome.getState().unreadNews, 3)
  navigation.back()
  await rest()
  assert.equal(chrome.getState().unreadNews, 0)
})

test('an announcement does not outlive the session it was read in', async () => {
  const { announcements, context, listening, rest } = await announced()
  const stop = announcements.service.start(context)
  await rest()
  stop()
  assert.equal(announcements.getState(), null)
  assert.equal(listening(), 0)
})

test('the record is read again while the app is in front, and only a new one draws anything', async () => {
  const set = await stage()
  const { answers, context, pass, rest, store } = set
  let me = meOf()
  answers['/api/auth/me'] = () => answer(me)
  const reader = new RecordReader({ front: set.front, report: set.report })
  reader.attach({ record: new PersonRecord(store, context.request) })
  let changes = 0
  store.subscribe(() => { changes += 1 })
  reader.service.start(context)
  await rest()
  assert.equal(changes, 0)
  me = meOf({ sections: ['channels'] })
  await pass(RECORD_MS)
  assert.equal(changes, 1)
  assert.deepEqual(store.session()?.me.context.allowedSections, ['channels'])
})

const SCOPED = '/api/v1/workflows/settings/scoped'
const WRITE = `${SCOPED}/clock.timeZone`

const zoned = async (setting: Record<string, unknown>) => {
  const set = await stage()
  let zone: string | null = 'Europe/Prague'
  set.answers[SCOPED] = () => answer({ settings: [{ key: 'clock.timeZone', ...setting }] })
  set.answers[WRITE] = () => answer({ settings: [] })
  const service = timeZoneService({ deviceZone: () => zone, report: set.report })
  const written = () => set.sent.filter(({ method }) => method === 'PUT').map(({ body }) => body)
  return { ...set, service, written, travel: (next: string | null) => { zone = next } }
}
const following = (timeZone: string) => ({ scope: 'user', locked: false, value: { timeZone, followsDevice: true } })

test('a person without a time zone of their own gets the one of this device, once', async () => {
  const { context, foreground, messages, rest, sent, service, written } = await zoned({ value: null, setAtScope: null })
  service.start(context)
  await rest()
  assert.equal(sent[0]?.path, `${SCOPED}?keys=clock.timeZone&scope=user&teamId=team-1`)
  assert.deepEqual(written(), [following('Europe/Prague')])
  await foreground(false)
  await foreground(true)
  assert.equal(written().length, 1)
  assert.deepEqual(messages(), [])
})

test("the team's time zone is no choice of the person", async () => {
  const { context, rest, service, written } = await zoned({ value: { timeZone: 'Europe/Prague' }, setAtScope: 'team' })
  service.start(context)
  await rest()
  assert.equal(written().length, 1)
})

test('a time zone that follows the device moves with it, and a chosen one never does', async () => {
  const moving = await zoned({ value: { timeZone: 'Europe/Prague', followsDevice: true }, setAtScope: 'user' })
  moving.service.start(moving.context)
  await moving.rest()
  assert.deepEqual(moving.written(), [])
  moving.travel('Asia/Tokyo')
  await moving.foreground(true)
  assert.deepEqual(moving.written(), [following('Asia/Tokyo')])

  const chosen = await zoned({ value: { timeZone: 'Europe/London' }, setAtScope: 'user' })
  chosen.service.start(chosen.context)
  await chosen.rest()
  assert.deepEqual(chosen.written(), [])
})

test('a refusal is not repeated, and a server that was away is asked again', async () => {
  const refused = await zoned({ value: null, setAtScope: null })
  refused.answers[WRITE] = () => answer({ code: 'FORBIDDEN' }, 403)
  refused.service.start(refused.context)
  await refused.rest()
  await refused.foreground(true)
  assert.equal(refused.written().length, 1)
  assert.deepEqual(refused.messages(), ['The server answered 403 (FORBIDDEN).'])

  const away = await zoned({ value: null, setAtScope: null })
  away.answers[WRITE] = () => answer({ code: 'UNAVAILABLE' }, 503)
  away.service.start(away.context)
  await away.rest()
  away.answers[WRITE] = () => answer({ settings: [] })
  await away.foreground(true)
  await away.foreground(true)
  assert.equal(away.written().length, 2)
})
