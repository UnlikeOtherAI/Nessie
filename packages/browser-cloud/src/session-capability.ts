import type { Prisma, PrismaClient } from '@prisma/client'
import { AT_REST_SECRET_PURPOSE, openSecret, sealSecret } from '@nessie/runtime'

/**
 * The session capability at rest.
 *
 * A cloud browser is driven over one CDP connect URL, and that URL used to live
 * only in the worker process that opened it. A run that suspends for the
 * cross-origin write approval is re-enqueued and claimed by *any* worker, where
 * the pool held nothing: the run could not drive the browser, could not reopen
 * it (`SESSION_ALREADY_OPEN`), and the remote session billed to its TTL —
 * audit 8.1, docs/standards/horizontal-scaling/overview.md § 1.
 *
 * So the URL is persisted, and because it is a live-session bearer capability
 * it is persisted **sealed**: the same AES-256-GCM packing executor command
 * payloads use (`sealSecret`/`openSecret`, keyed by the at-rest key ring).
 * What an operator must assume follows from that and is stated in
 * docs/plans/2026-09-02-browserbase-cloud-browsers.md § 5a: a database read
 * plus the retained at-rest root yields a live browser handle, until the session is
 * released or its TTL expires — which is why the columns are cleared the
 * moment the browser stops being `active`, rather than at `released`. It is the
browser's (`cloud_browsers`), shared by every owner riding it.
 *
 * The origin gate rides along uninterpreted. It is not a secret, but it is the
 * input to the cross-origin write decision, so a worker that re-attaches must
 * rebuild it rather than start from an empty one that gates nothing.
 */

export type PersistedSessionCapability = {
  connectUrl: string
  /** The gate exactly as the worker serialised it; null when none is stored. */
  originGate: Prisma.JsonValue | null
}

/** Seal a connect URL for the `connect_capability_ciphertext` column. */
export const sealConnectCapability = (
  encryptionSecret: import('@nessie/runtime').EncryptionKeyRingInput,
  connectUrl: string,
): string => sealSecret(
  encryptionSecret,
  connectUrl,
  AT_REST_SECRET_PURPOSE.browserSessionCapability,
)

/**
 * What an owner's connection needs to re-attach, or null when it cannot be
 * driven from anywhere: the owner has left or passed its deadline, its browser
 * is not `active` or has no capability stored, or a ciphertext this
 * deployment's key ring cannot open. Null is deliberately the same answer for
 * all of them — the caller's job is to stop pretending it holds a browser, not
 * to explain which of them happened. The connect URL is the browser's, shared
 * by every owner; the gate is the owner's own.
 */
const loadCapability = async (
  prisma: Pick<PrismaClient, 'cloudBrowserSession'>,
  input: { sessionId: string; encryptionSecret: import('@nessie/runtime').EncryptionKeyRingInput; now?: Date },
  releaseOnly = false,
): Promise<PersistedSessionCapability | null> => {
  const row = await prisma.cloudBrowserSession.findFirst({
    where: { id: input.sessionId, status: 'active', browser: { status: 'active' } },
    select: {
      originGate: true,
      expiresAt: true,
      browser: { select: { connectCapabilityCiphertext: true, expiresAt: true } },
    },
  })
  const ciphertext = row?.browser.connectCapabilityCiphertext
  if (!row || !ciphertext) return null
  const now = (input.now ?? new Date()).getTime()
  if (!releaseOnly && (row.expiresAt.getTime() <= now || row.browser.expiresAt.getTime() <= now)) return null
  try {
    return {
      connectUrl: openSecret(
        input.encryptionSecret,
        ciphertext,
        AT_REST_SECRET_PURPOSE.browserSessionCapability,
      ),
      originGate: row.originGate ?? null,
    }
  } catch {
    // A retired at-rest root, or a truncated column. Either way this worker
    // cannot drive the session; the gate then reads as absent, which escalates.
    return null
  }
}

/** Live-driving lookup never opens an expired capability. */
export const loadSessionCapability = (
  prisma: Pick<PrismaClient, 'cloudBrowserSession'>,
  input: { sessionId: string; encryptionSecret: import('@nessie/runtime').EncryptionKeyRingInput; now?: Date },
): Promise<PersistedSessionCapability | null> => loadCapability(prisma, input)

/** Release only: capture an expired owner's last tabs before stopping it. */
export const loadSessionReleaseCapability = (
  prisma: Pick<PrismaClient, 'cloudBrowserSession'>,
  input: { sessionId: string; encryptionSecret: import('@nessie/runtime').EncryptionKeyRingInput },
): Promise<PersistedSessionCapability | null> => loadCapability(prisma, input, true)

/**
 * Write the gate back after it changed in the driving worker. Scoped to
 * `active` so a release racing a navigation cannot resurrect a cleared row.
 */
export const persistOriginGate = async (
  prisma: Pick<PrismaClient, 'cloudBrowserSession'>,
  input: { sessionId: string; originGate: Prisma.InputJsonValue },
): Promise<void> => {
  await prisma.cloudBrowserSession.updateMany({
    where: { id: input.sessionId, status: 'active' },
    data: { originGate: input.originGate },
  })
}
