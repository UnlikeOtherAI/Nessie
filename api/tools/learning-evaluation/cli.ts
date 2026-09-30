import { randomUUID } from 'node:crypto'
import { PrismaClient } from '@prisma/client'
import { chromium } from 'playwright-core'
import { AuthorizedActionContextSchema, parseUserId } from '@nessie/schemas'
import { createRememberLearningClient, rememberActorIdentity, requireRememberLiveAuthority } from '@nessie/memory'
import { attributionFromActorContext, completeLedgerAttribution, createLedgerIdentityServiceFromEnv } from '@nessie/runtime'
import { createMemoryUtilityInference } from '@nessie/worker'
import { runLearningFixtureEvaluation } from './run.js'
import { createLearningFixtureModelDriver } from './model-driver.js'
import { FixtureRequestSchema } from './contract.js'

// Operator-only: attribution comes from the immutable admitted event, never CLI identity flags.
const [eventId, revisionId, bundleHash, caseId, arm] = process.argv.slice(2)
const request = FixtureRequestSchema.parse({ revisionId, bundleHash, caseId, arm })
if (!eventId) throw new Error('An admitted learning evidence event ID is required')
const prisma = new PrismaClient()
let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined
try {
  const event = await prisma.learningEvidenceEvent.findUniqueOrThrow({
    where: { id: eventId }, include: { stream: { include: { cohort: true } } },
  })
  if (event.stream.cohort.mode !== 'remember') throw new Error('evaluation_cohort_disabled')
  const actor = AuthorizedActionContextSchema.parse(event.actorContext)
  const identity = rememberActorIdentity(actor)
  if (identity.actor.tenant.organizationId !== event.stream.organizationId
    || identity.userId !== event.stream.userId) throw new Error('evaluation_original_actor_mismatch')
  await requireRememberLiveAuthority(prisma, actor)
  const requestId = `learning-evaluation:${randomUUID()}`
  const attribution = completeLedgerAttribution({ ...attributionFromActorContext(actor),
    actorType: 'system', agentKind: 'system', agentId: null, runId: null,
    systemComponent: 'memory-consolidation', requestId, toolCallId: requestId,
  })
  const inferenceActor = { ...actor, actor: { actorType: 'agent' as const, actorId: attribution.agentId, roles: ['system'] },
    actionContext: { ...actor.actionContext, effectiveUserId: parseUserId(identity.userId),
      requestId, purpose: 'learning.fixture.evaluate' } }
  const infer = createMemoryUtilityInference({ prisma, ledgerIdentity: createLedgerIdentityServiceFromEnv(prisma) },
    { attribution, actorContext: inferenceActor })
  const client = createRememberLearningClient({ prisma }, { actorContext: actor, agentId: event.stream.agentId,
    runId: null, destinationId: `knowledge:${event.stream.agentId}` })
  browser = await chromium.launch({ headless: true,
    executablePath: process.env.CHROMIUM_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' })
  const result = await runLearningFixtureEvaluation({ prisma, browser, client, actorContext: actor,
    agentId: event.stream.agentId, driverFactory: () => createLearningFixtureModelDriver(infer) }, request)
  process.stdout.write(JSON.stringify({ verificationId: result.verification.verificationId,
    outcome: result.verification.outcome, kind: result.verification.kind }) + '\n')
} finally {
  await browser?.close()
  await prisma.$disconnect()
}
