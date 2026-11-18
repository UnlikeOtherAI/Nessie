import type { McpAppCategory } from '@prisma/client'
import type { GoogleCapabilityId, IntegrationSlug } from '@nessie/schemas'

/**
 * Built-in apps: one catalogue row per product that one of Nessie's own
 * connectors covers today, so a person finds "Gmail" on Apps and an agent can
 * offer it in a conversation (docs/standards/app-store.md → "Built-in apps").
 *
 * This is the one list both seeds read: `seed-connectors.ts` writes each row
 * with the `builtin` transport naming its Integrations page, and
 * `seed-apps.ts` gives it its listing. A product is here only when its
 * connector does something for that product now.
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
  /**
   * A Google product's permissions. When the operator has approved none of
   * them for the Google sign-in, the row says not available yet instead of
   * offering Connect (docs/standards/google-workspace.md → "Approved capabilities").
   */
  googleCapabilities?: readonly GoogleCapabilityId[]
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
    googleCapabilities: ['gmail.read', 'gmail.compose', 'gmail.send', 'gmail.modify'],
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
    googleCapabilities: ['calendar.read', 'calendar.freebusy', 'calendar.write'],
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
    googleCapabilities: ['meet.create'],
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
    id: 'b0c7e6d2-7e2a-4f1a-9c3e-000000000110',
    name: 'nessie-builtin-google-drive',
    slug: 'google-drive',
    displayName: 'Google Drive',
    vendor: 'Google',
    integration: 'google-workspace',
    googleCapabilities: ['drive.read'],
    authMethod: 'oauth2',
    shortDescription: 'Your agents search your Google Drive and read your files. They change nothing in Drive.',
    longDescription: 'Connect your Google account on the Google Workspace page and allow Drive. The agents you talk '
      + 'to can then search your Drive and shared drives, see a file\'s details and read the text of Google Docs, '
      + 'Sheets, Slides and text files, PDFs and Office documents included. They do not change, move, share or '
      + 'delete anything in Drive.\n\n'
      + 'Your account is used only in your own conversations, when you ask.',
    websiteUrl: 'https://drive.google.com',
    primaryCategory: 'files_documents',
    secondaryCategories: ['productivity'],
    tags: ['files', 'search', 'documents', 'shared drives'],
    aliases: ['google drive', 'drive', 'gdrive', 'my drive', 'shared drive', 'google workspace'],
  },
  {
    id: 'b0c7e6d2-7e2a-4f1a-9c3e-000000000111',
    name: 'nessie-builtin-google-docs',
    slug: 'google-docs',
    displayName: 'Google Docs',
    vendor: 'Google',
    integration: 'google-workspace',
    googleCapabilities: ['docs.read', 'docs.write'],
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
    id: 'b0c7e6d2-7e2a-4f1a-9c3e-000000000112',
    name: 'nessie-builtin-google-sheets',
    slug: 'google-sheets',
    displayName: 'Google Sheets',
    vendor: 'Google',
    integration: 'google-workspace',
    googleCapabilities: ['sheets.read', 'sheets.write'],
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
    id: 'b0c7e6d2-7e2a-4f1a-9c3e-000000000113',
    name: 'nessie-builtin-google-slides',
    slug: 'google-slides',
    displayName: 'Google Slides',
    vendor: 'Google',
    integration: 'google-workspace',
    googleCapabilities: ['slides.read'],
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
  {
    id: 'b0c7e6d2-7e2a-4f1a-9c3e-000000000120',
    name: 'nessie-builtin-slack',
    slug: 'slack',
    displayName: 'Slack',
    vendor: 'Slack',
    integration: 'slack',
    authMethod: 'oauth2',
    shortDescription: 'Your agents search and read the Slack messages Nessie imports for you. They cannot post.',
    longDescription: 'Sign in with Slack on the Slack page and choose which channels and direct messages Nessie '
      + 'imports. The agents you talk to can then list your conversations, search the imported messages and read '
      + 'a whole thread, so you can ask what was decided or who asked you for something.\n\n'
      + 'Your messages are used only in your own conversations, when you ask. Nessie does not post, react or '
      + 'change anything in Slack.',
    websiteUrl: 'https://slack.com',
    primaryCategory: 'communication',
    secondaryCategories: ['productivity'],
    tags: ['chat', 'messages', 'channels', 'threads', 'direct messages'],
    aliases: ['slack', 'slack messages', 'slack channels', 'slack search', 'chat'],
  },
  {
    id: 'b0c7e6d2-7e2a-4f1a-9c3e-000000000105',
    name: 'nessie-builtin-outlook-calendar',
    slug: 'outlook-calendar',
    displayName: 'Outlook Calendar',
    vendor: 'Microsoft',
    integration: 'microsoft-365',
    authMethod: 'oauth2',
    shortDescription: 'Your agents read your Outlook calendar, find free time and create events when you approve.',
    longDescription: 'Sign in with Microsoft on the Microsoft 365 page and choose what agents may do. With reading on, '
      + 'the agents you talk to can list and read your events and see when you and your colleagues are free. '
      + 'With event creation on, they create events and invite guests, and Nessie asks you before each one.\n\n'
      + 'Your account is used only in your own conversations, when you ask.',
    websiteUrl: 'https://outlook.office.com/calendar',
    primaryCategory: 'productivity',
    secondaryCategories: ['communication'],
    tags: ['calendar', 'events', 'meetings', 'availability', 'microsoft 365'],
    aliases: ['outlook calendar', 'outlook', 'calendar', 'schedule', 'availability', 'office 365', 'microsoft 365'],
  },
  {
    id: 'b0c7e6d2-7e2a-4f1a-9c3e-000000000106',
    name: 'nessie-builtin-microsoft-teams',
    slug: 'microsoft-teams',
    displayName: 'Microsoft Teams',
    vendor: 'Microsoft',
    integration: 'microsoft-365',
    authMethod: 'oauth2',
    shortDescription: 'Your agents read your Teams chats and channels, post when you approve, and make Teams call links.',
    longDescription: 'Sign in with a Microsoft work or school account on the Microsoft 365 page and choose what '
      + 'agents may do. The agents you talk to can list your chats, teams and channels and read their recent '
      + 'messages, and post a message in a chat or a channel after you approve it. Your Personal Assistant can '
      + 'create a Teams meeting link, or start a call with one.\n\n'
      + 'Reading channel messages needs your Microsoft 365 administrator to approve Nessie first. Your account '
      + 'is used only in your own conversations, when you ask.',
    websiteUrl: 'https://teams.microsoft.com',
    primaryCategory: 'communication',
    secondaryCategories: ['productivity'],
    tags: ['chat', 'channels', 'messages', 'video calls', 'meeting links', 'microsoft 365'],
    aliases: ['microsoft teams', 'teams', 'ms teams', 'teams chat', 'teams meeting', 'office 365', 'microsoft 365'],
  },
  {
    id: 'b0c7e6d2-7e2a-4f1a-9c3e-000000000107',
    name: 'nessie-builtin-onedrive',
    slug: 'onedrive',
    displayName: 'OneDrive',
    vendor: 'Microsoft',
    integration: 'microsoft-365',
    authMethod: 'oauth2',
    shortDescription: 'Your agents search your OneDrive and read its documents, PDFs and spreadsheets.',
    longDescription: 'Sign in with Microsoft on the Microsoft 365 page and allow reading your OneDrive files. The '
      + 'agents you talk to can search your OneDrive, list its folders and read a file as text. Nothing is copied '
      + 'into Nessie, and nothing in your OneDrive is changed.\n\n'
      + 'Your account is used only in your own conversations, when you ask.',
    websiteUrl: 'https://onedrive.live.com',
    primaryCategory: 'productivity',
    secondaryCategories: [],
    tags: ['files', 'documents', 'cloud storage', 'microsoft 365'],
    aliases: ['onedrive', 'one drive', 'microsoft files', 'office 365', 'microsoft 365'],
  },
  {
    id: 'b0c7e6d2-7e2a-4f1a-9c3e-000000000108',
    name: 'nessie-builtin-sharepoint',
    slug: 'sharepoint',
    displayName: 'SharePoint',
    vendor: 'Microsoft',
    integration: 'microsoft-365',
    authMethod: 'oauth2',
    shortDescription: 'Your agents find your SharePoint sites and read the files in their document libraries.',
    longDescription: 'Sign in with a Microsoft work or school account on the Microsoft 365 page and allow reading '
      + 'SharePoint sites. The agents you talk to can find the sites you can open, list their document libraries '
      + 'and read a file as text. Nothing is copied into Nessie, and nothing in SharePoint is changed.\n\n'
      + 'Your account is used only in your own conversations, when you ask.',
    websiteUrl: 'https://www.microsoft.com/microsoft-365/sharepoint',
    primaryCategory: 'productivity',
    secondaryCategories: [],
    tags: ['files', 'documents', 'intranet', 'document libraries', 'microsoft 365'],
    aliases: ['sharepoint', 'share point', 'intranet', 'document library', 'office 365', 'microsoft 365'],
  },
  {
    id: 'b0c7e6d2-7e2a-4f1a-9c3e-000000000109',
    name: 'nessie-builtin-microsoft-excel',
    slug: 'microsoft-excel',
    displayName: 'Microsoft Excel',
    vendor: 'Microsoft',
    integration: 'microsoft-365',
    authMethod: 'oauth2',
    shortDescription: 'Your agents read Excel workbooks, and add rows or update cells when you approve.',
    longDescription: 'Sign in with a Microsoft work or school account on the Microsoft 365 page and choose what '
      + 'agents may do. With OneDrive reading on, the agents you talk to can read ranges in your workbooks, and in '
      + 'SharePoint workbooks when SharePoint reading is on too. With workbook changes on, they add rows and '
      + 'update cells in your OneDrive workbooks, and Nessie asks you before each change.\n\n'
      + 'Your account is used only in your own conversations, when you ask.',
    websiteUrl: 'https://www.microsoft.com/microsoft-365/excel',
    primaryCategory: 'productivity',
    secondaryCategories: [],
    tags: ['spreadsheets', 'workbooks', 'tables', 'microsoft 365'],
    aliases: ['excel', 'microsoft excel', 'spreadsheet', 'workbook', 'office 365', 'microsoft 365'],
  },
]
