import { loadConfig, resolveEncryptionKeyRing } from '@nessie/config'
import { ensureInitialPlatformSkills } from '@nessie/knowledge'
import { INITIAL_PLATFORM_SKILLS } from '../services/platform-skill-seed-data.js'
import { disconnectPrismaClient, getPrismaClient } from '@nessie/db'
import { captureNodeFault, flushNodeErrorReporting } from '@nessie/error-reporting/node'
import { createFileService, getStorage, type FileService } from '@nessie/runtime'
import type { PrismaClient } from '@prisma/client'
import { pathToFileURL } from 'node:url'
import { Pool } from 'pg'
import { createSubscriptionSecretStoreFromEnv, reconcileRetiredServerCodex } from '@nessie/model-subscriptions'

import { initApiErrorReporting } from '../instrument.js'
import { refreshRecruitStockPortraits } from '@nessie/team-admin/agent-portrait-stock-refresh'
import { reconcileTriggerConversations } from '@nessie/team-admin/agent-source-conversation'
import { reconcileTicketWorkCards } from '@nessie/team-admin/ticket-work-conversation'

import { reconcileCommsContacts } from '../services/comms/contacts/backfill.js'
import { createContactServiceDeps, type ContactServiceDeps } from '../services/comms/contacts/deps.js'

import { backfillProtectedMcpToolGrants } from '../services/agent-tool-policy-registry.js'
import { runRefreshCredentialSweep } from '../services/api-maintenance.js'
import {
  reconcilePersonalAssistantDefaultToolGrantsAtStartup,
} from '../services/personal-assistant-default-tool-grants.js'
import { seedDefaultPolicies } from '../services/policy-seed.js'

/**
 * The post-migrate reconcile job. Boot connects and listens — seeding, backfills
 * and reconciliation belong here, run once per deploy rather than once per
 * replica (docs/standards/horizontal-scaling/overview.md §5). Every step is idempotent,
 * so a second run reports zero rows created.
 */
export type ReconcileSummary = {
  assistantGrantAgents: number
  assistantGrantsCreated: number
  organizations: number
  policyBindingsCreated: number
  policyRulesCreated: number
  protectedGrantAgents: number
  protectedGrantsCreated: number
  contactNamesFolded: number
  contactNamesClaimed: number
  contactStreamsLinked: number
  contactStreamsUnresolved: number
  recruitPortraitsRefreshed: number
  triggerConversationsOpened: number
  ticketWorkCardsWritten: number
  ticketWorkQuestionsWritten: number
}

export type ReconcileLog = (message: string) => void

export const runReconcile = async (
  prisma: PrismaClient,
  log: ReconcileLog,
  /** The CRM reader for the contact backfill's HubSpot evidence; absent, local evidence only. */
  contactCrm: ContactServiceDeps | null = null,
  /** Where files are kept, for the recruits' stock portraits; absent, their copies are left as they are. */
  files: Pick<FileService, 'delete' | 'openStream' | 'store'> | null = null,
): Promise<ReconcileSummary> => {
  const retirement = await reconcileRetiredServerCodex({ prisma, secretStore: createSubscriptionSecretStoreFromEnv() })
  log(`retired server Codex: ${retirement.deleted} credential(s) deleted; no active or pending authority`)
  await ensureInitialPlatformSkills(prisma, INITIAL_PLATFORM_SKILLS)
  log('platform skills: initial published guides ensured; existing bundles retained')
  // Default policy rules. Every organisation, one advisory-locked transaction
  // each, so the login path that seeds a freshly materialized organisation and
  // this job serialise on the same lock instead of racing.
  const organizations = await prisma.organization.findMany({
    select: {
      id: true,
      members: { select: { userId: true }, take: 1, where: { role: 'owner' } },
    },
  })
  let policyRulesCreated = 0
  let policyBindingsCreated = 0
  for (const organization of organizations) {
    // Attribute to the organisation's owner; an organisation with no owner yet
    // is attributed to itself, which is what the startup self-heal did.
    const createdBy = organization.members[0]?.userId ?? organization.id
    const seeded = await prisma.$transaction((tx) =>
      seedDefaultPolicies(tx, organization.id, createdBy))
    policyRulesCreated += seeded.rulesCreated
    policyBindingsCreated += seeded.bindingsCreated
  }
  log(
    `policy defaults: ${organizations.length} organisation(s), `
    + `${policyRulesCreated} rule(s) and ${policyBindingsCreated} binding(s) created`,
  )

  // The worker requires a descriptor-bound ToolGrant for protected MCP tools.
  // Completing the legacy Agent.toolPolicy migration here — before the rollout
  // — keeps existing Linear/DeepWater access from lapsing for a startup window.
  const protectedGrants = await backfillProtectedMcpToolGrants(prisma)
  log(
    `protected MCP tool grants: ${protectedGrants.grantCount} grant(s) across `
    + `${protectedGrants.agentCount} agent(s)`,
  )

  const assistantGrants = await reconcilePersonalAssistantDefaultToolGrantsAtStartup(prisma)
  log(
    `personal-assistant default grants: ${assistantGrants.grantCount} grant(s) across `
    + `${assistantGrants.agentCount} assistant(s)`,
  )

  // The sweep holds a session advisory lock on a dedicated connection for the
  // duration of its body, so it takes a `pg` pool, not the Prisma client. One
  // connection, opened for this step and closed with it: reconcile is a
  // one-shot per deploy that runs beside live API replicas, and the lock is
  // what keeps it from erasing the same credentials twice over.
  const lockPool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 })
  try {
    await runRefreshCredentialSweep(prisma, lockPool, true)
  } finally {
    await lockPool.end()
  }
  log('expired refresh credentials swept')

  // Contact identities: the migration backfilled identities without their
  // folded names, which only TypeScript may compute (suggestions.md §1.1).
  const contacts = await reconcileCommsContacts(prisma, contactCrm)
  log(
    `contact identities: ${contacts.linked} stream(s) linked, ${contacts.remaining} still unresolved; `
    + `${contacts.named} name(s) folded, ${contacts.claimed} projection(s) claimed, `
    + `${contacts.teams} team(s) evaluated`,
  )

  // Existing standing triggers in an agent DM get their own conversation, as a new one does.
  const conversations = await reconcileTriggerConversations(prisma)
  log(`trigger conversations: ${conversations.opened} opened of ${conversations.examined} examined`)

  // A private agent's live ticket work gets its card (and open question) in its owner's project conversation.
  const ticketCards = await reconcileTicketWorkCards(prisma)
  log(`ticket work cards: ${ticketCards.cards} card(s) and ${ticketCards.questions} question(s) written `
    + `of ${ticketCards.examined} examined`)

  // A hired recruit's stock portrait is a copy of the picture that ships: a
  // redrawn picture replaces every copy of the old one (agent-portraits.md).
  const portraits = files ? await refreshRecruitStockPortraits(prisma, files, {
    onFailure: (agentId, error) => {
      log(`recruit portraits: agent ${agentId} keeps its copy until the next run: `
        + (error instanceof Error ? error.message : String(error)))
    },
  }) : null
  log(portraits
    ? `recruit portraits: ${portraits.refreshed} copied again of ${portraits.examined} examined, `
      + `${portraits.failed} failed`
    : 'recruit portraits: left as they are, no file storage given')

  return {
    recruitPortraitsRefreshed: portraits?.refreshed ?? 0,
    triggerConversationsOpened: conversations.opened,
    ticketWorkCardsWritten: ticketCards.cards,
    ticketWorkQuestionsWritten: ticketCards.questions,
    contactNamesClaimed: contacts.claimed,
    contactNamesFolded: contacts.named,
    contactStreamsLinked: contacts.linked,
    contactStreamsUnresolved: contacts.remaining,
    assistantGrantAgents: assistantGrants.agentCount,
    assistantGrantsCreated: assistantGrants.grantCount,
    organizations: organizations.length,
    policyBindingsCreated,
    policyRulesCreated,
    protectedGrantAgents: protectedGrants.agentCount,
    protectedGrantsCreated: protectedGrants.grantCount,
  }
}

/**
 * CLI runner for the reconcile job. Invoke with:
 *   pnpm --filter @nessie/api reconcile
 */
const main = async (): Promise<void> => {
  const prisma = getPrismaClient()
  const config = loadConfig()
  try {
    const contactCrm = config.auth.secret ? createContactServiceDeps({
      prisma,
      encryptionKeyRing: resolveEncryptionKeyRing(config, config.auth.secret),
      // HubSpot only: DeepCRM is read with a person's own sign-in, which a
      // deploy job does not have.
      deepCrm: { mcpUrl: config.integrations.deepCrmMcpUrl, identity: null },
      embeddingModel: null,
    }) : null
    const files = createFileService({
      maxUploadBytes: config.storage.maxUploadBytes,
      prisma,
      signedDownloadMinBytes: config.storage.signedDownloadMinBytes,
      storage: getStorage(config.storage),
    })
    await runReconcile(prisma, (message) => {
      console.log(`[reconcile] ${message}`)
    }, contactCrm, files)
  } finally {
    await disconnectPrismaClient()
  }
}

// Only run when this module IS the entrypoint — `startApiServer` imports
// `runReconcile` for the local-mode boot, and importing must not run the job.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    initApiErrorReporting()
    await main()
  } catch (error) {
    console.error('Reconcile failed:', error)
    captureNodeFault(error, {
      component: 'api', phase: 'reconcile', faultCode: 'reconcile_failed', level: 'fatal',
    })
    await flushNodeErrorReporting(2000)
    process.exit(1)
  }
}
