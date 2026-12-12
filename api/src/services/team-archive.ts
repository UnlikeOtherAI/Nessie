import { createHmac, timingSafeEqual } from 'node:crypto'
import type { PrismaClient } from '@prisma/client'
import { z } from 'zod'
import { invalidateUoaLiveCaches, requestUoaOrganization, revokeCapturedUoaCredentials } from '@nessie/runtime'
import { loadUoaSettings, type UoaRosterDeps, type UoaRosterTeam } from '@nessie/team-admin'

const TicketSchema = z.object({ purpose: z.literal('team-archive-receipt-v1'), requestId: z.string().uuid(),
  organizationId: z.string().min(1), teamId: z.string().min(1), actorSubject: z.string().min(1),
  externalOrgId: z.string().min(1), externalTeamId: z.string().min(1), expiresAt: z.number().int(),
}).strict()
export type TeamArchiveTicket = z.infer<typeof TicketSchema>

const mac = (body: string, secret: string): string => createHmac('sha256', secret)
  .update('nessie.team-archive-receipt.v1\0').update(body).digest('base64url')

/** A read-only receipt capability; it can never substitute for archive admission. */
export const signTeamArchiveTicket = (input: Omit<TeamArchiveTicket, 'purpose' | 'expiresAt'>,
  secret: string, now = Date.now()): string => {
  const body = Buffer.from(JSON.stringify(TicketSchema.parse({ ...input,
    purpose: 'team-archive-receipt-v1', expiresAt: now + 7 * 86400_000 }))).toString('base64url')
  return `${body}.${mac(body, secret)}`
}

export const verifyTeamArchiveTicket = (token: string, secret: string, now = Date.now()): TeamArchiveTicket | null => {
  if (token.length > 4096) return null
  try {
    const [body, signature, extra] = token.split('.')
    if (!body || !signature || extra) return null
    const expected = Buffer.from(mac(body, secret)), actual = Buffer.from(signature)
    if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return null
    const ticket = TicketSchema.parse(JSON.parse(Buffer.from(body, 'base64url').toString('utf8')))
    return ticket.expiresAt > now ? ticket : null
  } catch { return null }
}

const ReceiptSchema = z.object({ id: z.string().uuid(), organisation_id: z.string().min(1),
  team_id: z.string().min(1), status: z.enum(['STOPPING_BILLING', 'ARCHIVED']),
  access_stopped: z.literal(true), billing_stopped: z.boolean(), deletion_held: z.literal(true),
  permanently_deleted: z.literal(false), archived_at: z.string().datetime(),
  billing_stopped_at: z.string().datetime().nullable(),
}).refine(row => (row.status === 'ARCHIVED') === (row.billing_stopped && row.billing_stopped_at !== null))

const requestSettings = () => {
  const settings = loadUoaSettings()
  if (!settings.clientSecret) throw new Error('UOA_ARCHIVE_NOT_CONFIGURED')
  return { authBaseUrl: settings.baseUrl, clientSecret: settings.clientSecret,
    configUrl: settings.configUrl, sourceDomain: settings.domain }
}

const checkedReceipt = (value: unknown, ticket: TeamArchiveTicket) => {
  const row = ReceiptSchema.parse(value)
  if (row.id !== ticket.requestId || row.organisation_id !== ticket.externalOrgId
    || row.team_id !== ticket.externalTeamId) throw new Error('UOA_ARCHIVE_RECEIPT_MISMATCH')
  return row
}

export const archiveUoaTeam = async (ticket: TeamArchiveTicket, deps: UoaRosterDeps) => checkedReceipt(
  await requestUoaOrganization(requestSettings(), `/org/organisations/${encodeURIComponent(ticket.externalOrgId)}`
    + `/teams/${encodeURIComponent(ticket.externalTeamId)}/archive`, {
      method: 'POST', body: { request_id: ticket.requestId, deletion_held: true },
    }, deps), ticket)

export const readUoaTeamArchive = async (ticket: TeamArchiveTicket, deps: UoaRosterDeps) => checkedReceipt(
  await requestUoaOrganization(requestSettings(), `/domain/team-archives/${ticket.requestId}`,
    { method: 'GET', includeConfigUrl: false }, deps), ticket)

/** Consume the authoritative archive using the existing exact-proof withdrawal.
 * No team lifecycle or membership snapshot is persisted in Nessie.
 */
export const retireArchivedTeamAccess = async (prisma: PrismaClient, team: UoaRosterTeam): Promise<void> => {
  let remaining = true
  while (remaining) {
    remaining = await prisma.$transaction(async tx => {
      const proofs = await tx.uoaAssuranceCredential.findMany({ where: {
        organizationId: team.externalOrgId, teamId: team.externalTeamId, revokedAt: null,
      }, orderBy: { id: 'asc' }, take: 20, select: { id: true } })
      await revokeCapturedUoaCredentials(tx, proofs.map(proof => proof.id), new Date())
      return proofs.length === 20
    }, { timeout: 20_000 })
  }
  invalidateUoaLiveCaches(team.externalOrgId)
}
