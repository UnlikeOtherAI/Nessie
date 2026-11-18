import type { McpAppCategory } from '@prisma/client'
import type { IntegrationSlug } from '@nessie/schemas'

/**
 * Built-in apps: one catalogue row per product that one of Nessie's own
 * connectors covers today, so a person finds "Gmail" on Apps and an agent can
 * offer it in a conversation (docs/standards/app-store.md → "Built-in apps").
 *
 * This is the one list both seeds read: `seed-connectors.ts` writes each row
 * with the `builtin` transport naming its Integrations page, and
 * `seed-apps.ts` gives it its listing. A product is here only when its
 * connector does something for that product now; the services that are not
 * are recorded with their reasons in docs/standards/app-store.md.
 *
 * Copy follows the store's rule: what a person's agents can do, in plain
 * words, and nothing the connector does not do.
 */
export type BuiltinAppListing = {
  /** Fixed catalogue id; never reused. */
  id: string
  /** Catalogue `name`, prefixed so it never meets a registry or custom app's name. */
  name: string
  slug: string
  displayName: string
  vendor: string
  integration: IntegrationSlug
  /** How the Integrations page signs the person in; the card says it before Connect. */
  authMethod: 'oauth2'
  shortDescription: string
  longDescription: string
  websiteUrl: string
  primaryCategory: McpAppCategory
  secondaryCategories: McpAppCategory[]
  tags: string[]
  /** The words someone types when they want this product. */
  aliases: string[]
}

export const BUILTIN_APP_LISTINGS: readonly BuiltinAppListing[] = [
  {
    id: 'b0c7e6d2-7e2a-4f1a-9c3e-000000000101',
    name: 'nessie-builtin-gmail',
    slug: 'gmail',
    displayName: 'Gmail',
    vendor: 'Google',
    integration: 'google-workspace',
    authMethod: 'oauth2',
    shortDescription: 'Your agents search, read and draft your Gmail. Nessie asks before anything is sent.',
    longDescription: 'Connect your Google account on the Google Workspace page and choose what agents may do. '
      + 'With reading on, the agents you talk to can search your mail, read threads and open attachments. With '
      + 'drafting on, they write and edit drafts and send them as you, and Nessie asks you before each one goes. '
      + 'With organising on, they apply labels, archive messages and move them to the bin.\n\n'
      + 'Your account is used only in your own conversations, when you ask.',
    websiteUrl: 'https://mail.google.com',
    primaryCategory: 'communication',
    secondaryCategories: ['productivity'],
    tags: ['email', 'inbox', 'drafts', 'labels', 'attachments'],
    aliases: ['gmail', 'google mail', 'email', 'mail', 'inbox', 'google workspace'],
  },
  {
    id: 'b0c7e6d2-7e2a-4f1a-9c3e-000000000102',
    name: 'nessie-builtin-google-calendar',
    slug: 'google-calendar',
    displayName: 'Google Calendar',
    vendor: 'Google',
    integration: 'google-workspace',
    authMethod: 'oauth2',
    shortDescription: 'Your agents read your Google Calendar, find free time and manage your events.',
    longDescription: 'Connect your Google account on the Google Workspace page and choose what agents may do. '
      + 'The agents you talk to can list your calendars, read events and see when you are free. With calendar '
      + 'changes on, they create, update and cancel events and answer invitations for you.\n\n'
      + 'Your account is used only in your own conversations, when you ask.',
    websiteUrl: 'https://calendar.google.com',
    primaryCategory: 'productivity',
    secondaryCategories: ['communication'],
    tags: ['calendar', 'events', 'meetings', 'availability', 'scheduling'],
    aliases: ['google calendar', 'gcal', 'calendar', 'schedule', 'availability', 'google workspace'],
  },
  {
    id: 'b0c7e6d2-7e2a-4f1a-9c3e-000000000103',
    name: 'nessie-builtin-google-meet',
    slug: 'google-meet',
    displayName: 'Google Meet',
    vendor: 'Google',
    integration: 'google-workspace',
    authMethod: 'oauth2',
    shortDescription: 'Your Personal Assistant creates Google Meet links and starts calls with them.',
    longDescription: 'Connect your Google account on the Google Workspace page and allow it to create Meet '
      + 'links. Your Personal Assistant can then make a Google Meet link when you ask for one, or start a call '
      + 'in a channel and ring its members with that link.\n\n'
      + 'The link is created with your own Google account.',
    websiteUrl: 'https://meet.google.com',
    primaryCategory: 'communication',
    secondaryCategories: ['productivity'],
    tags: ['video calls', 'meetings', 'meeting links'],
    aliases: ['google meet', 'meet', 'video call', 'meeting link', 'google workspace'],
  },
  {
    id: 'b0c7e6d2-7e2a-4f1a-9c3e-000000000104',
    name: 'nessie-builtin-outlook-mail',
    slug: 'outlook-mail',
    displayName: 'Outlook Mail',
    vendor: 'Microsoft',
    integration: 'microsoft-365',
    authMethod: 'oauth2',
    shortDescription: 'Your assistant reviews new Outlook mail. Nessie reads your mail and never sends it.',
    longDescription: 'Sign in with Microsoft on the Microsoft 365 page. Nessie then imports your new mail every '
      + 'few minutes, and an Email received trigger can wake your Personal Assistant to review a message when it '
      + 'arrives.\n\n'
      + 'Nessie only reads your mail. It does not send, move or delete anything in Outlook.',
    websiteUrl: 'https://outlook.office.com',
    primaryCategory: 'communication',
    secondaryCategories: [],
    tags: ['email', 'inbox', 'microsoft 365'],
    aliases: ['outlook', 'outlook mail', 'microsoft mail', 'exchange', 'email', 'office 365', 'microsoft 365'],
  },
  {
    id: 'b0c7e6d2-7e2a-4f1a-9c3e-000000000120',
    name: 'nessie-builtin-slack',
    slug: 'slack',
    displayName: 'Slack',
    vendor: 'Slack',
    integration: 'slack',
    authMethod: 'oauth2',
    shortDescription: 'Your agents search the Slack messages Nessie imports for you, and post as you once you approve.',
    longDescription: 'Sign in with Slack on the Slack page and choose which channels and direct messages Nessie '
      + 'imports. The agents you talk to can then list your conversations, search the imported messages and read '
      + 'a whole thread, so you can ask what was decided or who asked you for something. They can also post a '
      + 'message or a thread reply as you, and each one goes only after you approve its exact text.\n\n'
      + 'Your messages are used only in your own conversations, when you ask. Nessie does not react, edit or delete '
      + 'anything in Slack.',
    websiteUrl: 'https://slack.com',
    primaryCategory: 'communication',
    secondaryCategories: ['productivity'],
    tags: ['chat', 'messages', 'channels', 'threads', 'direct messages'],
    aliases: ['slack', 'slack messages', 'slack channels', 'slack search', 'chat'],
  },
]
