import type { FastifyInstance } from 'fastify'
import { FinanceNativeIdSchema, type AuthorizedActionContext } from '@nessie/schemas'
import { z } from 'zod'

import { FinanceNativeAccessError } from '../services/finance-native-access.js'
import type { FinanceProposalGrantCheck } from '../services/finance-proposals.js'
import { financeProposalFor } from '../services/finance-proposal-registry.js'
import { applicationProposals } from '../services/finance-native-proposals/application.js'
import { settlementRecordingProposals, type SettlementProposalPort } from '../services/finance-native-proposals/settlement.js'
import { agentGrantDeps } from '../services/mcp-agent/agent-connection-grant.js'
import { admitAgentTeam, agentConnectionTeams } from '../services/mcp-agent/agent-teams.js'
import { admitStandingTeam, standingPathTeam, TeamDirectoryError } from '../services/mcp-agent/standing-teams.js'
import { createFinanceNativeRouteBoundary, parseFinanceNativeTransport as parse } from './finance-native-boundary.js'
import { createFinanceNativeReviewedServices } from './finance-native-composition.js'
import { FinanceNativeHumanDeclarationSchema } from '@nessie/schemas/finance-native-legal'
import type { DocumentProposalPort } from '../services/finance-native-proposals/documents.js'
import type { MailProposalPort } from '../services/finance-native-proposals/mail.js'
import type { RouteDeps } from './types.js'
import type { AssociationProposalPort } from '../services/finance-native-proposals/debt-adjustments.js'
import { registerFinanceDebtAdjustmentProposalRoutes } from './finance-debt-adjustment-proposals.js'

const params = z.object({ proposalId: z.string().uuid().transform(value => value.toLowerCase()) }).strict()
const review = z.object({ decision: z.enum(['approved', 'declined']),
  intentHash: z.string().regex(/^[0-9a-f]{64}$/),
  declaration: FinanceNativeHumanDeclarationSchema.optional(),
}).strict()
const empty = z.object({}).strict()

/** Re-admit the stored program's exact team. The check never becomes the effect's actor. */
export const verifyFinanceProposalOrigin = (
  deps: RouteDeps, human: AuthorizedActionContext,
): FinanceProposalGrantCheck =>
  async credentialId => verifyCredentialTeam(deps, human, credentialId)

async function verifyCredentialTeam(deps: RouteDeps, human: AuthorizedActionContext, credentialId: string) {
  const prisma = deps.prisma
  const credential = await prisma.agentAccessCredential.findFirst({ where: { id: credentialId,
    userId: human.actor.actorId, revokedAt: null, expiresAt: { gt: new Date() } } })
  const teamId = human.tenant.teamId
  if (!credential || !teamId) throw new FinanceNativeAccessError('authority_denied')
  const verifierInput = { ...human, actionContext: { ...human.actionContext, agentCredentialId: credentialId } }
  const grants = agentGrantDeps(deps)
  if (credential.allTeams) {
    try {
      const path = human.actionContext.uoaIdentity?.teamId ?? teamId
      for (const team of await standingPathTeam(prisma, credential, grants, path)) {
        const admitted = await admitStandingTeam(deps, grants, verifierInput, team)
        if (admitted?.tenant.teamId === teamId && admitted.tenant.organizationId === human.tenant.organizationId) return
      }
    } catch (error) {
      if (!(error instanceof TeamDirectoryError)) throw error
      throw new FinanceNativeAccessError(error.retryable ? 'authority_unavailable' : 'authority_denied')
    }
  } else {
    const team = (await agentConnectionTeams(prisma, credential, false)).find(entry => entry.teamId === teamId)
    if (team) {
      const admitted = await admitAgentTeam(prisma, { base: verifierInput, team }, deps.authorizeUoa, grants)
      if (admitted.ok && admitted.actorContext.tenant.organizationId === human.tenant.organizationId) return
      if (!admitted.ok && admitted.code === 'UOA_AUTHORIZATION_UNAVAILABLE')
        throw new FinanceNativeAccessError('authority_unavailable')
    }
  }
  throw new FinanceNativeAccessError('authority_denied')
}

export function registerFinanceProposalRoutes(app: FastifyInstance, deps: RouteDeps,
  settlement: () => SettlementProposalPort = () => createFinanceNativeReviewedServices(deps).settlements,
  lifecycle: () => DocumentProposalPort = () => createFinanceNativeReviewedServices(deps).lifecycle,
  mail: () => MailProposalPort = () => createFinanceNativeReviewedServices(deps).delivery,
  association: () => AssociationProposalPort = () => createFinanceNativeReviewedServices(deps).association) {
  const run = createFinanceNativeRouteBoundary(deps)
  registerFinanceDebtAdjustmentProposalRoutes(app, deps)
  const path = '/api/v1/finance/proposals/:proposalId'
  app.get(path, (request, reply) => run(request, reply, false, async actor => {
    const target = parse(params, request.params, reply)
    if (!target || !parse(empty, request.query, reply)) return undefined
    return (await financeProposalFor(deps.prisma, actor, target.proposalId)).read(deps.prisma, actor, target.proposalId)
  }))
  app.post(path + '/decision', (request, reply) => run(request, reply, true, async actor => {
    const target = parse(params, request.params, reply)
    if (!target || !parse(empty, request.query, reply)) return undefined
    const body = parse(review, request.body, reply)
    if (!body) return undefined
    const service = await financeProposalFor(deps.prisma, actor, target.proposalId,
      settlement, lifecycle, mail, association, deps.fileService)
    if (service.view.resourceType === 'finance_books') throw new FinanceNativeAccessError('person_required')
    return service.decide(deps.prisma, actor, target.proposalId, body.decision, body.intentHash,
      verifyFinanceProposalOrigin(deps, actor), body.declaration)
  }))
  const list = z.object({ ledgerId: FinanceNativeIdSchema }).strict()
  app.get('/api/v1/finance/native/settlements/proposals', (request, reply) => run(request, reply, false, async actor => {
    const query = parse(list, request.query, reply)
    if (!query) return undefined
    return settlementRecordingProposals().list(deps.prisma, actor, {
      path: ['intent', 'command', 'ledgerId'], equals: query.ledgerId,
    })
  }))
  app.get('/api/v1/finance/native/allocations/proposals', (request, reply) => run(request, reply, false, async actor => {
    const query = parse(list, request.query, reply)
    if (!query) return undefined
    const rows = await Promise.all(Object.values(applicationProposals).map(service => service.list(deps.prisma, actor, {
      path: ['intent', 'command', 'ledgerId'], equals: query.ledgerId,
    })))
    return rows.flat().sort((a, b) => b.expiresAt.localeCompare(a.expiresAt)).slice(0, 25)
  }))
}
