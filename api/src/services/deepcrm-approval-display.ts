import type { PrismaClient } from '@prisma/client'
import { selectedTeamIdOf } from '@nessie/db'
import { DeepCrmApprovalContextSchema, type ApprovalRequestRecord, type AuthorizedActionContext } from '@nessie/schemas'
import { readUoaOrganizationTeam, UoaRosterIdentityError, withUoaRosterSubjectAssertion,
  type LivePersonDisplayResolver, type UoaRosterDeps } from '@nessie/team-admin'
import type { UoaAssuranceResolver } from '@nessie/runtime'

export type DeepCrmApprovalDisplayDeps = {
  personDisplays: LivePersonDisplayResolver
  uoaAssuranceResolver?: UoaAssuranceResolver
  deepCrmRosterTransport?: Pick<UoaRosterDeps, 'fetchImpl' | 'resolveHost'>
}

/** Reuse an operation's preflight display read without borrowing labels if its stable subjects changed. */
export const applyPreparedDeepCrmDisplay = (
  row: ApprovalRequestRecord, prepared: ApprovalRequestRecord,
): ApprovalRequestRecord => {
  if (!row.context || !('deepCrm' in row.context)) return row
  const context = { ...row.context }
  delete context['deepCrm']
  const latest = DeepCrmApprovalContextSchema.safeParse(row.context['deepCrm'])
  if (!latest.success) return { ...row, context }
  const display = DeepCrmApprovalContextSchema.safeParse(prepared.context?.['deepCrm'])
  const matches = display.success && latest.data.requesterUserId === display.data.requesterUserId
    && latest.data.teamId === display.data.teamId && row.id === prepared.id
  return { ...row, context: { ...context, deepCrm: { ...latest.data,
    requesterName: matches && display.success ? display.data.requesterName : null,
    teamName: matches && display.success ? display.data.teamName : null } } }
}

/** Response-only labels for already-authorized cards, under the original viewer's exact team proof. */
export const projectDeepCrmApprovalDisplays = async (
  prisma: PrismaClient, rows: readonly ApprovalRequestRecord[], actor: AuthorizedActionContext,
  deps: DeepCrmApprovalDisplayDeps,
): Promise<ApprovalRequestRecord[]> => {
  const safeRows = rows.map(row => {
    if (!row.context || !('deepCrm' in row.context)) return row
    const context = { ...row.context }
    delete context['deepCrm']
    return { ...row, context }
  })
  const cards = rows.flatMap(row => {
    const parsed = DeepCrmApprovalContextSchema.safeParse(row.context?.['deepCrm'])
    return parsed.success ? [{ id: row.id, context: parsed.data }] : []
  })
  if (!cards.length) return safeRows
  const teamId = selectedTeamIdOf(actor.tenant)
  const organizationId = actor.tenant.organizationId
  if (cards.some(card => card.context.teamId !== teamId)) {
    throw new UoaRosterIdentityError('The approval is outside the selected team.')
  }
  const team = await prisma.team.findFirst({ where: { id: teamId, project: { organizationId } },
    select: { name: true, externalOrgId: true, externalTeamId: true,
      project: { select: { organization: { select: { externalOrgId: true } } } } } })
  if (!team) throw new UoaRosterIdentityError('The selected team is unavailable.')
  let teamName = team.name
  const externalOrgId = team.project.organization.externalOrgId
  if (externalOrgId) {
    const identity = actor.actionContext.uoaIdentity
    if (team.externalOrgId !== externalOrgId || !team.externalTeamId || !identity
      || identity.tokenVersion === null || identity.organizationId !== externalOrgId
      || identity.teamId !== team.externalTeamId) {
      throw new UoaRosterIdentityError('The selected team proof is unavailable.')
    }
    const scope = { externalOrgId, externalTeamId: team.externalTeamId }
    const proof = await withUoaRosterSubjectAssertion(scope, identity,
      { ...deps.deepCrmRosterTransport, assuranceResolver: deps.uoaAssuranceResolver })
    teamName = (await readUoaOrganizationTeam(scope, proof)).name
  }
  const people = await deps.personDisplays.resolve(prisma, { organizationId, teamId,
    identity: actor.actionContext.uoaIdentity, userIds: [...new Set(cards.map(card => card.context.requesterUserId))] })
  const names = new Map(people.map(person => [person.userId, person.displayName]))
  const byId = new Map(cards.map(card => [card.id, { ...card.context,
    requesterName: names.get(card.context.requesterUserId) ?? null, teamName }]))
  return safeRows.map(row => byId.has(row.id)
    ? { ...row, context: { ...row.context, deepCrm: byId.get(row.id) } } : row)
}
