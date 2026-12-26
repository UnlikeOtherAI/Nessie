import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import type { PrismaClient } from '@prisma/client'
import { selectedTeamIdOf } from '@nessie/db'
import type { EncryptionKeyRingInput } from '@nessie/runtime'

import {
  canonicalJsonStringify,
  diffJson,
  formatDeltaEtag,
  parseDeltaEtagHash,
  sha256Hex,
} from './codec.js'
import {
  isCacheablePostRoute,
  isNativeDeltaEligible,
  NATIVE_DELTA_BASE_HASH_HEADER,
  NATIVE_DELTA_BASE_HEADER,
  NATIVE_DELTA_HASH_HEADER,
  NATIVE_DELTA_HEADER,
  NATIVE_DELTA_MODE_HEADER,
  NATIVE_DELTA_VERSION,
  NATIVE_DELTA_VERSION_HEADER,
  normalizeRequestUrl,
} from './policy.js'
import {
  loadNativeDeltaSnapshot,
  MAX_SNAPSHOT_BYTES,
  saveNativeDeltaSnapshot,
  touchNativeDeltaSnapshot,
} from './store.js'

const PATCH_BENEFIT_RATIO = 0.85
const DELTA_VARY_TOKENS = [
  'Authorization',
  'X-Nessie-Native-Delta',
  'X-Nessie-Delta-Base',
  'Accept-Language',
] as const

const singleHeader = (value: string | string[] | undefined): string => {
  if (typeof value === 'string') return value.trim()
  if (Array.isArray(value) && typeof value[0] === 'string') return value[0].trim()
  return ''
}

const appendVaryHeader = (reply: FastifyReply): void => {
  const existing = reply.getHeader('vary')
  const rawList = Array.isArray(existing)
    ? existing.flatMap((v) => String(v).split(','))
    : typeof existing === 'string'
      ? existing.split(',')
      : []
  const seen = new Set<string>()
  const merged: string[] = []
  for (const token of [...rawList, ...DELTA_VARY_TOKENS]) {
    const trimmed = token.trim()
    if (!trimmed) continue
    const lower = trimmed.toLowerCase()
    if (seen.has(lower)) continue
    seen.add(lower)
    merged.push(trimmed)
  }
  reply.header('Vary', merged.join(', '))
}

const isJsonPayload = (reply: FastifyReply, payload: unknown): payload is string | Buffer => {
  if (typeof payload !== 'string' && !Buffer.isBuffer(payload)) return false
  const contentType = String(reply.getHeader('content-type') ?? '').toLowerCase()
  return contentType.includes('application/json')
}

const parseRequestBodyHash = (request: FastifyRequest, cleanPath: string): string => {
  if (!isCacheablePostRoute(request.method.toUpperCase(), cleanPath)) return ''
  return sha256Hex(canonicalJsonStringify(request.body ?? null))
}

const requestVariantKey = (request: FastifyRequest): string =>
  singleHeader(request.headers['accept-language'])

const etagMatchesHash = (header: string, targetHash: string): boolean => {
  if (!header) return false
  return header
    .split(',')
    .some((part) => parseDeltaEtagHash(part) === targetHash)
}

/**
 * Native-app-only delta response hook.
 *
 * Activates exclusively when a request carries `X-Nessie-Native-Delta: 1`.
 * Runs in Fastify `onSend` *after* every route handler's live auth, selected-team
 * boundary, permission, and disclosure checks have completed, so it never bypasses
 * authorization or leaks cross-team/cross-user state.
 */
export const registerNativeDeltaHook = (
  app: FastifyInstance,
  deps: { prisma: PrismaClient; encryptionKeyRing: EncryptionKeyRingInput },
): void => {
  app.addHook('onSend', async (request, reply, payload) => {
    if (singleHeader(request.headers[NATIVE_DELTA_HEADER]) !== NATIVE_DELTA_VERSION) {
      return payload
    }
    if (reply.statusCode !== 200) return payload
    // Never snapshot build-evidence variants carrying stop.proof secrets or no-store responses.
    if (singleHeader(request.headers['x-nessie-build-evidence'])) return payload
    const cacheControl = String(reply.getHeader('cache-control') ?? '')
    if (/\bno-store\b/i.test(cacheControl)) return payload
    if (!isNativeDeltaEligible(request.method, request.url)) return payload
    const routePattern = request.routeOptions?.url
    if (typeof routePattern === 'string' && routePattern.startsWith('/api/') && !isNativeDeltaEligible(request.method, routePattern)) {
      return payload
    }

    const actor = request.actorContext
    if (!actor) return payload
    if (!isJsonPayload(reply, payload)) return payload

    const rawText = typeof payload === 'string' ? payload : payload.toString('utf8')
    const rawBytes = Buffer.byteLength(rawText, 'utf8')
    // Guard event loop before JSON.parse / canonicalization on oversized bodies.
    if (rawBytes === 0 || rawBytes > MAX_SNAPSHOT_BYTES) return payload

    let parsed: unknown
    try {
      parsed = JSON.parse(rawText) as unknown
    } catch {
      return payload
    }

    const method = request.method.toUpperCase()
    const canonical = canonicalJsonStringify(parsed)
    const contentHash = sha256Hex(canonical)
    const etag = formatDeltaEtag(contentHash)
    const normalizedUrl = normalizeRequestUrl(request.url)
    const qIdx = normalizedUrl.indexOf('?')
    const cleanPath = qIdx < 0 ? normalizedUrl : normalizedUrl.slice(0, qIdx)
    const teamId = selectedTeamIdOf(actor.tenant)
    const scopeHash = sha256Hex([
      actor.tenant.organizationId,
      teamId,
      actor.actor.actorType,
      actor.actor.actorId,
    ].join('|'))
    const requestHash = sha256Hex([
      method,
      normalizedUrl,
      parseRequestBodyHash(request, cleanPath),
      requestVariantKey(request),
    ].join('|'))

    reply.header('ETag', etag)
    reply.header(NATIVE_DELTA_HASH_HEADER, contentHash)
    reply.header(NATIVE_DELTA_VERSION_HEADER, NATIVE_DELTA_VERSION)
    appendVaryHeader(reply)

    const clientEtag = singleHeader(request.headers['if-none-match'])
    const clientBaseId = singleHeader(request.headers[NATIVE_DELTA_BASE_HEADER])

    const sendNotModified = (baseId: string | null) => {
      if (baseId) reply.header(NATIVE_DELTA_BASE_HEADER, baseId)
      reply.header(NATIVE_DELTA_MODE_HEADER, 'not-modified')
      // RFC 9110 reserves 304 for GET/HEAD; cacheable POST queries return 200 with sentinel.
      if (method !== 'GET') {
        reply.removeHeader('content-length')
        return '{"$d":"nm"}'
      }
      reply.code(304)
      reply.removeHeader('content-length')
      reply.removeHeader('content-type')
      return null
    }

    if (etagMatchesHash(clientEtag, contentHash)) {
      const alive = clientBaseId
        ? await touchNativeDeltaSnapshot(deps.prisma, { id: clientBaseId, scopeHash, requestHash })
        : false
      const resolvedBaseId = alive
        ? clientBaseId
        : await saveNativeDeltaSnapshot(deps.prisma, deps.encryptionKeyRing, {
            scopeHash,
            requestHash,
            contentHash,
            canonicalJson: canonical,
          })
      return sendNotModified(resolvedBaseId)
    }

    const previous = clientBaseId
      ? await loadNativeDeltaSnapshot(deps.prisma, deps.encryptionKeyRing, {
          id: clientBaseId,
          scopeHash,
          requestHash,
        })
      : null

    // Proxy-proof fallback: if a proxy stripped If-None-Match but preserved X-Nessie-Delta-Base
    // and the underlying content is unchanged, still return not-modified!
    if (previous && previous.contentHash === contentHash) {
      await touchNativeDeltaSnapshot(deps.prisma, { id: previous.id, scopeHash, requestHash })
      return sendNotModified(previous.id)
    }

    const nextBaseId = await saveNativeDeltaSnapshot(deps.prisma, deps.encryptionKeyRing, {
      scopeHash,
      requestHash,
      contentHash,
      canonicalJson: canonical,
    })
    if (nextBaseId) {
      reply.header(NATIVE_DELTA_BASE_HEADER, nextBaseId)
    }

    if (previous) {
      const patch = diffJson(previous.value, parsed)
      const patchText = JSON.stringify(patch)
      const patchBytes = Buffer.byteLength(patchText, 'utf8')
      if (patchBytes < rawBytes * PATCH_BENEFIT_RATIO) {
        reply.header(NATIVE_DELTA_MODE_HEADER, 'patch')
        reply.header(NATIVE_DELTA_BASE_HASH_HEADER, previous.contentHash)
        reply.removeHeader('content-length')
        return patchText
      }
    }

    reply.header(NATIVE_DELTA_MODE_HEADER, 'full')
    return payload
  })
}
