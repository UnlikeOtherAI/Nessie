import type { SecretStore } from '@nessie/mcp-manage'
import type { PrismaClient } from '@prisma/client'
import type {
  AuditAction,
  AuthorizedActionContext,
  NewsletterCampaign,
  NewsletterCampaignCreate,
  NewsletterCampaignUpdate,
  NewsletterResend,
  NewsletterSettings,
  NewsletterSettingsUpdate,
  NewsletterTemplate,
  NewsletterTemplateCreate,
  NewsletterTestResult,
  UiLanguage,
} from '@nessie/schemas'
import {
  admitNewsletterCampaign,
  createNewsletterCampaign,
  createNewsletterResend,
  deleteNewsletterCampaign,
  deleteNewsletterTemplate,
  duplicateNewsletterCampaign,
  loadNewsletterCampaign,
  removeNewsletterSuppression,
  requireNewsletterAdmissible,
  saveNewsletterTemplate,
  setNewsletterListAgent,
  unscheduleNewsletterCampaign,
  updateNewsletterCampaign,
  updateNewsletterSettings,
  type NewsletterScope,
} from '@nessie/team-admin'

import { emitAuditEvent } from '../../audit.js'
import { buildNewsletterSendContext, type NewsletterSendContextDeps } from './send-context.js'
import { sendNewsletterTest, type NewsletterTestDeps } from './test-send.js'

/**
 * The newsletter's changes as a person makes them
 * (docs/standards/newsletter.md → "Who may do what"): each is the
 * `@nessie/team-admin` function an agent's tool also calls, with the audit
 * entry a person's own change leaves. The rules live in those functions; the
 * two things only a request has — the CRM read as its person, and the public
 * origin a sent email's addresses are built on — are joined to them here.
 */

const record = (
  prisma: PrismaClient,
  actor: AuthorizedActionContext,
  scope: NewsletterScope,
  action: AuditAction,
  resource: { id: string; type: 'newsletter_campaign' | 'newsletter_settings' | 'newsletter_suppression' | 'newsletter_template' },
  metadata: Record<string, unknown> = {},
): Promise<void> => emitAuditEvent(prisma, {
  action,
  actorContext: actor,
  metadata: { teamId: scope.teamId, ...metadata },
  outcome: 'success',
  resourceId: resource.id,
  resourceType: resource.type,
})

const campaignOf = (id: string) => ({ id, type: 'newsletter_campaign' as const })

export const createCampaign = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, scope: NewsletterScope, input: NewsletterCampaignCreate,
): Promise<NewsletterCampaign> => {
  const campaign = await createNewsletterCampaign(prisma, scope, input)
  await record(prisma, actor, scope, 'comms.newsletter.campaign_created', campaignOf(campaign.id), {
    start: input.start.kind,
  })
  return campaign
}

export const updateCampaign = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, scope: NewsletterScope, id: string,
  patch: NewsletterCampaignUpdate,
): Promise<NewsletterCampaign> => {
  const campaign = await updateNewsletterCampaign(prisma, scope, id, patch)
  // Which fields, never what they said: a subject line is the team's own words.
  await record(prisma, actor, scope, 'comms.newsletter.campaign_updated', campaignOf(id), {
    fields: Object.keys(patch).sort(),
  })
  return campaign
}

export const deleteCampaign = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, scope: NewsletterScope, id: string,
): Promise<void> => {
  await deleteNewsletterCampaign(prisma, scope, id)
  await record(prisma, actor, scope, 'comms.newsletter.campaign_deleted', campaignOf(id))
}

export const duplicateCampaign = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, scope: NewsletterScope, id: string, name: string,
): Promise<NewsletterCampaign> => {
  const campaign = await duplicateNewsletterCampaign(prisma, scope, id, name)
  await record(prisma, actor, scope, 'comms.newsletter.campaign_created', campaignOf(campaign.id), {
    copyOf: id, start: 'duplicate',
  })
  return campaign
}

export const resendCampaign = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, scope: NewsletterScope, id: string, choice: NewsletterResend,
): Promise<NewsletterCampaign> => {
  const campaign = await createNewsletterResend(prisma, scope, id, choice)
  await record(prisma, actor, scope, 'comms.newsletter.campaign_created', campaignOf(campaign.id), {
    newPeople: choice.newPeople, resendOf: id, start: 'resend', unopened: choice.unopened,
  })
  return campaign
}

/**
 * Send, or Schedule when `scheduleAt` is given. A campaign that cannot go is
 * refused before anything is copied to a public address; the one that can is
 * admitted in one transaction, with the email it was checked with.
 */
export const admitCampaign = async (
  deps: NewsletterSendContextDeps,
  actor: AuthorizedActionContext,
  scope: NewsletterScope,
  input: { apiOrigin: string; campaignId: string; language: UiLanguage; scheduleAt: Date | null },
  now: Date = new Date(),
): Promise<NewsletterCampaign> => {
  const campaign = await loadNewsletterCampaign(deps.prisma, scope, input.campaignId)
  await requireNewsletterAdmissible(deps.prisma, scope, campaign, { now, scheduleAt: input.scheduleAt })
  const sendContext = await buildNewsletterSendContext(deps, actor, scope, {
    apiOrigin: input.apiOrigin, campaign, language: input.language,
  })
  const admitted = await admitNewsletterCampaign(deps.prisma, scope, {
    actorContext: actor,
    campaignId: campaign.id,
    contentRevision: campaign.contentRevision,
    scheduleAt: input.scheduleAt,
    sendContext,
  }, now)
  await record(
    deps.prisma, actor, scope,
    input.scheduleAt ? 'comms.newsletter.campaign_scheduled' : 'comms.newsletter.campaign_sent',
    campaignOf(campaign.id),
    {
      listId: admitted.listId,
      recipients: admitted.counts?.recipients ?? 0,
      senderConnectionId: admitted.sender?.connectionId ?? null,
      ...(input.scheduleAt ? { scheduledFor: input.scheduleAt.toISOString() } : {}),
    },
  )
  return admitted
}

export const unscheduleCampaign = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, scope: NewsletterScope, id: string,
): Promise<NewsletterCampaign> => {
  const campaign = await unscheduleNewsletterCampaign(prisma, scope, id)
  await record(prisma, actor, scope, 'comms.newsletter.campaign_unscheduled', campaignOf(id))
  return campaign
}

export const sendTest = async (
  deps: NewsletterTestDeps,
  actor: AuthorizedActionContext,
  scope: NewsletterScope,
  input: { adminOrigin: string; apiOrigin: string; campaignId: string; language: UiLanguage },
): Promise<NewsletterTestResult> => {
  const result = await sendNewsletterTest(deps, actor, scope, input)
  await record(deps.prisma, actor, scope, 'comms.newsletter.test_sent', campaignOf(input.campaignId))
  return result
}

export const saveTemplate = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, scope: NewsletterScope, input: NewsletterTemplateCreate,
): Promise<NewsletterTemplate> => {
  const template = await saveNewsletterTemplate(prisma, scope, input)
  await record(prisma, actor, scope, 'comms.newsletter.template_saved', { id: template.id, type: 'newsletter_template' })
  return template
}

export const deleteTemplate = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, scope: NewsletterScope, id: string,
): Promise<void> => {
  await deleteNewsletterTemplate(prisma, scope, id)
  await record(prisma, actor, scope, 'comms.newsletter.template_deleted', { id, type: 'newsletter_template' })
}

const settingsOf = (scope: NewsletterScope) => ({ id: scope.teamId, type: 'newsletter_settings' as const })

/**
 * The team's settings as a person changes them. A managed challenge's secret
 * is sealed in the secret store first, and only its reference reaches the
 * settings row; nothing answers it back.
 */
export const updateSettings = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, scope: NewsletterScope, patch: NewsletterSettingsUpdate,
  secretStore: SecretStore,
): Promise<NewsletterSettings> => {
  const { challenge, ...rest } = patch
  const settings = await updateNewsletterSettings(prisma, scope, {
    ...rest,
    ...(challenge === undefined ? {} : {
      challenge: challenge && {
        provider: challenge.provider,
        secretRef: challenge.secret ? await secretStore.put({ accessToken: challenge.secret }) : null,
        siteKey: challenge.siteKey,
      },
    }),
  })
  await record(prisma, actor, scope, 'comms.newsletter.settings_updated', settingsOf(scope), {
    fields: Object.keys(patch).sort(),
  })
  return settings
}

export const setListAgent = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, scope: NewsletterScope, listId: string, agentId: string | null,
): Promise<NewsletterSettings> => {
  const settings = await setNewsletterListAgent(prisma, scope, listId, agentId)
  await record(prisma, actor, scope, 'comms.newsletter.settings_updated', settingsOf(scope), {
    agentId, fields: ['listAgent'], listId,
  })
  return settings
}

export const removeSuppression = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, scope: NewsletterScope, id: string,
): Promise<void> => {
  await removeNewsletterSuppression(prisma, scope, id)
  await record(prisma, actor, scope, 'comms.newsletter.suppression_removed', { id, type: 'newsletter_suppression' })
}
