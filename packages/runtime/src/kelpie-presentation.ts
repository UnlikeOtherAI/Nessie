import { Prisma, type PrismaClient } from '@prisma/client'
import { KelpiePresentationSchema, PERSON_MESSAGE_AUTHORSHIP, type KelpieOwner } from '@nessie/schemas'
import { z } from 'zod'

export type KelpiePresentationScope = { owner: KelpieOwner; requesterUserId: string; organizationId: string;
  teamId: string; threadId: string; clientId: string }
const scopeSql = (scope: KelpiePresentationScope) => Prisma.sql`t.kelpie_client_id = ${scope.clientId}::uuid
  AND t.kelpie_presentation->>'ownerIssuer' = ${scope.owner.issuer}
  AND t.kelpie_presentation->>'ownerSubject' = ${scope.owner.subject}
  AND t.kelpie_presentation->>'requesterUserId' = ${scope.requesterUserId}
  AND t.kelpie_presentation->>'organizationId' = ${scope.organizationId}
  AND t.kelpie_presentation->>'teamId' = ${scope.teamId}
  AND t.kelpie_presentation->>'threadId' = ${scope.threadId}`
const liveRun = Prisma.sql`r.status = 'running' AND r.cancel_requested_at IS NULL AND r.pause_requested_at IS NULL`
type Row = { tool_call_id: string; client_id: string; thread_id: string; expires_at: Date;
  status: string; device_id: string | null }

export const kelpieBrowserFromMessage = (metadata: Prisma.JsonValue | undefined):
{ clientId: string; installationId?: string } | null => {
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata) || metadata.authorship !== PERSON_MESSAGE_AUTHORSHIP) return null
  const client = z.string().uuid().safeParse(metadata.nativeBrowserClientId)
  if (!client.success) return null
  const installation = z.string().uuid().safeParse(metadata.nativeBrowserInstallationId)
  return { clientId: client.data, ...(installation.success ? { installationId: installation.data } : {}) }
}

export const kelpieSendingBrowser = async (db: PrismaClient, input: { messageId?: string | null; threadId: string },
  requesterUserId: string): Promise<{ clientId: string; installationId?: string } | null> => {
  if (!input.messageId) return null
  const message = await db.message.findFirst({ where: { id: input.messageId, threadId: input.threadId,
    userId: requesterUserId, role: 'user', deletedAt: null }, select: { metadata: true } })
  return kelpieBrowserFromMessage(message?.metadata)
}

export const kelpieSendingClientId = async (db: PrismaClient, input: { messageId: string; threadId: string },
  requesterUserId: string): Promise<string | null> => {
  const browser = await kelpieSendingBrowser(db, input, requesterUserId)
  return browser?.clientId ?? null
}

/** A person's immutable composer context selects the document, never model arguments. */
export const createKelpiePresentation = async (db: PrismaClient, input: Omit<KelpiePresentationScope, 'clientId'> & {
  messageId: string; runId: string; toolCallId: string;
}) => {
  const clientId = await kelpieSendingClientId(db, input, input.requesterUserId)
  if (!clientId) throw new Error('This message has no built-in Browser on its sending device. Choose a connected browser.')
  const scope = { ...input, clientId }
  await db.$executeRaw(Prisma.sql`UPDATE tool_calls t
    SET
      kelpie_client_id = ${clientId}::uuid,
      kelpie_status = 'pending',
      kelpie_expires_at = now() + interval '30 seconds',
      kelpie_presentation = jsonb_build_object(
        'threadId', r.thread_id::text,
        'teamId', ${input.teamId}::text,
        'organizationId', ${input.organizationId}::text,
        'requesterUserId', ${input.requesterUserId}::text,
        'ownerIssuer', ${input.owner.issuer}::text,
        'ownerSubject', ${input.owner.subject}::text,
        'deviceId', NULL
      )
    FROM runs r
    WHERE t.id = ${input.toolCallId}::uuid
      AND t.run_id = r.id
      AND t.tool_name = 'kelpie_browsers'
      AND t.kelpie_client_id IS NULL
      AND r.id = ${input.runId}::uuid
      AND r.thread_id = ${input.threadId}::uuid
      AND ${liveRun}`)
  const row = await readKelpiePresentation(db, scope, input.toolCallId)
  if (!row) throw new Error('The Browser request is no longer active.')
  return { scope, request: KelpiePresentationSchema.parse({ id: row.tool_call_id, clientId: row.client_id,
    threadId: row.thread_id, expiresAt: row.expires_at.toISOString() }) }
}

export const readKelpiePresentation = async (db: PrismaClient, scope: KelpiePresentationScope, id: string) => {
  const rows = await db.$queryRaw<Row[]>(Prisma.sql`SELECT
      t.id AS tool_call_id,
      t.kelpie_client_id AS client_id,
      (t.kelpie_presentation->>'threadId') AS thread_id,
      t.kelpie_expires_at AS expires_at,
      t.kelpie_status AS status,
      (t.kelpie_presentation->>'deviceId') AS device_id
    FROM tool_calls t JOIN runs r ON r.id = t.run_id
    WHERE t.id = ${id}::uuid AND ${scopeSql(scope)} AND ${liveRun} AND t.kelpie_expires_at > now()`)
  return rows[0] ?? null
}

export const pendingKelpiePresentations = async (db: PrismaClient, scope: KelpiePresentationScope) => {
  const rows = await db.$queryRaw<Row[]>(Prisma.sql`SELECT
      t.id AS tool_call_id,
      t.kelpie_client_id AS client_id,
      (t.kelpie_presentation->>'threadId') AS thread_id,
      t.kelpie_expires_at AS expires_at,
      t.kelpie_status AS status,
      (t.kelpie_presentation->>'deviceId') AS device_id
    FROM tool_calls t JOIN runs r ON r.id = t.run_id
    JOIN agents a ON a.id = r.agent_id
    WHERE ${scopeSql(scope)} AND ${liveRun} AND t.kelpie_expires_at > now() AND t.kelpie_status = 'pending'
      AND (a.tool_policy->>'kelpie_browsers') IS DISTINCT FROM 'false'
    ORDER BY t.kelpie_expires_at LIMIT 4`)
  return rows.map(row => KelpiePresentationSchema.parse({ id: row.tool_call_id, clientId: row.client_id,
    threadId: row.thread_id, expiresAt: row.expires_at.toISOString() }))
}

/** Only a fresh, same-owner gateway hello can acknowledge agent readiness. */
export const completeKelpiePresentation = async (db: PrismaClient, scope: KelpiePresentationScope,
  id: string, installationId: string | null): Promise<boolean> => {
  const changed = await db.$executeRaw(Prisma.sql`UPDATE tool_calls t
    SET
      kelpie_status = ${installationId ? 'ready' : 'failed'},
      kelpie_presentation = jsonb_set(
        t.kelpie_presentation,
        '{deviceId}',
        CASE WHEN d.id IS NULL THEN 'null'::jsonb ELSE to_jsonb(d.id::text) END
      )
    FROM runs r JOIN agents a ON a.id = r.agent_id
    LEFT JOIN kelpie_devices d ON d.owner_issuer = ${scope.owner.issuer} AND d.owner_subject = ${scope.owner.subject}
      AND d.installation_id = ${installationId}::uuid AND d.revoked_at IS NULL AND d.lifecycle = 'ready'
      AND d.last_seen_at > now() - interval '35 seconds' AND 'browser.control.v1' = ANY(d.capabilities)
    WHERE r.id = t.run_id AND t.id = ${id}::uuid AND ${scopeSql(scope)} AND ${liveRun}
      AND t.kelpie_expires_at > now() AND t.kelpie_status = 'pending'
      AND (a.tool_policy->>'kelpie_browsers') IS DISTINCT FROM 'false'
      AND (${installationId}::uuid IS NULL OR d.id IS NOT NULL)`)
  if (Number(changed) === 1) return true
  const row = await readKelpiePresentation(db, scope, id)
  return !!row && (installationId ? row.status === 'ready' && !!row.device_id
    && (await db.$queryRaw<Array<{ id: string }>>(Prisma.sql`SELECT id FROM kelpie_devices
      WHERE id = ${row.device_id}::uuid AND installation_id = ${installationId}::uuid
        AND owner_issuer = ${scope.owner.issuer} AND owner_subject = ${scope.owner.subject}`)).length === 1 : row.status === 'failed')
}
