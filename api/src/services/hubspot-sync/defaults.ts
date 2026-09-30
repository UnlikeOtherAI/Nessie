import {
  HUBSPOT_SYNC_GROUPS,
  HubSpotSyncConfigSchema,
  type HubSpotSyncConfig,
  type HubSpotSyncField,
  type HubSpotSyncGroup,
} from '@nessie/schemas'

const field = (
  deepcrm: string,
  hubspot: string | string[],
  codec: HubSpotSyncField['codec'] = 'text',
): HubSpotSyncField => ({
  deepcrm,
  hubspot: typeof hubspot === 'string' ? [hubspot] : hubspot,
  codec,
  options: [],
})
export const DEFAULT_FIELDS: Record<HubSpotSyncGroup, HubSpotSyncField[]> = {
  contacts: [
    field('name', ['firstname', 'lastname'], 'name'),
    field('emails', 'email', 'list'),
    field('phones', ['phone', 'mobilephone'], 'list'),
    field('title', 'jobtitle'),
    field('lifecycle_stage', 'lifecyclestage', 'option'),
  ],
  companies: [
    field('name', 'name'),
    field('domains', 'domain', 'list'),
    field('industry', 'industry', 'option'),
    field('annual_revenue', 'annualrevenue', 'currency'),
    field('lifecycle_stage', 'lifecyclestage', 'option'),
  ],
  deals: [
    field('name', 'dealname'),
    field('stage', 'dealstage', 'option'),
    field('amount', 'amount', 'currency'),
    field('close_date', 'closedate', 'date'),
  ],
  tickets: [
    field('subject', 'subject'),
    field('description', 'content'),
    field('status', 'hs_pipeline_stage', 'option'),
    field('priority', 'hs_ticket_priority', 'option'),
  ],
  tasks: [
    field('title', 'hs_task_subject'),
    field('body', 'hs_task_body'),
    field('status', 'hs_task_status', 'option'),
    field('due_at', 'hs_timestamp', 'datetime'),
  ],
  notes: [field('body', 'hs_note_body'), field('hubspot_occurred_at', 'hs_timestamp', 'datetime')],
  calls: [
    field('subject', 'hs_call_title'),
    field('body', 'hs_call_body'),
    field('occurred_at', 'hs_timestamp', 'datetime'),
    field('direction', 'hs_call_direction', 'option'),
  ],
  meetings: [
    field('subject', 'hs_meeting_title'),
    field('body', 'hs_meeting_body'),
    field('occurred_at', 'hs_timestamp', 'datetime'),
  ],
  emails: [
    field('subject', 'hs_email_subject'),
    field('body', 'hs_email_text'),
    field('occurred_at', 'hs_timestamp', 'datetime'),
    field('direction', 'hs_email_direction', 'option'),
    field('hubspot_email_metadata', 'hubspot_email_metadata', 'json'),
  ],
}
export const defaultSyncConfig = (): HubSpotSyncConfig =>
  HubSpotSyncConfigSchema.parse({
    groups: Object.fromEntries(
      HUBSPOT_SYNC_GROUPS.map((group) => [
        group,
        {
          direction: 'off',
          fields: DEFAULT_FIELDS[group],
        },
      ]),
    ),
  })
