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
    .describe('The team’s default follow-up agent, from nessie_newsletter_settings_get, or null.'),
  picturesFolder: SettingsShape.picturesFolder.describe('The Documents folder pictures come from: a folder page id '
    + 'and its space id, from nessie_space_list and nessie_doc_list. You must be able to open it.'),
  brand: SettingsShape.brand.describe('A part named is replaced whole: industry (a stock trade, or null), '
    + 'socialLinks, and ownPictures as place → picture id from nessie_newsletter_assets_list.'),
  challenge: NewsletterChallengeSettingsUpdateSchema.omit({ secret: true }).strict().nullable().optional()
    .describe('The form challenge provider and site key. null removes protection from every form.'),
})
const challengeSettingsPath = '/comms/newsletter?tab=settings'
const challengeSettingsUrl = (adminOrigin: string) => adminOrigin
  ? new URL(challengeSettingsPath, adminOrigin).href : challengeSettingsPath

const TemplateAction = z.enum(['save', 'delete'])
const RecordUpdateAction = z.enum(['consent', 'remove_suppression'])
const SettingsReadMode = z.enum(['settings', 'senders', 'agents'])

export const clientsNewsletterSettingsTools = (): McpToolDefinition[] => [
  {
    name: 'nessie_newsletter_templates_list', title: 'List saved newsletter templates', effect: 'read',
    description: 'List saved newsletter designs in the selected team, including their email documents.',
    inputSchema: {},
    run: (context) => withNewsletter(context, 'clients_read', async (scope) =>
      ({ templates: await listNewsletterTemplates(context.prisma, scope) })),
  },
  {
    name: 'nessie_newsletter_template_write', title: 'Save or delete a newsletter template', effect: 'write',
    effectForInput: ({ action }) => action === 'delete' ? 'delete' : 'write',
    description: 'Save (`action`: save with `name` and either `campaignId` or `content`) or delete (`action`: delete '
      + 'with `templateId`, uses the delete runner) a saved newsletter template.',
    inputSchema: {
      action: TemplateAction,
      name: NewsletterTemplateCreateSchema.shape.name.optional(),
      campaignId: Id.optional().describe('For save: campaign whose email to save.'),
      content: z.record(z.unknown()).optional().describe('For save: content document { root, content }.'),
      templateId: Id.optional().describe('For delete: template id from nessie_newsletter_templates_list.'),
    },
    run: (context, { action: rawAction, campaignId, content, name, templateId }) =>
      withNewsletter(context, 'clients_write', async (scope) => {
        const action = TemplateAction.parse(rawAction)
        if (action === 'delete') {
          await deleteTemplate(context.prisma, scope.actorContext, scope, Id.parse(templateId))
          return { deleted: true }
        }
        if ((campaignId === undefined) === (content === undefined)) {
          return { code: 'VALIDATION_ERROR', error: 'Name one email to save: campaignId or content.' }
        }
        const saved = typeof campaignId === 'string'
          ? (await readNewsletterCampaign(context.prisma, scope, Id.parse(campaignId))).content
          : content
        return saveTemplate(context.prisma, scope.actorContext, scope,
          NewsletterTemplateCreateSchema.parse({ content: saved, name }))
      }),
  },
  {
    name: 'nessie_newsletter_settings_get', title: 'Read newsletter settings, senders and agents', effect: 'read',
    description: 'Read team newsletter settings with eligible senders and follow-up agents (`mode: settings`, default). '
      + 'Choose `senders` or `agents` to read only that list.',
    inputSchema: { mode: SettingsReadMode.optional() },
    run: async (context, input) => {
      const mode = SettingsReadMode.parse(input.mode ?? 'settings')
      if (mode === 'senders') {
        return withNewsletter(context, 'clients_read', async (scope) =>
          ({ senders: await listNewsletterSenders(context.prisma, scope) }))
      }
      if (mode === 'agents') {
        return withNewsletter(context, 'clients_read', async (scope) =>
          ({ agents: await listNewsletterAgents(context.prisma, scope) }))
      }
      return withNewsletterRuntime(context, 'clients_read', async (scope, runtime) => {
        const [settings, senders, agents] = await Promise.all([
          readNewsletterSettings(context.prisma, scope),
          listNewsletterSenders(context.prisma, scope),
          listNewsletterAgents(context.prisma, scope),
        ])
        return { ...settings, senders, agents, challengeSettingsUrl: challengeSettingsUrl(runtime.adminOrigin()) }
      })
    },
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
        await requireReadableNewsletterFolder(context.knowledge, scope.actorContext, patch.picturesFolder.spaceId)
      }
      try {
        const settings = await updateSettings(context.prisma, scope.actorContext, scope, patch, runtime.secretStore)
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
      + 'null to clear it. Find eligible agents with nessie_newsletter_settings_get.',
    inputSchema: { listId: Id, ...NewsletterListAgentUpdateSchema.shape },
    run: (context, { listId, ...args }) => withNewsletter(context, 'clients_write', (scope) =>
      setListAgent(context.prisma, scope.actorContext, scope, Id.parse(listId),
        NewsletterListAgentUpdateSchema.parse(args).agentId)),
  },
  {
    name: 'nessie_newsletter_subscriber_alerts_get', title: 'Read subscriber alerts and eligible agents', effect: 'read',
    description: 'Read your own newsletter subscriber alert agent, channel, cadence and timezone in the selected team, '
      + 'along with eligible alert agents.',
    inputSchema: {},
    run: (context) => withNewsletter(context, 'clients_read', async (scope) => {
      const [preference, { agents }] = await Promise.all([
        readSubscriberAlertPreference(context.prisma, scope),
        listSubscriberAlertAgents(context.prisma, scope),
      ])
      return { ...preference, availableAgents: agents }
    }),
  },
  {
    name: 'nessie_newsletter_subscriber_alerts_update', title: 'Update your subscriber alerts', effect: 'write',
    description: 'Change your own subscriber alerts. All four are required, so read them with '
      + 'nessie_newsletter_subscriber_alerts_get and send the unchanged ones back. agentId null means your own Personal Assistant.',
    inputSchema: NewsletterSubscriberAlertPreferenceUpdateSchema.shape,
    run: (context, input) => withNewsletter(context, 'clients_write', (scope) =>
      updateSubscriberAlertPreference(context.prisma, scope.actorContext, scope,
        NewsletterSubscriberAlertPreferenceUpdateSchema.parse(input))),
  },
  {
    name: 'nessie_newsletter_record_get', title: 'Read a CRM record’s newsletter standing', effect: 'read', openWorld: true,
    description: 'Read a CRM record’s marketing consent, newsletter suppressions and recent campaigns in this team.',
    inputSchema: { recordId: RecordId },
    run: (context, { recordId }) => withNewsletterRuntime(context, 'clients_read', (scope, runtime) =>
      readRecordStanding(runtime.contacts, scope.actorContext, scope, RecordId.parse(recordId))),
  },
  {
    name: 'nessie_newsletter_record_update', title: 'Record newsletter consent or remove a suppression', effect: 'write',
    effectForInput: ({ action }) => action === 'remove_suppression' ? 'delete' : 'write',
    openWorld: true,
    description: 'Record marketing consent on a CRM record (`action: "consent"` with `recordId` and consent fields), '
      + 'or remove a newsletter skip-list entry (`action: "remove_suppression"` with `suppressionId`, uses the delete runner).',
    inputSchema: {
      action: RecordUpdateAction,
      recordId: RecordId.optional(),
      suppressionId: Id.optional(),
      ...NewsletterConsentUpdateSchema.innerType().partial().shape,
    },
    run: (context, { action: rawAction, recordId, suppressionId, ...args }) => {
      const action = RecordUpdateAction.safeParse(rawAction)
      if (action.success && action.data === 'remove_suppression') {
        return withNewsletter(context, 'clients_write', async (scope) => {
          await removeSuppression(context.prisma, scope.actorContext, scope, Id.parse(suppressionId))
          return { deleted: true }
        })
      }
      return withNewsletterRuntime(context, 'clients_write', (scope, runtime) => {
        RecordUpdateAction.parse(rawAction)
        return setRecordConsent(runtime.contacts, scope.actorContext, scope, RecordId.parse(recordId),
          NewsletterConsentUpdateSchema.parse(args))
      })
    },
  },
]
