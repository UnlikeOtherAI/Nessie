import type { Surface } from './page-types'

/** Clients shares one stack for contact identities, CRM records, fields and conversations. */
export const createClientsSurfaces = (commsRoot: string, adminRoot: string): Surface[] => [
  {
    fillsViewport: true, depth: 2, pattern: /^\/comms\/tasks\/([^/]+)$/,
    identityOf: match => `client-task:${match[1]}`, keyScope: () => 'client-task',
    root: commsRoot, section: 'comms', type: 'detail', parent: 'origin',
    parentOf: () => ({ label: 'Back to Tasks', pathname: '/comms/tasks' }),
    intent: { state: ['provider', 'teamId', 'objectId', 'recordId', 'action'] },
  },
  {
    fillsViewport: true, depth: 1, pattern: /^\/comms\/tasks$/,
    root: commsRoot, section: 'comms', type: 'detail', parent: 'origin',
    parentOf: () => ({ label: 'Back to Clients', pathname: commsRoot }),
    intent: { state: ['assignee', 'state', 'cursor', 'trail', 'page', 'direction', 'limit', 'scope'] },
  },
  {
    // Clients › Calendar: who in the team is free. The day or week on screen
    // and the people shown live in the address, so a link reopens the view.
    fillsViewport: true, depth: 1, pattern: /^\/comms\/calendar$/,
    root: commsRoot, section: 'comms', type: 'detail',
    parentOf: () => ({ label: 'Back to Clients', pathname: commsRoot }),
    // `schedule` and `guest` are a doorway's request for a meeting, consumed once.
    intent: { consume: ['schedule', 'guest'], state: ['view', 'day', 'people', 'length'] },
  },
  {
    // The email builder: a flow over its campaign, whose Back is Done.
    fillsViewport: true,
    depth: 3,
    identityOf: (match) => `newsletter-content:${match[1]}`,
    keyScope: () => 'newsletter-content',
    parentOf: (match) => ({ label: 'Back to campaign', pathname: `/comms/newsletter/campaigns/${match[1]}` }),
    pattern: /^\/comms\/newsletter\/campaigns\/([^/]+)\/content$/,
    root: commsRoot,
    section: 'comms',
    type: 'flow',
  },
  {
    // One campaign: its setup while it is a draft, its report once sent. The
    // report's tab and recipients filter live in the address.
    fillsViewport: true,
    depth: 2,
    identityOf: (match) => `newsletter-campaign:${match[1]}`,
    intent: { state: ['tab', 'show', 'q'] },
    keyScope: () => 'newsletter-campaign',
    parent: 'origin',
    parentOf: () => ({ label: 'Back to Newsletter', pathname: '/comms/newsletter' }),
    pattern: /^\/comms\/newsletter\/campaigns\/([^/]+)$/,
    root: commsRoot,
    section: 'comms',
    type: 'detail',
  },
  {
    // One contact form: what it asks, how it goes on a site, the messages it
    // brought. The tab and the messages' filter live in the address.
    fillsViewport: true,
    depth: 2,
    identityOf: (match) => `contact-form:${match[1]}`,
    intent: { state: ['tab', 'show', 'q'] },
    keyScope: () => 'contact-form',
    parent: 'origin',
    parentOf: () => ({ label: 'Back to Contact forms', pathname: '/comms/contact-forms' }),
    pattern: /^\/comms\/contact-forms\/([^/]+)$/,
    root: commsRoot,
    section: 'comms',
    type: 'detail',
  },
  {
    // One message template: its wording per channel and language; its dialogs open over it.
    fillsViewport: true,
    depth: 2,
    identityOf: (match) => `outreach-template:${match[1]}`,
    keyScope: () => 'outreach-template',
    parent: 'origin',
    parentOf: () => ({ label: 'Back to Templates', pathname: '/comms/outreach?tab=templates' }),
    pattern: /^\/comms\/outreach\/templates\/([^/]+)$/,
    root: commsRoot,
    section: 'comms',
    type: 'detail',
  },
  {
    // Contact forms: every form the team put on a site, under Contacts.
    fillsViewport: true,
    depth: 1,
    parentOf: () => ({ label: 'Back to Clients', pathname: commsRoot }),
    pattern: /^\/comms\/contact-forms$/,
    root: commsRoot,
    section: 'comms',
    type: 'detail',
  },
  {
    // One signup form: what it asks, how it goes on a site, who came in
    // through it. The tab and the signups' filter live in the address.
    fillsViewport: true,
    depth: 2,
    identityOf: (match) => `newsletter-form:${match[1]}`,
    intent: { state: ['tab', 'show', 'q'] },
    keyScope: () => 'newsletter-form',
    parent: 'origin',
    parentOf: () => ({ label: 'Back to Newsletter', pathname: '/comms/newsletter?tab=forms' }),
    pattern: /^\/comms\/newsletter\/forms\/([^/]+)$/,
    root: commsRoot,
    section: 'comms',
    type: 'detail',
  },
  {
    // Newsletter: campaigns, performance, signup forms and settings over one
    // tab param; a list's "Send a newsletter" arrives with `new=1&list=<id>`
    // and its "Signup form" with `newForm=1&list=<id>`, each consumed once.
    fillsViewport: true,
    depth: 1,
    intent: { consume: ['new', 'newForm', 'list'], state: ['tab', 'status', 'q', 'range'] },
    parentOf: () => ({ label: 'Back to Clients', pathname: commsRoot }),
    pattern: /^\/comms\/newsletter$/,
    root: commsRoot,
    section: 'comms',
    type: 'detail',
  },
  {
    // One Outbox message (docs/standards/clients-outbox.md): drawn beside its
    // list on split, as the Inbox draws a conversation, and pushed over it on
    // a phone. The list it was opened from lives in the address.
    depth: 2,
    fillsViewport: true,
    identityOf: (match) => `outbox-item:${match[1]}`,
    intent: { state: ['view', 'request'] },
    keyScope: () => 'outbox-item',
    parent: 'origin',
    parentOf: () => ({ label: 'Back to Outbox', pathname: '/comms/outbox' }),
    pattern: /^\/comms\/outbox\/([^/]+)$/,
    root: commsRoot,
    section: 'comms',
    splitInline: true,
    type: 'nested',
  },
  {
    // Clients › Outbox: what agents prepared for a person to send, one list at a time.
    fillsViewport: true,
    depth: 1,
    intent: { state: ['view', 'request'] },
    parentOf: () => ({ label: 'Back to Clients', pathname: commsRoot }),
    pattern: /^\/comms\/outbox$/,
    root: commsRoot,
    section: 'comms',
    type: 'detail',
  },
  {
    // One outreach batch: its setup until it is sent, its delivery after. The
    // recipients' filter and search live in the address.
    fillsViewport: true,
    depth: 2,
    identityOf: (match) => `outreach-batch:${match[1]}`,
    intent: { state: ['show', 'q'] },
    keyScope: () => 'outreach-batch',
    parent: 'origin',
    parentOf: () => ({ label: 'Back to Outreach', pathname: '/comms/outreach' }),
    pattern: /^\/comms\/outreach\/batches\/([^/]+)$/,
    root: commsRoot,
    section: 'comms',
    type: 'detail',
  },
  {
    // Outreach: the batches over one tab param; a list's "Message this list…"
    // arrives with `new=1&list=<id>`, consumed once.
    fillsViewport: true,
    depth: 1,
    intent: { consume: ['new', 'list'], state: ['tab'] },
    parentOf: () => ({ label: 'Back to Clients', pathname: commsRoot }),
    pattern: /^\/comms\/outreach$/,
    root: commsRoot,
    section: 'comms',
    type: 'detail',
  },
  {
    fillsViewport: true, depth: 4,
    pattern: /^\/comms\/accounts\/([^/]+)\/activity\/threads\/([^/]+)\/replies\/([^/]+)$/,
    identityOf: (match) => `comms-activity-thread:${match[1]}:${match[2]}`, keyScope: () => 'comms-activity',
    root: commsRoot, section: 'comms', type: 'nested', splitInline: true,
    parentOf: (match) => ({ label: 'Back to Agent Activity',
      pathname: `/comms/accounts/${match[1]}/activity/threads/${match[2]}` }),
  },
  {
    fillsViewport: true, depth: 3,
    pattern: /^\/comms\/accounts\/([^/]+)\/activity\/threads\/([^/]+)$/,
    identityOf: (match) => `comms-activity-thread:${match[1]}:${match[2]}`, keyScope: () => 'comms-activity',
    root: commsRoot, section: 'comms', type: 'nested', splitInline: true, parent: 'origin',
    parentOf: (match) => ({ label: 'Back to Agent Activity', pathname: `/comms/accounts/${match[1]}/activity` }),
    intent: { state: ['cursor', 'trail', 'page', 'direction', 'limit', 'scope'] },
  },
  {
    fillsViewport: true, depth: 2,
    pattern: /^\/comms\/accounts\/([^/]+)\/activity$/,
    identityOf: (match) => `comms-activity:${match[1]}`, keyScope: () => 'comms-activity',
    root: commsRoot, section: 'comms', type: 'detail', parent: 'origin',
    parentOf: (match) => ({ label: 'Back to Account', pathname: `/comms/accounts/${match[1]}` }),
    intent: { state: ['thread', 'cursor', 'trail', 'page', 'direction', 'limit', 'scope'] },
  },
  {
    fillsViewport: true,
    depth: 2, pattern: /^\/comms\/records\/([^/]+)\/([^/]+)\/([^/]+)\/([^/]+)$/,
    identityOf: (match) => `crm-record:${match[1]}:${match[2]}:${match[3]}:${match[4]}`,
    keyScope: () => 'crm-record', root: commsRoot, section: 'comms', type: 'detail', parent: 'origin',
    parentOf: (match) => ({ label: 'Back to Records', pathname: `/comms/objects/${match[1]}/${match[2]}/${match[3]}` }),
    intent: { consume: ['entry'], state: ['section', 'relationship', 'related_cursor', 'related_trail', 'related_page', 'related_direction',
      'related_limit', 'related_scope', 'reference_cursor', 'reference_trail', 'reference_page', 'reference_direction',
      'reference_limit', 'reference_scope', 'assignee', 'state', 'cursor', 'trail', 'page', 'direction', 'limit', 'scope'] },
  },
  {
    fillsViewport: true,
    depth: 2, pattern: /^\/comms\/profile-model\/([^/]+)\/([^/]+)$/,
    identityOf: (match) => `crm-profile:${match[1]}:${match[2]}`, keyScope: () => 'crm-profile',
    root: commsRoot, section: 'comms', type: 'detail', parent: 'origin',
    parentOf: () => ({ label: 'Back to Businesses', pathname: '/comms/businesses' }),
  },
  {
    fillsViewport: true,
    depth: 1, pattern: /^\/comms\/objects\/([^/]+)\/([^/]+)(?:\/([^/]+))?$/,
    identityOf: (match) => `crm-objects:${match[1]}:${match[2]}:${match[3] ?? ''}`, keyScope: () => 'crm-objects',
    root: commsRoot, section: 'comms', type: 'detail', parent: 'origin',
    parentOf: () => ({ label: 'Back to Businesses', pathname: '/comms/businesses' }),
    intent: { state: ['q', 'cursor', 'page', 'direction', 'trail', 'limit'] },
  },
  {
    fillsViewport: true,
    depth: 1, pattern: /^\/comms\/locations$/, root: commsRoot, section: 'comms', type: 'detail', parent: 'origin',
    parentOf: () => ({ label: 'Back to Clients', pathname: commsRoot }),
    intent: { state: ['team', 'q', 'cursor', 'page', 'direction', 'trail', 'limit'] },
  },
  {
    fillsViewport: true,
    depth: 2, identityOf: (match) => `comms-business:${match[1]}:${match[2]}:${match[3]}`,
    keyScope: () => 'comms-business', parent: 'origin',
    parentOf: () => ({ label: 'Back to Businesses', pathname: '/comms/businesses' }),
    pattern: /^\/comms\/businesses\/([^/]+)\/([^/]+)\/([^/]+)$/,
    intent: { state: ['section', 'assignee', 'state', 'cursor', 'trail', 'page', 'direction', 'limit', 'scope'] },
    root: commsRoot, section: 'comms', type: 'detail',
  },
  {
    fillsViewport: true,
    depth: 2, identityOf: (match) => `comms-fields:${match[1]}`, keyScope: () => 'comms-fields', parent: 'origin',
    parentOf: (match) => match[1] === 'businesses'
      ? { label: 'Back to Businesses', pathname: '/comms/businesses' }
      : { label: 'Back to Contacts', pathname: '/comms/customers' },
    pattern: /^\/comms\/fields\/([^/]+)$/,
    intent: { state: ['team', 'object'] }, root: commsRoot, section: 'comms', type: 'detail',
  },
  {
    fillsViewport: true,
    depth: 1, identityOf: () => 'comms-businesses', keyScope: () => 'comms-businesses',
    parent: 'origin', parentOf: () => ({ label: 'Back to Clients', pathname: commsRoot }),
    pattern: /^\/comms\/businesses$/, intent: { state: ['team', 'q', 'cursor', 'page', 'direction', 'trail', 'limit'] },
    root: commsRoot, section: 'comms', type: 'detail',
  },
  {
    // A person: their CRM record and who they are in Clients — the one page
    // about them (clients-people-list.md §2). Its tab, and the link and merge
    // dialogs it opens over itself, live in the address.
    fillsViewport: true,
    depth: 2,
    identityOf: (match) => `comms-customer:${match[1]}:${match[2]}:${match[3]}`,
    intent: { consume: ['entry'], state: ['section', 'review', 'assign', 'link', 'assignee', 'state',
      'cursor', 'trail', 'page', 'direction', 'limit', 'scope'] },
    keyScope: () => 'comms-customer',
    parent: 'origin',
    parentOf: () => ({ label: 'Back to People', pathname: '/comms/customers' }),
    pattern: /^\/comms\/customers\/([^/]+)\/([^/]+)\/([^/]+)$/,
    root: commsRoot,
    section: 'comms',
    type: 'detail',
  },
  {
    // A contact not in the CRM yet: its section tab, and the merge review,
    // Merge into… picker, address link and Create a person it opens over
    // itself (contact-identities/surfaces.md §5). Once linked it forwards to
    // the person.
    fillsViewport: true,
    depth: 2,
    identityOf: (match) => `comms-contact:${match[1]}`,
    intent: { state: ['section', 'review', 'assign', 'link', 'create'] },
    keyScope: () => 'comms-contact',
    parent: 'origin',
    parentOf: () => ({ label: 'Back to People', pathname: '/comms/customers' }),
    pattern: /^\/comms\/customers\/([^/]+)$/,
    root: commsRoot,
    section: 'comms',
    type: 'detail',
  },
  {
    // Contacts: its view (People, Not in your CRM yet, Merge suggestions —
    // `all` and `records` are People's older spellings, which saved links and
    // Dashboard tiles still carry, and read as People: `commsContactsView`),
    // one of the team's lists, the suggestions' status, a lifecycle stage and
    // its team, an account, search, sort, the shared pager's cursor walk and
    // page size, a suggestion under review, and the import Add contacts is
    // holding. `add` opens Add contacts, once.
    fillsViewport: true,
    depth: 1,
    intent: {
      consume: ['add'],
      state: [
        'view', 'list', 'status', 'stage', 'team', 'endpoint', 'q', 'sort',
        'cursor', 'direction', 'page', 'trail', 'limit', 'review', 'importId',
      ],
    },
    parent: 'origin',
    parentOf: () => ({ label: 'Back to Clients', pathname: commsRoot }),
    pattern: /^\/comms\/customers$/,
    root: commsRoot,
    section: 'comms',
    type: 'detail',
  },
  {
    // Customer records owns the sales lifecycle and the DeepCRM connection doorway.
    fillsViewport: true,
    depth: 1,
    // Retired storage-selection bookmarks redirect to the DeepCRM app.
    intent: { consume: ['provider'] },
    parent: 'origin',
    parentOf: () => ({ label: 'Back to Admin', pathname: adminRoot }),
    pattern: /^\/comms\/crm-settings$/,
    root: adminRoot,
    section: 'admin',
    type: 'detail',
  },
  {
    fillsViewport: true,
    depth: 1,
    parent: 'origin',
    parentOf: () => ({ label: 'Back to Admin', pathname: adminRoot }),
    pattern: /^\/comms\/saved-replies$/,
    root: adminRoot,
    section: 'admin',
    type: 'detail',
  },
  {
    fillsViewport: true,
    depth: 1,
    parent: 'origin',
    parentOf: () => ({ label: 'Back to Admin', pathname: adminRoot }),
    pattern: /^\/comms\/translation-settings$/,
    root: adminRoot,
    section: 'admin',
    type: 'detail',
  },
  {
    fillsViewport: true,
    depth: 1,
    parent: 'origin',
    parentOf: () => ({ label: 'Back to Admin', pathname: adminRoot }),
    pattern: /^\/comms\/email-tracking$/,
    root: adminRoot,
    section: 'admin',
    type: 'detail',
  },
  {
    fillsViewport: true,
    depth: 2,
    parentOf: () => ({ label: 'Back to Customer records', pathname: '/comms/crm-settings' }),
    pattern: /^\/comms\/sales-lifecycle$/,
    root: adminRoot,
    section: 'admin',
    type: 'detail',
  },
  {
    depth: 3,
    identityOf: (match) => `comms-client:${match[1]}`,
    intent: { state: ['view', 'state', 'unreplied', 'endpoint', 'team', 'assignee', 'contact', 'search', 'review', 'link', 'sender'] },
    keyScope: () => 'comms-client',
    parentOf: (match) => ({ label: 'Back to Conversation', pathname: `/comms/conversations/${match[1]}` }),
    pattern: /^\/comms\/conversations\/([^/]+)\/client$/,
    root: commsRoot,
    section: 'comms',
    splitInline: true,
    type: 'nested',
    fillsViewport: true,
  },
  {
    // Connecting Facebook & Instagram returns here from Facebook's sign-in.
    // The attempt's id stays in the address so a reload finds it; this row
    // must precede `/comms/accounts/:id`, which would otherwise match it.
    depth: 2,
    intent: { state: ['session'] },
    parentOf: () => ({ label: 'Back to Channels', pathname: '/comms/accounts' }),
    pattern: /^\/comms\/accounts\/connect$/,
    root: adminRoot,
    section: 'admin',
    type: 'flow',
    fillsViewport: true,
  },
  {
    depth: 2,
    identityOf: (match) => `comms-account:${match[1]}`,
    keyScope: () => 'comms-account',
    parentOf: () => ({ label: 'Back to Channels', pathname: '/comms/accounts' }),
    pattern: /^\/comms\/accounts\/([^/]+)$/,
    root: adminRoot,
    section: 'admin',
    type: 'detail',
    fillsViewport: true,
  },
  {
    depth: 1,
    intent: { state: ['cursor', 'direction', 'page', 'pageSize'] },
    parent: 'origin',
    parentOf: () => ({ label: 'Back to Admin', pathname: adminRoot }),
    pattern: /^\/comms\/accounts$/,
    root: adminRoot,
    section: 'admin',
    type: 'detail',
    fillsViewport: true,
  },
  {
    // The Inbox page draws the open conversation beside its list, so on split
    // it is the Inbox's own screen; a phone pushes it over the list. It is
    // opened from the Inbox and from the Dashboard's Inbox card, so Back
    // returns to whichever did — with that screen's filters, tab and page,
    // which live in its URL — and to the Inbox on a cold link.
    depth: 2,
    identityOf: (match) => `comms-conversation:${match[1]}`,
    intent: { state: ['view', 'state', 'unreplied', 'endpoint', 'team', 'assignee', 'contact', 'search', 'review', 'link', 'sender'] },
    keyScope: () => 'comms-conversation',
    parent: 'origin',
    parentOf: () => ({ label: 'Back to Inbox', pathname: '/comms/inbox' }),
    pattern: /^\/comms\/conversations\/([^/]+)$/,
    root: commsRoot,
    section: 'comms',
    splitInline: true,
    type: 'nested',
    fillsViewport: true,
  },
  {
    // The Clients home: queue, team and trend cards over one team selection.
    fillsViewport: true,
    depth: 1,
    intent: {
      state: ['team', 'range', 'tab', 'inboxPage', 'memberTeam', 'memberStatus', 'memberPage', 'suggestionPage', 'review'],
    },
    parentOf: () => ({ label: 'Back to Clients', pathname: commsRoot }),
    pattern: /^\/comms\/dashboard$/,
    root: commsRoot,
    section: 'comms',
    type: 'detail',
  },
  {
    depth: 1,
    intent: { state: ['view', 'state', 'unreplied', 'endpoint', 'team', 'assignee', 'contact', 'search'] },
    parentOf: () => ({ label: 'Back to Clients', pathname: commsRoot }),
    pattern: /^\/comms\/inbox$/,
    root: commsRoot,
    section: 'comms',
    type: 'detail',
    fillsViewport: true,
  },
  {
    // A list root, like Admin: the Clients menu is the page on a phone, and a
    // wider layout pins it beside the Dashboard the route forwards to.

    contextualList: true,
    depth: 0,
    pattern: /^\/comms$/,
    root: commsRoot,
    section: 'comms',
    type: 'root',
  },
]
