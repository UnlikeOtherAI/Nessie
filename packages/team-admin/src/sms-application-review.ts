import { fenceSmsApplicationNumbers } from './sms-regulatory-callback.js'
import { SmsDomainError, type SmsDomainDeps } from './sms-domain.js'
import { smsReadBundle } from './sms-provider-regulatory.js'
import { alertSmsApplicationDecision } from './sms-application-decision-alert.js'
import { stableStringify } from '@nessie/db'
import { z } from 'zod'
import { smsListBundleEvaluations } from './sms-provider-regulatory-recovery.js'
import { smsEvaluationIssues } from './sms-evaluation-issues.js'

const statusMap = { draft: 'draft', 'pending-review': 'pending', 'in-review': 'reviewing',
  'twilio-rejected': 'rejected', 'twilio-approved': 'approved', 'provisionally-approved': 'provisional' } as const

/** How long a checked application under review waits before the sweep asks the provider again. */
export const SMS_REVIEW_RECHECK_MS = 10 * 60_000
/** The provider statuses still being decided. */
const UNDER_REVIEW = ['pending', 'reviewing', 'provisional']

/**
 * Read an application's bundle from the provider and record its review status. Nobody acts here: a person's
 * Check status admits and owns the application first, and the review sweep has none. A cancelled application no
 * longer follows its review; a bundle of another account or regulation, or a change made meanwhile, is refused.
 */
export const syncSmsApplicationStatus = async (deps: SmsDomainDeps, id: string) => {
  const application = await deps.prisma.smsApplication.findUniqueOrThrow({ where: { id } })
  if (!application.bundleSid || application.status === 'cancelled') return application
  const bundle = await smsReadBundle(deps.provider, application.bundleSid)
  if (bundle.account_sid !== deps.provider.config.accountSid || bundle.regulation_sid !== application.regulationSid) {
    throw new SmsDomainError('APPLICATION_PROVIDER_MISMATCH')
  }
  // Older drafts flattened document attributes into end-user field errors. Recover their scope from the
  // existing evaluation, only while the local evidence still matches that failed submission exactly.
  let issues: ReturnType<typeof smsEvaluationIssues> | undefined
  if (application.status === 'draft' && bundle.status === 'draft'
    && Array.isArray(application.issues) && application.issues.length) {
    const failed = await deps.prisma.smsOperation.findFirst({ where: { applicationId: id, kind: 'submission' },
      orderBy: { createdAt: 'desc' } })
    const snapshot = z.object({ bundleSid: z.string(), fields: z.record(z.string()),
      documents: z.array(z.object({ id: z.string() })) }).safeParse(failed?.input)
    if (failed?.state === 'failed' && failed.errorCode === 'APPLICATION_NONCOMPLIANT' && snapshot.success
      && snapshot.data.bundleSid === application.bundleSid
      && stableStringify(snapshot.data.fields) === stableStringify(application.fields)
      && stableStringify(snapshot.data.documents.map((row) => row.id).sort())
        === stableStringify([...application.documentIds].sort())) {
      const evaluations = await smsListBundleEvaluations(deps.provider, application.bundleSid)
      if (evaluations.some((row) => row.regulation_sid !== application.regulationSid)) {
        throw new SmsDomainError('APPLICATION_PROVIDER_MISMATCH')
      }
      const latest = evaluations.sort((a, b) => Date.parse(b.date_created) - Date.parse(a.date_created))[0]
      if (latest?.status === 'noncompliant') issues = smsEvaluationIssues(latest.results)
    }
  }
  const expired = bundle.valid_until && new Date(bundle.valid_until) <= (deps.now?.() ?? new Date())
  const updated = await deps.prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`sms-application:${id}`}))`
    const current = await tx.smsApplication.findUniqueOrThrow({ where: { id } })
    if (current.revision !== application.revision || current.bundleSid !== application.bundleSid
      || current.status === 'cancelled') {
      throw new SmsDomainError('APPLICATION_CHANGED')
    }
    const changed = await tx.smsApplication.update({ where: { id }, data: {
      status: expired ? 'expired' : statusMap[bundle.status], validUntil: bundle.valid_until ? new Date(
        bundle.valid_until) : null,
      checkedAt: deps.now?.() ?? new Date(), revision: { increment: 1 },
      ...(issues ? { issues } : {}),
    } })
    await alertSmsApplicationDecision(tx, { applicationId: id, country: current.country,
      previous: current.status, status: changed.status })
    return changed
  })
  if (updated.status !== 'approved') await fenceSmsApplicationNumbers(deps, id)
  return updated
}

/**
 * One pass of the review sweep: the applications still under review at the provider, not cancelled and not
 * checked in the last ten minutes, oldest check first, each synced on its own. One that fails is logged with its
 * id and does not stop the rest.
 */
export const sweepSmsApplicationReviews = async (deps: SmsDomainDeps, options: {
  limit?: number; log?: (message: string, error: unknown) => void
} = {}) => {
  const now = deps.now?.() ?? new Date()
  const due = await deps.prisma.smsApplication.findMany({
    where: { status: { in: UNDER_REVIEW }, bundleSid: { not: null }, cancelledAt: null,
      OR: [{ checkedAt: null }, { checkedAt: { lt: new Date(now.getTime() - SMS_REVIEW_RECHECK_MS) } }] },
    orderBy: { checkedAt: { sort: 'asc', nulls: 'first' } }, take: options.limit ?? 20, select: { id: true },
  })
  let synced = 0
  for (const { id } of due) {
    try { await syncSmsApplicationStatus(deps, id); synced += 1 } catch (error) {
      (options.log ?? ((message, cause) => console.error(message, cause)))(
        `[sms.application-review-sweep] application ${id} could not be checked`, error)
    }
  }
  return { due: due.length, synced }
}
