import assert from 'node:assert/strict'
import test from 'node:test'

import {
  describeFlightSearch,
  FlightSearchArgsSchema,
  kiwiRpcMessage,
  kiwiSearchArguments,
  readKiwiSearch,
} from '../src/run/pa-tools/flight-search.js'
import { sniffPictureMime } from '../src/run/pa-tools/web-picture-save.js'

/*
 * The travel tools a family's Atlas uses (docs/standards/travel-search.md):
 * a search is sent to Kiwi.com as its own `search-flight` names it, and its
 * answer comes back as one line per itinerary, cheapest first, with the
 * booking link and the destination picture; a saved picture is trusted by its
 * bytes, never by what the server says it is.
 */

test('a search goes to Kiwi.com in its own names and date format, with nothing left undefined', () => {
  const args = FlightSearchArgsSchema.parse({
    adultHoldBags: [1, 0], adults: 2, children: 2, currency: 'gbp', departureDate: '2027-02-11',
    flyFrom: 'GLA', flyTo: 'ALC', returnDate: '2027-02-14',
  })
  assert.deepEqual(kiwiSearchArguments(args), {
    adults: 2, adults_hold_bags: [1, 0], children: 2, currency: 'GBP', departureDate: '11/02/2027',
    flyFrom: 'GLA', flyTo: 'ALC', returnDate: '14/02/2027', sort: 'price',
  })
  assert.equal(FlightSearchArgsSchema.safeParse({ departureDate: '11/02/2027', flyFrom: 'GLA', flyTo: 'ALC' })
    .success, false, 'a date is written YYYY-MM-DD')
})

test('the answer is one line per itinerary, with its price, times, bags, booking link and picture', () => {
  const text = describeFlightSearch({
    currency: 'GBP', itineraries: [{
      baggage: { cabinBag: 0, checkedBag: 0, personalItem: 4 },
      bookingUrl: 'https://kiwi.com/u/example', imageId: 'alicante_es',
      inbound: { arrivalTime: '2027-02-14T23:35:00', departureTime: '2027-02-14T21:25:00', route: ['ALC', 'PIK'],
        segments: [{ carrierName: 'Ryanair', flightNumber: 'FR694' }], stops: 0 },
      outbound: { arrivalTime: '2027-02-11T10:25:00', departureTime: '2027-02-11T06:25:00', route: ['PIK', 'ALC'],
        segments: [{ carrierName: 'Ryanair', flightNumber: 'FR691' }], stops: 0 },
      priceFormatted: '289 GBP',
    }], query: 'GLA → ALC', resultsCount: 15,
  }, 8)
  const [, , line] = text.split('\n')
  assert.match(line!, /^1\. 289 GBP · out Thu 11 Feb 06:25 → Thu 11 Feb 10:25 PIK→ALC \(direct, Ryanair FR691\)/)
  assert.match(line!, /back Sun 14 Feb 21:25/)
  assert.match(line!, /bags included in total: 4 personal, 0 cabin, 0 hold/)
  assert.match(line!, /book: https:\/\/kiwi\.com\/u\/example/)
  assert.match(line!, /destination picture: https:\/\/images\.kiwi\.com\/photos\/600x600\/alicante_es\.jpg/)
  assert.match(describeFlightSearch({ itineraries: [] }, 8), /^No flights found/)
})

test('Kiwi.com\'s answer is read whole from its event, and an empty one is never read as no flights', () => {
  const message = { id: 1, jsonrpc: '2.0', result: { structuredContent: { itineraries: [] } } }
  const json = JSON.stringify(message, null, 1)
  const [first, ...rest] = json.split('\n')
  const event = ['event: message', `data: ${first}`, ...rest.map((line) => `data: ${line}`), '', ''].join('\n')
  assert.deepEqual(kiwiRpcMessage(event), message, 'an event whose data spans several lines')
  assert.deepEqual(kiwiRpcMessage(JSON.stringify(message)), message, 'a plain JSON answer')
  assert.throws(() => kiwiRpcMessage(''), /empty answer/)
  assert.throws(() => kiwiRpcMessage('event: message\ndata: {"jsonrpc"'), /could not read/)
})

test('only an answer that lists its itineraries is a search; a missing or unreadable result is an error', () => {
  assert.deepEqual(readKiwiSearch({ result: { structuredContent: { itineraries: [] } } }).itineraries, [],
    'an empty list is a search that found nothing')
  assert.throws(() => readKiwiSearch({ result: { content: [] } }), /empty result/)
  assert.throws(() => readKiwiSearch({ result: { content: [{ text: 'not json' }] } }), /could not read/)
  assert.throws(() => readKiwiSearch({ result: { structuredContent: {} } }), /does not read/,
    'a result without its itineraries is a changed answer, never "no flights"')
  assert.throws(() => readKiwiSearch({ error: { message: 'rate limited' } }), /refused the search: rate limited/)
})

test('a picture is recognised by its first bytes, whatever its address or content type says', () => {
  assert.equal(sniffPictureMime(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0])), 'image/png')
  assert.equal(sniffPictureMime(Buffer.from([0xff, 0xd8, 0xff, 0xe0])), 'image/jpeg')
  assert.equal(sniffPictureMime(Buffer.from('GIF89a......', 'latin1')), 'image/gif')
  assert.equal(sniffPictureMime(Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBP')])),
    'image/webp')
  assert.equal(sniffPictureMime(Buffer.from('<!doctype html><html>')), null)
})
