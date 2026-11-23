import {
  NewsletterChallengeSettingsUpdateSchema,
  NewsletterConsentUpdateSchema,
  NewsletterListAgentUpdateSchema,
  NewsletterSettingsUpdateSchema,
  NewsletterSubscriberAlertPreferenceUpdateSchema,
  NewsletterTemplateCreateSchema,
} from '@nessie/schemas'
import {
  NewsletterError,
  listNewsletterAgents,
  listNewsletterSenders,
  listNewsletterTemplates,
  readNewsletterCampaign,
  readNewsletterSettings,
} from '@nessie/team-admin'
import { z } from 'zod'

import { readRecordStanding, setRecordConsent } from '../../services/comms/newsletter/consent.js'
import { requireReadableNewsletterFolder } from '../../services/comms/newsletter/pictures-access.js'
import {
  deleteTemplate, removeSuppression, saveTemplate, setListAgent, updateSettings,
} from '../../services/comms/newsletter/service.js'
import {
  listSubscriberAlertAgents, readSubscriberAlertPreference, updateSubscriberAlertPreference,
} from '../../services/comms/newsletter/subscriber-alerts.js'
import { clientsRefusal } from '../clients-runtime.js'
import type { McpToolDefinition } from '../tool-context.js'
import { withNewsletter, withNewsletterRuntime } from './clients-newsletter-runtime.js'

const Id = z.string().uuid()
const RecordId = z.string().min(1).max(200)
const SettingsShape = NewsletterSettingsUpdateSchema.innerType().shape
const SettingsPatch = NewsletterSettingsUpdateSchema.innerType().extend({
  defaultAgentId: SettingsShape.defaultAgentId
    .describe('The team’s default follow-up agent, from nessie_newsletter_agents_list, or null.'),
  picturesFolder: SettingsShape.picturesFolder.describe('The Documents folder pictures come from: a folder page id '
    + 'and its space id, from nessie_space_list and nessie_doc_list. You must be able to open it.'),
  brand: SettingsShape.brand.describe('A part named is replaced whole: industry (a stock trade, or null), '
    + 'socialLinks, and ownPictures as place → picture id from nessie_newsletter_pictures_list (places from '
    + 'nessie_newsletter_stock_list).'),
  challenge: NewsletterChallengeSettingsUpdateSchema.omit({ secret: true }).strict().nullable().optional()
    .describe('The form challenge provider and site key. The same provider keeps its secret. Another provider '
      + 'while a secret is held is refused (NEWSLETTER_CHALLENGE_NOT_CONFIGURED): a person changes it with its '
      + 'secret at challengeSettingsUrl. null removes protection from every form.'),
})
const challengeSettingsPath = '/comms/newsletter?tab=settings'
const challengeSettingsUrl = (adminOrigin: string) => adminOrigin
  ? new URL(challengeSettingsPath, adminOrigin).href : challengeSettingsPath

export const clientsNewsletterSettingsTools = (): McpToolDefinition[] => [
  {
    name: 'nessie_newsletter_senders_list', title: 'List newsletter senders', effect: 'read',
    description: 'List the selected team’s newsletter mailboxes you may send from.',
    inputSchema: {},
    run: (context) => withNewsletter(context, 'clients_read', async (scope) =>
      ({ senders: await listNewsletterSenders(context.prisma, scope) })),
  },
  {
    name: 'nessie_newsletter_agents_list', title: 'List newsletter follow-up agents', effect: 'read',
    description: 'List the agents you can choose to follow up on newsletter activity.',
    inputSchema: {},
    run: (context) => withNewsletter(context, 'clients_read', async (scope) =>
      ({ agents: await listNewsletterAgents(context.prisma, scope) })),
  },
  {
    name: 'nessie_newsletter_templates_list', title: 'List saved newsletter templates', effect: 'read',
    description: 'List saved newsletter designs in the selected team, including their email documents.',
    inputSchema: {},
    run: (context) => withNewsletter(context, 'clients_read', async (scope) =>
      ({ templates: await listNewsletterTemplates(context.prisma, scope) })),
  },
  {
    name: 'nessie_newsletter_template_save', title: 'Save a newsletter template', effect: 'write',
    description: 'Save a campaign’s email (campaignId) as a named team template, as the builder’s Save as template '
      + 'does. Or pass a content document instead of campaignId. A name the team already uses, in any case, is refused.',
    inputSchema: {
      name: NewsletterTemplateCreateSchema.shape.name,
      campaignId: Id.optional().describe('The campaign whose email to save, from nessie_newsletter_campaign_list.'),
      // Declared as an object, not the stored document's schema at every depth: the route's own schema checks it.
      content: z.record(z.unknown()).optional()
        .describe('Instead of campaignId: a content document, { root: { props: style }, content: blocks }.'),
    },
    run: (context, { campaignId, content, name }) => withNewsletter(context, 'clients_write', async (scope) => {
      if ((campaignId === undefined) === (content === undefined)) {
        return { code: 'VALIDATION_ERROR', error: 'Name one email to save: campaignId or content.' }
      }
      const saved = typeof campaignId === 'string'
        ? (await readNewsletterCampaign(context.prisma, scope, Id.parse(campaignId))).content
        : content
      return saveTemplate(context.prisma, context.actorContext, scope,
        NewsletterTemplateCreateSchema.parse({ content: saved, name }))
    }),
  },
  {
    name: 'nessie_newsletter_template_delete', title: 'Delete a newsletter template', effect: 'delete',
    description: 'Delete a saved team template by id from nessie_newsletter_templates_list.',
    inputSchema: { templateId: Id },
    run: (context, { templateId }) => withNewsletter(context, 'clients_write', async (scope) => {
      await deleteTemplate(context.prisma, context.actorContext, scope, Id.parse(templateId))
      return { deleted: true }
    }),
  },
  {
    name: 'nessie_newsletter_settings_get', title: 'Read newsletter settings', effect: 'read',
    description: 'Read the team’s follow-up choices, pictures folder, postal address, brand (trade, social pages, '
      + 'own pictures by place) and form challenge settings. Returns the browser address for entering a challenge secret.',
    inputSchema: {},
    run: (context) => withNewsletterRuntime(context, 'clients_read', async (scope, runtime) => ({
      ...await readNewsletterSettings(context.prisma, scope),
      challengeSettingsUrl: challengeSettingsUrl(runtime.adminOrigin()),
    })),
  },
  {
    name: 'nessie_newsletter_settings_update', title: 'Update newsletter settings', effect: 'write',
    description: 'Set the default follow-up agent, pictures folder, postal address, brand or form challenge provider '
      + 'and site key; each part is described on patch. A person enters a challenge secret at the returned '
      + 'challengeSettingsUrl.',
    inputSchema: { patch: SettingsPatch },
    run: (context, input) => withNewsletterRuntime(context, 'clients_write', async (scope, runtime) => {
      const url = challengeSettingsUrl(runtime.adminOrigin())
      const patch = NewsletterSettingsUpdateSchema.parse(SettingsPatch.parse(input.patch))
      if (patch.picturesFolder) {
        await requireReadableNewsletterFolder(context.knowledge, context.actorContext, patch.picturesFolder.spaceId)
      }
      try {
        const settings = await updateSettings(context.prisma, context.actorContext, scope, patch, runtime.secretStore)
        return { ...settings, challengeSettingsUrl: url }
      } catch (error) {
        if (!(error instanceof NewsletterError) || error.code !== 'NEWSLETTER_CHALLENGE_NOT_CONFIGURED') throw error
        return { ...clientsRefusal(error), challengeSettingsUrl: url }
      }
    }),
  },
  {
    name: 'nessie_newsletter_list_agent_set', title: 'Set a list’s newsletter agent', effect: 'write',
    description: 'Set the follow-up agent for a contact list (listId from nessie_clients_contactlists_list), or pass '
      + 'null to clear it. Find eligible agents with nessie_newsletter_agents_list.',
    inputSchema: { listId: Id, ...NewsletterListAgentUpdateSchema.shape },
    run: (context, { listId, ...args }) => withNewsletter(context, 'clients_write', (scope) =>
      setListAgent(context.prisma, context.actorContext, scope, Id.parse(listId),
        NewsletterListAgentUpdateSchema.parse(args).agentId)),
  },
  {
    name: 'nessie_newsletter_subscriber_alerts_get', title: 'Read your subscriber alerts', effect: 'read',
    description: 'Read your own newsletter subscriber alert agent, channel, cadence and timezone in the selected team.',
    inputSchema: {},
    run: (context) => withNewsletter(context, 'clients_read', (scope) =>
      readSubscriberAlertPreference(context.prisma, scope)),
  },
  {
    name: 'nessie_newsletter_subscriber_alert_agents_list', title: 'List subscriber alert agents', effect: 'read',
    description: 'List the agents you can choose to receive your newsletter subscriber alerts.',
    inputSchema: {},
    run: (context) => withNewsletter(context, 'clients_read', (scope) =>
      listSubscriberAlertAgents(context.prisma, scope)),
  },
  {
    name: 'nessie_newsletter_subscriber_alerts_update', title: 'Update your subscriber alerts', effect: 'write',
    description: 'Change your own subscriber alerts. All four are required, so read them with '
      + 'nessie_newsletter_subscriber_alerts_get and send the unchanged ones back. agentId null means your own '
      + 'Personal Assistant; an agent matters only for channel notification. Eligible agents: '
      + 'nessie_newsletter_subscriber_alert_agents_list.',
    inputSchema: NewsletterSubscriberAlertPreferenceUpdateSchema.shape,
    run: (context, input) => withNewsletter(context, 'clients_write', (scope) =>
      updateSubscriberAlertPreference(context.prisma, context.actorContext, scope,
        NewsletterSubscriberAlertPreferenceUpdateSchema.parse(input))),
  },
  {
    name: 'nessie_newsletter_record_get', title: 'Read a CRM record’s newsletter standing', effect: 'read', openWorld: true,
    description: 'Read a CRM record’s marketing consent, newsletter suppressions and recent campaigns in this team.',
    inputSchema: { recordId: RecordId },
    run: (context, { recordId }) => withNewsletterRuntime(context, 'clients_read', (scope, runtime) =>
      readRecordStanding(runtime.contacts, context.actorContext, scope, RecordId.parse(recordId))),
  },
  {
    name: 'nessie_newsletter_record_consent_set', title: 'Record newsletter consent', effect: 'write', openWorld: true,
    description: 'Record the person’s marketing consent on their CRM record in this team.',
    inputSchema: { recordId: RecordId, ...NewsletterConsentUpdateSchema.innerType().shape },
    run: (context, { recordId, ...args }) => withNewsletterRuntime(context, 'clients_write', (scope, runtime) =>
      setRecordConsent(runtime.contacts, context.actorContext, scope, RecordId.parse(recordId),
        NewsletterConsentUpdateSchema.parse(args))),
  },
  {
    name: 'nessie_newsletter_suppression_remove', title: 'Remove a newsletter suppression', effect: 'delete',
    description: 'Remove a newsletter skip-list entry from nessie_newsletter_record_get. '
      + 'The record’s marketing consent still applies.',
    inputSchema: { suppressionId: Id },
    run: (context, { suppressionId }) => withNewsletter(context, 'clients_write', async (scope) => {
      await removeSuppression(context.prisma, context.actorContext, scope, Id.parse(suppressionId))
      return { deleted: true }
    }),
  },
]
