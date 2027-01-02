import { promisify } from 'node:util'
import { gunzip } from 'node:zlib'

import type { PrismaClient } from '@prisma/client'
import type { FastifyInstance } from 'fastify'
import { Reader, type CityResponse } from 'mmdb-lib'
import { safeFetch } from '@nessie/runtime'
import { PUBLIC_FORM_LOCATION_UNKNOWN, PublicFormLocationSchema, type PublicFormLocation } from '@nessie/schemas'

import { publicFormAddress } from './protection.js'

/**
 * Roughly where a public form's submit comes from
 * (docs/standards/public-form-location.md): the sender's address, looked up
 * in DB-IP's free City Lite database. This process holds the whole database
 * in memory, so no visitor's address is ever sent anywhere, and a lookup
 * neither waits nor fails: with no database yet, or no answer in it, the
 * place is unknown.
 *
 * DB-IP publishes an edition a month, with no account. It is fetched only
 * while some form records locations, and let go when none does.
 */

const CHECK_MS = 60_000
/** After a failed fetch: soon while there is no database at all, hourly while last month's still answers. */
const RETRY_EMPTY_MS = 5 * 60_000
const RETRY_HELD_MS = 60 * 60_000
const DOWNLOAD_TIMEOUT_MS = 5 * 60_000
/** The January 2027 edition is 59 MB packed and 124 MB unpacked. */
const PACKED_BYTES_MAX = 200 * 1024 * 1024
const UNPACKED_BYTES_MAX = 400 * 1024 * 1024

const unpack = promisify(gunzip)

type CityReader = { get: (ip: string) => CityResponse | null }

const editionUrl = (edition: string): string => `https://download.db-ip.com/free/dbip-city-lite-${edition}.mmdb.gz`

/** This month's edition, then last month's: a new one may appear a little into its month. */
export const cityDatabaseEditions = (now: Date): [string, string] => [
  now.toISOString().slice(0, 7),
  new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1)).toISOString().slice(0, 7),
]

/**
 * A place's name, without the part in brackets: the database writes a
 * district or a street there ("Berlin (Bezirk Mitte)", "Seoul (Eulji-ro)"),
 * and nothing finer than a city is kept.
 */
const placeName = (name: string | undefined): string | null => name?.replace(/\s*\(.*$/s, '').trim() || null

/** What a database's answer says, kept to city, region and country; its coordinates are never read. */
export const cityLocation = (found: CityResponse | null): PublicFormLocation => {
  const parsed = PublicFormLocationSchema.safeParse({
    city: placeName(found?.city?.names.en),
    country: found?.country?.iso_code ?? null,
    region: placeName(found?.subdivisions?.[0]?.names.en),
  })
  return parsed.success ? parsed.data : PUBLIC_FORM_LOCATION_UNKNOWN
}

const readBody = async (response: Response): Promise<Buffer> => {
  const parts: Uint8Array[] = []
  let size = 0
  for await (const part of response.body ?? []) {
    size += part.byteLength
    if (size > PACKED_BYTES_MAX) throw new Error('The city database is larger than expected.')
    parts.push(part)
  }
  return Buffer.concat(parts, size)
}

/** The edition opened, or null when DB-IP has not published it. */
const openEdition = async (edition: string, fetchImpl: typeof safeFetch): Promise<CityReader | null> => {
  const response = await fetchImpl(editionUrl(edition), { signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) })
  if (response.status === 404) {
    await response.body?.cancel()
    return null
  }
  if (!response.ok) {
    await response.body?.cancel()
    throw new Error(`The city database answered ${response.status}.`)
  }
  const unpacked = await unpack(await readBody(response), { maxOutputLength: UNPACKED_BYTES_MAX })
  const reader = new Reader<CityResponse>(unpacked)
  if (!/city/i.test(reader.metadata.databaseType)) throw new Error('The download is not a city database.')
  return reader
}

export type CityDatabase = {
  /** Where the address is, now and without failing. */
  locate: (ip: string) => PublicFormLocation
  /** Fetches, renews or lets go of the database as the forms need; safe to call at any time. */
  refresh: () => Promise<void>
}

export const createCityDatabase = (deps: {
  fetchImpl?: typeof safeFetch
  now?: () => Date
  /** Whether any form records locations. */
  wanted: () => Promise<boolean>
}): CityDatabase => {
  const fetchImpl = deps.fetchImpl ?? safeFetch
  const now = deps.now ?? (() => new Date())
  let held: { edition: string; reader: CityReader } | null = null
  let retryAt = 0
  let running: Promise<void> | null = null

  const renew = async (): Promise<void> => {
    if (!await deps.wanted()) {
      held = null
      return
    }
    const at = now()
    const editions = cityDatabaseEditions(at)
    if (held?.edition === editions[0] || at.getTime() < retryAt) return
    retryAt = at.getTime() + (held ? RETRY_HELD_MS : RETRY_EMPTY_MS)
    for (const edition of editions) {
      if (held?.edition === edition) return
      const reader = await openEdition(edition, fetchImpl)
      if (reader) {
        held = { edition, reader }
        return
      }
    }
    throw new Error('No edition of the city database is published.')
  }

  return {
    locate: (ip) => {
      try {
        return cityLocation(held?.reader.get(publicFormAddress(ip)) ?? null)
      } catch {
        return PUBLIC_FORM_LOCATION_UNKNOWN
      }
    },
    refresh: () => {
      running ??= renew().finally(() => { running = null })
      return running
    },
  }
}

/** Every replica keeps its own copy and checks each minute, so a form switched on anywhere is served by all of them. */
export const registerCityDatabase = (app: FastifyInstance, prisma: PrismaClient): CityDatabase => {
  const recording = { select: { id: true }, where: { recordLocation: true } } as const
  const database = createCityDatabase({
    wanted: async () => await prisma.contactForm.findFirst(recording) !== null
      || await prisma.newsletterSignupForm.findFirst(recording) !== null,
  })
  const check = () => {
    void database.refresh().catch((error: unknown) => {
      app.log.warn({ err: error }, 'The city database was not refreshed; form locations may be unknown.')
    })
  }
  let timer: NodeJS.Timeout | undefined
  app.addHook('onReady', async () => {
    check()
    timer = setInterval(check, CHECK_MS)
    timer.unref()
  })
  app.addHook('onClose', async () => { clearInterval(timer) })
  return database
}
