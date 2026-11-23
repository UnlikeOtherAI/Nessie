import { safeFetch } from '@nessie/runtime'
import { z } from 'zod'

import type { BuiltinToolRuntimeContext, ToolExecutionResult } from '../tool-types.js'
import { truncate } from '../tool-util.js'
import { runWebPictureSaveTool } from './web-picture-save.js'

/*
 * `flight_search`: live flight prices from Kiwi.com's public flight search
 * (docs/standards/travel-search.md). Kiwi.com publishes it as a remote MCP
 * server that needs no sign-in; one `tools/call` of its `search-flight` is one
 * read-only search. Nothing is booked or held, and the only data sent is the
 * search itself: places, dates, how many travellers and bags.
 */

const KIWI_MCP_URL = 'https://mcp.kiwi.com'
const KIWI_TIMEOUT_MS = 45_000
const DEFAULT_LIMIT = 8

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'a date as YYYY-MM-DD')
const count = z.coerce.number().int().min(0).max(9)
const bagList = z.array(z.coerce.number().int().min(0).max(2)).max(9)
const hour = z.coerce.number().int().min(0).max(23)

export const FlightSearchArgsSchema = z.object({
  flyFrom: z.string().trim().min(1).max(100),
  flyTo: z.string().trim().min(1).max(100),
  departureDate: isoDate,
  departureDateTo: isoDate.optional(),
  returnDate: isoDate.optional(),
  returnDateTo: isoDate.optional(),
  nightsFrom: z.coerce.number().int().min(0).max(60).optional(),
  nightsTo: z.coerce.number().int().min(0).max(60).optional(),
  adults: z.coerce.number().int().min(1).max(9).default(1),
  children: count.optional(),
  infants: count.optional(),
  adultHoldBags: bagList.optional(),
  adultCabinBags: bagList.optional(),
  childHoldBags: bagList.optional(),
  childCabinBags: bagList.optional(),
  currency: z.string().trim().regex(/^[A-Za-z]{3}$/).transform((value) => value.toUpperCase()).optional(),
  maxStops: z.coerce.number().int().min(0).max(3).optional(),
  departureHourFrom: hour.optional(),
  departureHourTo: hour.optional(),
  returnHourFrom: hour.optional(),
  returnHourTo: hour.optional(),
  oneForCity: z.boolean().optional(),
  sort: z.enum(['price', 'duration', 'quality', 'date']).optional(),
  limit: z.coerce.number().int().min(1).max(15).default(DEFAULT_LIMIT),
}).strip()
export type FlightSearchArgs = z.infer<typeof FlightSearchArgsSchema>

/** Kiwi.com takes dd/mm/yyyy. */
const kiwiDate = (value: string): string => {
  const [year, month, day] = value.split('-')
  return `${day}/${month}/${year}`
}

/** The search as Kiwi.com's `search-flight` names its arguments. */
export const kiwiSearchArguments = (args: FlightSearchArgs): Record<string, unknown> => {
  const defined = (entries: Record<string, unknown>) =>
    Object.fromEntries(Object.entries(entries).filter(([, value]) => value !== undefined))
  return defined({
    adults: args.adults,
    adults_hand_bags: args.adultCabinBags,
    adults_hold_bags: args.adultHoldBags,
    children: args.children,
    children_hand_bags: args.childCabinBags,
    children_hold_bags: args.childHoldBags,
    currency: args.currency,
    departureDate: kiwiDate(args.departureDate),
    departureDateTo: args.departureDateTo ? kiwiDate(args.departureDateTo) : undefined,
    dtime_from: args.departureHourFrom,
    dtime_to: args.departureHourTo,
    flyFrom: args.flyFrom,
    flyTo: args.flyTo,
    infants: args.infants,
    max_sector_stopovers: args.maxStops,
    nights_in_dst_from: args.nightsFrom,
    nights_in_dst_to: args.nightsTo,
    one_for_city: args.oneForCity,
    ret_dtime_from: args.returnHourFrom,
    ret_dtime_to: args.returnHourTo,
    returnDate: args.returnDate ? kiwiDate(args.returnDate) : undefined,
    returnDateTo: args.returnDateTo ? kiwiDate(args.returnDateTo) : undefined,
    sort: args.sort ?? 'price',
  })
}

const SegmentSchema = z.object({
  carrierName: z.string().optional(), flightNumber: z.string().optional(),
}).passthrough()
const LegSchema = z.object({
  departureTime: z.string(), arrivalTime: z.string(), stops: z.number().optional(),
  route: z.array(z.string()).optional(), segments: z.array(SegmentSchema).optional(),
}).passthrough()
const ItinerarySchema = z.object({
  priceFormatted: z.string().optional(), price: z.number().optional(),
  bookingUrl: z.string().optional(), imageId: z.string().optional(),
  baggage: z.object({ personalItem: z.number(), cabinBag: z.number(), checkedBag: z.number() }).partial().optional(),
  outbound: LegSchema, inbound: LegSchema.optional(),
}).passthrough()
const SearchResultSchema = z.object({
  query: z.string().optional(), currency: z.string().optional(), resultsCount: z.number().optional(),
  // Required: an answer without its itineraries is a changed or broken answer, never "no flights".
  itineraries: z.array(ItinerarySchema), error: z.unknown().optional(),
}).passthrough()
export type KiwiSearchResult = z.infer<typeof SearchResultSchema>

const when = (iso: string): string => {
  const date = new Date(`${iso}Z`)
  if (Number.isNaN(date.getTime())) return iso
  const day = date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC', weekday: 'short' })
  return `${day} ${iso.slice(11, 16)}`
}

const leg = (label: string, value: z.infer<typeof LegSchema>): string => {
  const route = value.route?.join('→') ?? ''
  const stops = value.stops === 0 ? 'direct' : `${value.stops ?? '?'} stop(s)`
  const flights = (value.segments ?? []).map((segment) =>
    [segment.carrierName, segment.flightNumber].filter(Boolean).join(' ')).filter(Boolean).join(', ')
  return `${label} ${when(value.departureTime)} → ${when(value.arrivalTime)} ${route} (${stops}${flights ? `, ${flights}` : ''})`
}

/** The result as lines the model reads: one itinerary each, cheapest first as Kiwi.com sorted them. */
export const describeFlightSearch = (result: KiwiSearchResult, limit: number): string => {
  const shown = result.itineraries.slice(0, limit)
  if (!shown.length) {
    return `No flights found${result.query ? ` for ${result.query}` : ''}. Try other dates, airports or fewer stops.`
  }
  const lines = shown.map((item, index) => {
    const bags = item.baggage
      ? `bags included in total: ${item.baggage.personalItem ?? 0} personal, ${item.baggage.cabinBag ?? 0} cabin, `
        + `${item.baggage.checkedBag ?? 0} hold`
      : 'bags: not stated'
    return [
      `${index + 1}. ${item.priceFormatted ?? `${item.price ?? '?'} ${result.currency ?? ''}`.trim()}`,
      leg('out', item.outbound),
      ...(item.inbound ? [leg('back', item.inbound)] : []),
      bags,
      ...(item.bookingUrl ? [`book: ${item.bookingUrl}`] : []),
      ...(item.imageId ? [`destination picture: https://images.kiwi.com/photos/600x600/${item.imageId}.jpg`] : []),
    ].join(' · ')
  })
  return [
    `Kiwi.com, searched ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC: ${result.query ?? ''}`.trim(),
    `${result.resultsCount ?? shown.length} result(s); showing ${shown.length}. Prices are for all the travellers `
      + 'searched and the bags listed; the airline\'s own site may differ.',
    ...lines,
  ].join('\n')
}

/** An answer that could not be read: retried once, then reported as a failed search, never as no flights. */
class KiwiUnreadableAnswer extends Error {}

/** The JSON-RPC message in a body sent as JSON or as server-sent events, whose data may span several lines. */
export const kiwiRpcMessage = (body: string): unknown => {
  const trimmed = body.trim()
  if (!trimmed) throw new KiwiUnreadableAnswer('Kiwi.com sent an empty answer.')
  if (trimmed.startsWith('{')) {
    try {
      return JSON.parse(trimmed)
    } catch {
      throw new KiwiUnreadableAnswer('Kiwi.com sent an answer this search could not read.')
    }
  }
  for (const event of trimmed.split(/\r?\n\r?\n/)) {
    const data = event.split(/\r?\n/).filter((line) => line.startsWith('data:'))
      .map((line) => line.slice('data:'.length).replace(/^ /, '')).join('\n')
    if (!data) continue
    try {
      const message = JSON.parse(data) as { result?: unknown; error?: unknown }
      if (message.result !== undefined || message.error !== undefined) return message
    } catch {
      // A partial or keep-alive event; the answer is a later one.
    }
  }
  throw new KiwiUnreadableAnswer('Kiwi.com sent an answer this search could not read.')
}

/** The search's result out of the JSON-RPC message. */
const rpcResult = (message: unknown): unknown => {
  const parsed = message as {
    error?: { message?: string }
    result?: { isError?: boolean; structuredContent?: unknown; content?: { text?: string }[] }
  }
  if (parsed.error) throw new Error(`Kiwi.com refused the search: ${parsed.error.message ?? 'no reason given'}.`)
  const result = parsed.result
  if (!result) throw new KiwiUnreadableAnswer('Kiwi.com sent no result.')
  if (result.isError) throw new Error(`Kiwi.com could not search: ${result.content?.[0]?.text ?? 'no reason given'}.`)
  if (result.structuredContent !== undefined) return result.structuredContent
  const text = result.content?.[0]?.text
  if (!text) throw new KiwiUnreadableAnswer('Kiwi.com sent an empty result.')
  try {
    return JSON.parse(text)
  } catch {
    throw new KiwiUnreadableAnswer('Kiwi.com sent a result it could not read.')
  }
}

/** A JSON-RPC answer to `search-flight` as the search it reports; anything else is an error, never "no flights". */
export const readKiwiSearch = (message: unknown): KiwiSearchResult => {
  const parsed = SearchResultSchema.safeParse(rpcResult(message))
  if (!parsed.success) throw new Error('Kiwi.com answered in a form this search does not read.')
  if (parsed.data.error) throw new Error(`Kiwi.com could not search: ${JSON.stringify(parsed.data.error).slice(0, 300)}.`)
  return parsed.data
}

const askKiwi = async (args: FlightSearchArgs, signal?: AbortSignal): Promise<KiwiSearchResult> => {
  const response = await safeFetch(KIWI_MCP_URL, {
    body: JSON.stringify({ id: 1, jsonrpc: '2.0', method: 'tools/call',
      params: { arguments: kiwiSearchArguments(args), name: 'search-flight' } }),
    headers: { accept: 'application/json, text/event-stream', 'content-type': 'application/json' },
    method: 'POST',
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(KIWI_TIMEOUT_MS)])
      : AbortSignal.timeout(KIWI_TIMEOUT_MS),
  })
  if (!response.ok) throw new Error(`Kiwi.com flight search is unavailable (HTTP ${response.status}). Try again later.`)
  return readKiwiSearch(kiwiRpcMessage(await response.text()))
}

export const searchKiwiFlights = async (args: FlightSearchArgs, signal?: AbortSignal): Promise<KiwiSearchResult> => {
  try {
    return await askKiwi(args, signal)
  } catch (error) {
    // Several searches at once have drawn an empty answer that the same search a moment later did not.
    if (!(error instanceof KiwiUnreadableAnswer)) throw error
    await new Promise((resolve) => setTimeout(resolve, 1500))
    return await askKiwi(args, signal)
  }
}

export const runFlightSearchTool = async (
  context: Pick<BuiltinToolRuntimeContext, 'signal'>,
  raw: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const parsed = FlightSearchArgsSchema.safeParse(raw)
  if (!parsed.success) {
    throw new Error(`Not searched: ${parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`)
      .join('; ')}.`)
  }
  const args = parsed.data
  const result = await searchKiwiFlights(args, context.signal)
  return {
    inputSummary: `${args.flyFrom} → ${args.flyTo} from ${args.departureDate}`,
    outputPreview: truncate(describeFlightSearch(result, args.limit)),
    toolName: 'flight_search',
  }
}

/** The travel and web-picture tools, dispatched by table (`tools.ts`). */
export const TRAVEL_TOOL_RUNNERS: Readonly<Record<
  string,
  (context: BuiltinToolRuntimeContext, input: Record<string, unknown>) => Promise<ToolExecutionResult>
>> = {
  flight_search: runFlightSearchTool,
  web_picture_save: (context, input) => runWebPictureSaveTool(context, input),
}
