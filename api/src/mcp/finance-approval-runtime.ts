import { writeAuditEntryInTransaction } from '@nessie/db'
import { createMcpSecretResolver } from '@nessie/mcp-manage'
import { APPROVAL_ACTIONS, FinanceBooksOwnershipDecisionSchema, type AuthorizedActionContext } from '@nessie/schemas'
import { FinanceNativeHumanDeclarationSchema } from '@nessie/schemas/finance-native-legal'
import type { ApprovalRequest, Prisma } from '@prisma/client'
import { ZodError } from 'zod'
import { createFinanceNativeReviewedServices } from '../routes/finance-native-composition.js'
import { verifyFinanceProposalOrigin } from '../routes/finance-proposals.js'
import type { RouteDeps } from '../routes/types.js'
import { approvalDecisionRefusal } from '../services/approval-eligibility.js'
import { pairedApprovalWhere } from '../services/approval-visibility.js'
import { prepareBooksAuthority, requireBooksAccess } from '../services/finance-books/access.js'
import { FinanceBooksError } from '../services/finance-books/errors.js'
import { createBooksOwnershipProposal } from '../services/finance-books/proposals.js'
import { createFinanceBooksService } from '../services/finance-books/service.js'
import { FinanceCashError } from '../services/finance-cash/values.js'
import { FinanceNativeAccessError } from '../services/finance-native-access.js'
import { financeProposalFor } from '../services/finance-proposal-registry.js'
import { lockPairedApprovalActor, pairedApprovalPerson, PairedApprovalAuthorityError } from '../services/mcp-agent/approval-authority.js'
import { approvalPolicyAllows } from '../services/paired-approval-decision.js'

type Decision = {
  resolution: 'approved' | 'rejected'
  intentHash?: string
  confirmation?: unknown
  note?: string
}

/** Only the existing Finance proposal services receive the admitted person's projection.
 * The original paired credential stays on the decision authority and chained receipt.
 */
const personForProposal = (actor: AuthorizedActionContext): AuthorizedActionContext => {
  if (!pairedApprovalPerson(actor)) throw new PairedApprovalAuthorityError()
  return { ...actor, actionContext: { ...actor.actionContext, agentCredentialId: undefined } }
}

const answer = async (work: () => Promise<unknown>) => {
  try { return { financeProposal: await work() } }
  catch (error) {
    if (error instanceof PairedApprovalAuthorityError) return { status: 403, code: error.code, error: error.message }
    if (error instanceof FinanceNativeAccessError) {
      return { status: error.statusCode, code: error.message, error: error.message }
    }
    if (error instanceof FinanceBooksError) return { status: error.status, code: error.code, error: error.code }
    if (error instanceof FinanceCashError || error instanceof ZodError) {
      const status = error instanceof ZodError ? 400 : error.code === 'not_found' ? 404 : error.code === 'conflict' ? 409 : 403
      return { status, code: 'FINANCE_PROPOSAL_REVIEW_REQUIRED', error: 'Check the proposal and its review details.' }
    }
    throw error
  }
}

export const createFinanceApprovalRuntime = (deps: RouteDeps) => {
  const { prisma } = deps
  return {
    read: (actor: AuthorizedActionContext, row: ApprovalRequest) => answer(async () => {
      const person = personForProposal(actor)
      return (await financeProposalFor(prisma, person, row.id)).read(prisma, person, row.id)
    }),
    decide: (actor: AuthorizedActionContext, row: ApprovalRequest, input: Decision) => answer(async () => {
      const person = personForProposal(actor)
      const decision = input.resolution === 'approved' ? 'approved' : 'declined'
      const intentHash = input.intentHash ?? row.argsHash
      if (!intentHash || intentHash !== row.argsHash) throw new FinanceCashError('conflict')
      const isBooks = row.action === APPROVAL_ACTIONS.financeBooksDeclare
        || row.action === APPROVAL_ACTIONS.financeBooksRetire
      const services = () => createFinanceNativeReviewedServices(deps)
      let service = await financeProposalFor(prisma, person, row.id, () => services().settlements,
        () => services().lifecycle, () => services().delivery, () => services().association, deps.fileService)
      let confirmation: unknown
      if (isBooks) {
        await requireBooksAccess(prisma, await prepareBooksAuthority(person, true), true)
        const reviewed = FinanceBooksOwnershipDecisionSchema.parse({
          ...((input.confirmation as object | undefined) ?? {}), decision, intentHash,
        })
        service = createBooksOwnershipProposal(row.action === APPROVAL_ACTIONS.financeBooksDeclare ? 'declare' : 'retire',
          reviewed.decision === 'approved' ? {
            books: createFinanceBooksService({
              prisma, secretResolver: createMcpSecretResolver(prisma, deps.encryptionKeyRing),
            }),
            preparationId: reviewed.preparationId, exclusiveSalesOwnership: reviewed.exclusiveSalesOwnership,
          } : undefined)
      } else if (input.confirmation !== undefined) {
        confirmation = FinanceNativeHumanDeclarationSchema.parse(input.confirmation)
      }
      const checkOrigin = verifyFinanceProposalOrigin(deps, person)
      return service.decide(prisma, person, row.id, decision, intentHash, checkOrigin, confirmation, {
        note: input.note,
        check: async (tx: Prisma.TransactionClient) => {
          const current = await lockPairedApprovalActor(tx, actor)
          const approval = await tx.approvalRequest.findFirst({ where: {
            id: row.id, organizationId: current.tenant.organizationId, status: 'pending',
            AND: [pairedApprovalWhere(current)],
          } })
          if (!approval || approval.argsHash !== intentHash || await approvalDecisionRefusal(tx, approval, current)
            || !await approvalPolicyAllows(tx, current, approval, 'resolve')) throw new PairedApprovalAuthorityError()
        },
        record: async (tx: Prisma.TransactionClient) => {
          await writeAuditEntryInTransaction(tx, {
            organizationId: row.organizationId, teamId: actor.tenant.teamId, projectId: row.projectId,
            actorType: 'user', actorId: actor.actor.actorId, resourceType: 'approval', resourceId: row.id,
            action: decision === 'approved' ? 'approval.approved' : 'approval.rejected', outcome: 'success',
            requestId: actor.actionContext.requestId, metadata: {
              actorUserId: actor.actor.actorId, agentCredentialId: actor.actionContext.agentCredentialId!,
              via: 'mcp_agent_credential', resolution: input.resolution, action: row.action, argsHash: intentHash,
            },
          })
        },
      })
    }),
  }
}
