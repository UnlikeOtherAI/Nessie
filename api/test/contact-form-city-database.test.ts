import assert from 'node:assert/strict'
import test from 'node:test'

import { PUBLIC_FORM_LOCATION_UNKNOWN } from '@nessie/schemas'

import {
  cityDatabaseEditions, createCityDatabase, type CityDatabase,
} from '../src/services/comms/public-forms/city-database.js'
import { CITY_RECORDS, cityEdition } from './contact-form-city-fixture.js'

/**
 * The city database a public form's locations come from
 * (docs/standards/public-form-location.md): what an address reads as, and
 * when the month's edition is fetched, kept and let go. Nothing leaves the
 * process.
 */

const EDITION = cityEdition(CITY_RECORDS)

const world = (answer: (edition: string) => Response | Promise<Response> = () => new Response(EDITION)) => {
  const state = { asked: [] as string[], now: new Date('2027-01-15T12:00:00Z'), wanted: true }
  const database: CityDatabase = createCityDatabase({
    fetchImpl: async (url) => {
      const edition = /\/dbip-city-lite-(\d{4}-\d{2})\.mmdb\.gz$/.exec(String(url))?.[1]
      assert.ok(edition, String(url))
      state.asked.push(edition)
      return answer(edition)
    },
    now: () => state.now,
    wanted: async () => state.wanted,
  })
  return { database, state }
}

test('an address reads as its city, region and country, in IPv4 and IPv6, and nothing finer', async () => {
  const { database } = world()
  await database.refresh()
  const london = { city: 'London', country: 'GB', region: 'England' }
  assert.deepEqual(database.locate('81.2.69.142'), london)
  assert.deepEqual(database.locate('::ffff:81.2.69.142'), london, 'IPv4 as a dual-stack socket names it')
  assert.deepEqual(database.locate('2a00:1028:83a0::1'), { city: 'Brno', country: 'CZ', region: 'South Moravian' },
    'the district in brackets is dropped, and no coordinates are kept')
  assert.deepEqual(database.locate('90.63.0.1'), { city: 'Seoul', country: 'KR', region: 'Seoul' })
})

test('an address the database does not know, or no address at all, is unknown', async () => {
  const { database } = world()
  assert.deepEqual(database.locate('81.2.69.142'), PUBLIC_FORM_LOCATION_UNKNOWN, 'before it is loaded')
  await database.refresh()
  for (const ip of ['10.0.0.1', '192.0.2.1', '::1', '2001:db8::1', 'not an address', '']) {
    assert.deepEqual(database.locate(ip), PUBLIC_FORM_LOCATION_UNKNOWN, ip)
  }
})

test('nothing is fetched until a form records locations, and the database is let go when none does', async () => {
  const { database, state } = world()
  state.wanted = false
  await database.refresh()
  assert.deepEqual(state.asked, [])
  state.wanted = true
  await Promise.all([database.refresh(), database.refresh()])
  await database.refresh()
  assert.deepEqual(state.asked, ['2027-01'], 'one fetch, however often it is asked')
  state.wanted = false
  await database.refresh()
  assert.deepEqual(database.locate('81.2.69.142'), PUBLIC_FORM_LOCATION_UNKNOWN)
})

test('a new month renews it; until that edition is out, last month’s answers', async () => {
  let published = '2027-01'
  const { database, state } = world((edition) =>
    (edition <= published ? new Response(EDITION) : new Response('', { status: 404 })))
  await database.refresh()
  state.now = new Date('2027-02-01T00:05:00Z')
  await database.refresh()
  assert.deepEqual(state.asked, ['2027-01', '2027-02'], 'the one already held is not fetched again')
  assert.equal(database.locate('81.2.69.142').city, 'London')
  await database.refresh()
  assert.equal(state.asked.length, 2, 'not asked again within the hour')
  published = '2027-02'
  state.now = new Date('2027-02-01T01:06:00Z')
  await database.refresh()
  await database.refresh()
  assert.deepEqual(state.asked, ['2027-01', '2027-02', '2027-02'])
  // A process started on the first of a month, before its edition is out.
  const fresh = world((edition) => (edition === '2027-01' ? new Response(EDITION) : new Response('', { status: 404 })))
  fresh.state.now = new Date('2027-02-01T00:05:00Z')
  await fresh.database.refresh()
  assert.deepEqual(fresh.state.asked, ['2027-02', '2027-01'])
  assert.equal(fresh.database.locate('81.2.69.142').city, 'London')
})

test('a failed or wrong download says so, keeps what is held and is tried again later', async () => {
  let answer: () => Response = () => new Response('down', { status: 503 })
  const { database, state } = world(() => answer())
  await assert.rejects(database.refresh(), /503/)
  assert.deepEqual(database.locate('81.2.69.142'), PUBLIC_FORM_LOCATION_UNKNOWN)
  await database.refresh()
  assert.equal(state.asked.length, 1, 'not asked again at once')
  state.now = new Date('2027-01-15T12:06:00Z')
  answer = () => new Response('not a database')
  await assert.rejects(database.refresh())
  state.now = new Date('2027-01-15T12:12:00Z')
  answer = () => new Response(cityEdition(CITY_RECORDS, 'DBIP-ASN-Lite'))
  await assert.rejects(database.refresh(), /not a city database/)
  state.now = new Date('2027-01-15T12:18:00Z')
  answer = () => new Response(EDITION)
  await database.refresh()
  assert.equal(database.locate('81.2.69.142').city, 'London')
  state.now = new Date('2027-02-03T00:00:00Z')
  answer = () => new Response('down', { status: 503 })
  await assert.rejects(database.refresh())
  assert.equal(database.locate('81.2.69.142').city, 'London', 'last month’s still answers')
})

test('the editions asked for are this month’s and last month’s, over a new year too', () => {
  assert.deepEqual(cityDatabaseEditions(new Date('2027-01-01T00:00:00Z')), ['2027-01', '2026-12'])
  assert.deepEqual(cityDatabaseEditions(new Date('2027-03-31T23:59:59Z')), ['2027-03', '2027-02'])
})
