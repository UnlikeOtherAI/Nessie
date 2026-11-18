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
 * (Google Drive, Docs, Sheets and Slides) are recorded with their reasons in
 * docs/standards/app-store.md.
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
  /**
   * The copy while the operator setting this product's full description
   * depends on is off, so the row never offers what the installation cannot do
   * yet. Both seeds write it from the setting (`builtinAppCopy`).
   */
  untilEnabled?: BuiltinAppCopy & { setting: keyof BuiltinAppGates }
}

/**
 * Operator settings a built-in app's copy depends on (`@nessie/config`
 * `integrations`). Slack posting needs `chat:write` in the Slack app
 * registration first (docs/standards/comms-connector.md → "Posting to Slack").
 */
export type BuiltinAppGates = { slackPostingEnabled: boolean }

type BuiltinAppCopy = { shortDescription: string; longDescription: string }

/** The copy a seed writes for this app under these operator settings. */
export const builtinAppCopy = (app: BuiltinAppListing, gates: BuiltinAppGates): BuiltinAppCopy =>
  app.untilEnabled && !gates[app.untilEnabled.setting]
    ? { shortDescription: app.untilEnabled.shortDescription, longDescription: app.untilEnabled.longDescription }
    : { shortDescription: app.shortDescription, longDescription: app.longDescription }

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
    untilEnabled: {
      setting: 'slackPostingEnabled',
      shortDescription: 'Your agents search the Slack messages Nessie imports for you. Posting is not available yet.',
      longDescription: 'Sign in with Slack on the Slack page and choose which channels and direct messages Nessie '
        + 'imports. The agents you talk to can then list your conversations, search the imported messages and read '
        + 'a whole thread, so you can ask what was decided or who asked you for something. Posting as you is not '
        + 'available yet: the Nessie operator has to enable it first.\n\n'
        + 'Your messages are used only in your own conversations, when you ask. Nessie does not post, react, edit or '
        + 'delete anything in Slack.',
    },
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
