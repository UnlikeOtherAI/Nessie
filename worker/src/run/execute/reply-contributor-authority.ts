import { isDeepStrictEqual } from 'node:util'
import type { Prisma, PrismaClient } from '@prisma/client'
import {
  createUoaHumanAdmission, type HumanAuthorityAdmission, type HumanAuthorityScope,
  type HumanAuthorityReceipt,
} from '@nessie/runtime'
import { AuthorizedActionContextSchema, type AuthorizedActionContext } from '@nessie/schemas'
import { HumanAuthorityDeferredError, type WorkerHumanAuthorityDeps } from '../human-authority.js'
import { assertContributingRunAuthority } from './nested-manual-authority.js'
import { withContextTransaction } from './context-state-store.js'
import { admitSharedPresence } from './shared-presence-authority.js'

// The complete set of contributors is known only once SQL binds the new receipt.
// If a contributor needs an external decision, release the tentative claim first.
// Only opaque proofs survive the rollback, never admission decisions or context.
class PrepareContributor extends Error {
  constructor(readonly prepare: () => Promise<void>) { super('Reply contributor needs a live proof') }
}

// Only replies with saved sources need this refresh. Roll the tentative claim
// back before renewal. The source readers still consume the actor's live proof
// on every retry. Never keep a decision or a successful read across attempts.
export const prepareReplyReader = (refresh?: () => Promise<unknown>) => {
  let prepared = false
  return async () => {
    if (prepared || !refresh) return
    throw new PrepareContributor(async () => {
      await refresh()
      prepared = true
    })
  }
}

type StandIn = NonNullable<HumanAuthorityAdmission['personStandIn']>
type Proof = { scope: HumanAuthorityScope; receipt: HumanAuthorityReceipt }
type Replacement = { scope: Parameters<StandIn>[0]; identity: Awaited<ReturnType<StandIn>> }

const claimAdmission = (tx: Prisma.TransactionClient, admission: HumanAuthorityAdmission,
  proofs: Proof[], replacements: Replacement[]): HumanAuthorityAdmission => {
  const prepare: HumanAuthorityAdmission['prepare'] = async scope => {
    const proof = proofs.find(entry => isDeepStrictEqual(entry.scope, scope))
    if (!proof) throw new PrepareContributor(async () => {
      const { decision, receipt } = await admission.prepare(scope, { fresh: true, minRemainingMs: 20_000 })
      if (decision.status !== 'allowed' || !receipt) {
        throw new HumanAuthorityDeferredError(decision.status === 'denied' ? 'denied' : 'unavailable')
      }
      proofs.push({ scope, receipt })
    })
    const decision = await admission.consume(tx, scope, proof.receipt)
    if (decision.status === 'expired' || decision.status === 'unavailable') {
      throw new HumanAuthorityDeferredError('unavailable')
    }
    return { decision, receipt: proof.receipt }
  }
  const standIn = admission.personStandIn
  const personStandIn: StandIn | undefined = standIn && (async scope => {
    const prior = replacements.find(entry => isDeepStrictEqual(entry.scope, scope))
    if (prior) return prior.identity
    throw new PrepareContributor(async () => { replacements.push({ scope, identity: await standIn(scope) }) })
  })
  return Object.assign(async (scope: HumanAuthorityScope) => (await prepare(scope)).decision,
    { prepare, consume: admission.consume.bind(admission), ...(personStandIn ? { personStandIn } : {}),
      ...(admission.assuranceResolver ? { assuranceResolver: admission.assuranceResolver } : {}) })
}

/** Run the same checks as pickup, on the connection that can see the tentative lineage. */
export const withReplyContributors = async <T>(
  deps: WorkerHumanAuthorityDeps, actor: AuthorizedActionContext, runId: string,
  claim: (tx: Prisma.TransactionClient, check: () => Promise<void>) => Promise<T>,
): Promise<T> => {
  const proofs: Proof[] = []
  const replacements: Replacement[] = []
  let admission = deps.humanAuthorityAdmission
  for (;;) {
    try {
      return await withContextTransaction(deps.prisma, tx => claim(tx, async () => {
        admission ??= createUoaHumanAdmission(deps.prisma, { assuranceResolver: deps.uoaAssuranceResolver })
        const reader = { prisma: tx as PrismaClient,
          humanAuthorityAdmission: claimAdmission(tx, admission, proofs, replacements) }
        await assertContributingRunAuthority(reader, runId, { mode: 'reply_claim' })
        const owner = actor.actionContext.effectiveUserId
        if (actor.actor.actorType === 'user' && owner && owner !== actor.actor.actorId) {
          await admitSharedPresence(reader, AuthorizedActionContextSchema.parse(actor), runId)
        }
      }))
    } catch (error) {
      if (!(error instanceof PrepareContributor)) throw error
      await error.prepare()
    }
  }
}
