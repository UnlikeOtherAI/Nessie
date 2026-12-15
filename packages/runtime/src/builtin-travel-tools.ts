import type { BuiltinToolDefinition } from './builtin-tools-types.js'

export const FLIGHT_SEARCH_TOOL_ID = 'flight_search'

const date = (what: string) => ({ description: `${what}, as YYYY-MM-DD.`, type: 'string' })
const hour = (what: string) => ({ description: `${what} (0-23, local time).`, maximum: 23, minimum: 0, type: 'integer' })
const bags = (who: string, kind: string) => ({
  description: `${kind} bags per ${who}, one number for each (0-2 hold, 0-1 cabin), e.g. [1, 0].`,
  items: { type: 'integer' }, type: 'array',
})

/**
 * Live flight prices from Kiwi.com's public flight search
 * (docs/standards/travel-search.md). One read-only search; nothing is held or
 * booked. A result names the price Kiwi.com showed at that moment and the
 * link to book it there.
 */
export const FLIGHT_SEARCH_TOOL_DEFINITION: BuiltinToolDefinition = {
  category: 'web',
  description:
    'Search live flights on Kiwi.com for the given travellers and dates. Places can be airport codes or names. '
    + 'Give a range of departure dates, or a return date (or range), or nights at the destination, and the '
    + 'exact travellers: children are aged 2-11 and infants under 2 on the travel date. Add the bags the '
    + 'travellers need so the price includes them. For ideas, leave flyTo as a country or "anywhere" with '
    + 'oneForCity. Returns the cheapest itineraries first with times, stops, airlines, included bags, the price '
    + 'and its booking link. Prices are Kiwi.com\'s at the moment of the search and may differ on the airline\'s '
    + 'own site; nothing is booked or held.',
  id: FLIGHT_SEARCH_TOOL_ID,
  label: 'Flight Search',
  parameters: {
    properties: {
      flyFrom: { description: 'Where from: airport code, city or airport name. Several, comma-separated.', type: 'string' },
      flyTo: { description: 'Where to: airport code, city, country or "anywhere".', type: 'string' },
      departureDate: date('The earliest departure date'),
      departureDateTo: date('The latest departure date; leave it out for exactly departureDate'),
      returnDate: date('The earliest return date; leave it out for one way'),
      returnDateTo: date('The latest return date'),
      nightsFrom: { description: 'The fewest nights at the destination; makes it a return search.', type: 'integer' },
      nightsTo: { description: 'The most nights at the destination.', type: 'integer' },
      adults: { description: 'Travellers aged 12 or over (default 1).', minimum: 1, type: 'integer' },
      children: { description: 'Travellers aged 2-11.', minimum: 0, type: 'integer' },
      infants: { description: 'Travellers under 2.', minimum: 0, type: 'integer' },
      adultHoldBags: bags('adult', 'Hold'),
      adultCabinBags: bags('adult', 'Cabin'),
      childHoldBags: bags('child', 'Hold'),
      childCabinBags: bags('child', 'Cabin'),
      currency: { description: 'Price currency, e.g. GBP, EUR, CZK (default EUR).', type: 'string' },
      maxStops: { description: 'Most stops on each way; 0 for direct only.', minimum: 0, type: 'integer' },
      departureHourFrom: hour('Earliest outbound departure hour'),
      departureHourTo: hour('Latest outbound departure hour'),
      returnHourFrom: hour('Earliest return departure hour'),
      returnHourTo: hour('Latest return departure hour'),
      oneForCity: { description: 'Only the best result per destination city: for finding where to go.', type: 'boolean' },
      sort: { description: 'Order (default price).', enum: ['price', 'duration', 'quality', 'date'], type: 'string' },
      limit: { description: 'How many itineraries to return (1-15, default 8).', maximum: 15, minimum: 1, type: 'integer' },
    },
    required: ['flyFrom', 'flyTo', 'departureDate'],
    type: 'object',
  },
  safe: true,
  summary: 'Search live flight prices on Kiwi.com.',
}

export const TRAVEL_TOOL_DEFINITIONS: BuiltinToolDefinition[] = [FLIGHT_SEARCH_TOOL_DEFINITION]
