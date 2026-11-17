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
 * (Outlook Calendar, Teams, OneDrive, SharePoint, Excel, Slack, WhatsApp
 * Business and Twilio) are recorded with their reasons in
 * docs/standards/app-store.md.
 *
 * Each row is plain data, so it can move into a listing file unchanged.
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
    id: 'b0c7e6d2-7e2a-4f1a-9c3e-000000000105',
    name: 'nessie-builtin-google-drive',
    slug: 'google-drive',
    displayName: 'Google Drive',
    vendor: 'Google',
    integration: 'google-workspace',
    authMethod: 'oauth2',
    shortDescription: 'Your agents search your Google Drive and read your files. They change nothing in Drive.',
    longDescription: 'Connect your Google account on the Google Workspace page and allow Drive. The agents you talk '
      + 'to can then search your Drive and shared drives, see a file\'s details and read the text of Google Docs, '
      + 'Sheets, Slides and text files. They can save a PDF or an Office file into Nessie to read it. They do not '
      + 'change, move, share or delete anything in Drive.\n\n'
      + 'Your account is used only in your own conversations, when you ask.',
    websiteUrl: 'https://drive.google.com',
    primaryCategory: 'files_documents',
    secondaryCategories: ['productivity'],
    tags: ['files', 'search', 'documents', 'shared drives'],
    aliases: ['google drive', 'drive', 'gdrive', 'my drive', 'shared drive', 'google workspace'],
  },
  {
    id: 'b0c7e6d2-7e2a-4f1a-9c3e-000000000106',
    name: 'nessie-builtin-google-docs',
    slug: 'google-docs',
    displayName: 'Google Docs',
    vendor: 'Google',
    integration: 'google-workspace',
    authMethod: 'oauth2',
    shortDescription: 'Your agents read your Google Docs, create new ones and add to them. Nessie asks before each change.',
    longDescription: 'Connect your Google account on the Google Workspace page and choose what agents may do. With '
      + 'reading on, the agents you talk to can read a document you link to. With writing on, they create documents '
      + 'in your Drive and add text to the end of one, and Nessie shows you the exact text and asks before each '
      + 'change.\n\n'
      + 'Your account is used only in your own conversations, when you ask.',
    websiteUrl: 'https://docs.google.com',
    primaryCategory: 'files_documents',
    secondaryCategories: ['productivity'],
    tags: ['documents', 'writing', 'proposals'],
    aliases: ['google docs', 'docs', 'gdocs', 'google document', 'google workspace'],
  },
  {
    id: 'b0c7e6d2-7e2a-4f1a-9c3e-000000000107',
    name: 'nessie-builtin-google-sheets',
    slug: 'google-sheets',
    displayName: 'Google Sheets',
    vendor: 'Google',
    integration: 'google-workspace',
    authMethod: 'oauth2',
    shortDescription: 'Your agents read your Google Sheets and add or change rows. Nessie asks before each change.',
    longDescription: 'Connect your Google account on the Google Workspace page and choose what agents may do. With '
      + 'reading on, the agents you talk to can list a spreadsheet\'s tabs and read its cells. With changes on, they '
      + 'add rows to a table and replace the values in a range, and Nessie shows you every cell and asks before each '
      + 'change.\n\n'
      + 'Your account is used only in your own conversations, when you ask.',
    websiteUrl: 'https://sheets.google.com',
    primaryCategory: 'files_documents',
    secondaryCategories: ['data_databases', 'productivity'],
    tags: ['spreadsheets', 'tables', 'rows', 'reports'],
    aliases: ['google sheets', 'sheets', 'gsheets', 'google spreadsheet', 'spreadsheet', 'google workspace'],
  },
  {
    id: 'b0c7e6d2-7e2a-4f1a-9c3e-000000000108',
    name: 'nessie-builtin-google-slides',
    slug: 'google-slides',
    displayName: 'Google Slides',
    vendor: 'Google',
    integration: 'google-workspace',
    authMethod: 'oauth2',
    shortDescription: 'Your agents read the text and speaker notes of your Google Slides.',
    longDescription: 'Connect your Google account on the Google Workspace page and allow Slides. The agents you talk '
      + 'to can then read the text and speaker notes of each slide in a presentation you link to. They do not change '
      + 'presentations.\n\n'
      + 'Your account is used only in your own conversations, when you ask.',
    websiteUrl: 'https://slides.google.com',
    primaryCategory: 'files_documents',
    secondaryCategories: ['productivity'],
    tags: ['presentations', 'slides', 'decks'],
    aliases: ['google slides', 'slides', 'gslides', 'presentation', 'deck', 'google workspace'],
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
]
