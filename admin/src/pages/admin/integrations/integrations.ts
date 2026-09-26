import { INTEGRATION_SLUGS, type IntegrationSlug } from '@nessie/schemas'

/**
 * The Integrations shelf (plan §6.3): the services corporate teams actually
 * connect, each one page at `/admin/apps/integrations/:slug` that knows every
 * way it can be connected — for you, for a project or channel, for the
 * company — and lists that service's accounts with their status. The Apps
 * catalogue's shelf links here; the slugs are fixed with it.
 *
 * A way that does not exist is said, with the reason, rather than left out: a
 * person who expected to connect Google for a whole project learns why not in
 * the same place they looked.
 */

export type IntegrationWay = {
  /** Where it is done, when it is done on another page. */
  href?: string
  hrefLabel?: string
  /** Offered here, on this page. */
  here?: boolean
  sentence: string
}

export type Integration = {
  /** One line on what it is, in the words a person uses. */
  about: string
  /**
   * The community app of the same service in All apps, said once in words so
   * nobody connects both — never offered beside the sign-in.
   */
  communityNote: string | null
  name: string
  purpose: 'AI' | 'Browsers' | 'Chat' | 'Mail and calendar' | 'Research' | 'Tickets and code'
  slug: IntegrationSlug
  ways: { company: IntegrationWay; project: IntegrationWay; you: IntegrationWay }
}

const NOT_FOR_A_PROJECT = (why: string): IntegrationWay => ({ sentence: `Not for a project or channel: ${why}` })

const ticketsTool = (slug: 'jira' | 'linear' | 'github' | 'trello', name: string): Integration => ({
  about: `Bring ${name} boards into a project, kept in sync with ${name}.`,
  communityNote: `A community ${name} app is also listed in All apps; boards sync through the account connected here.`,
  name,
  purpose: 'Tickets and code',
  slug,
  ways: {
    company: { sentence: 'Not for the whole company: a board syncs as the person who connected the account.' },
    project: {
      href: '/projects',
      hrefLabel: 'Open a project',
      sentence: 'For a project: a member brings a board in from the project’s settings, through an account connected here.',
    },
    you: { here: true, sentence: `Connect your own ${name} account below.` },
  },
})

export const INTEGRATIONS: Record<IntegrationSlug, Integration> = {
  'cloud-browser': {
    about: 'A real browser in the cloud that agents can use to look things up and act on websites.',
    communityNote: null,
    name: 'Cloud browser',
    purpose: 'Browsers',
    slug: 'cloud-browser',
    ways: {
      company: {
        href: '/admin/connections',
        hrefLabel: 'Open Company connections',
        sentence: 'For the company or a team: an owner connects its account on Company connections.',
      },
      project: NOT_FOR_A_PROJECT('a run uses your own, your team’s or the company’s account.'),
      you: { here: true, sentence: 'Connect your own account below. It powers only the runs you start.' },
    },
  },
  'deep-water': {
    about: 'Deep research that agrees a brief with you first and comes back to the conversation it came from.',
    communityNote: null,
    name: 'DeepWater research',
    purpose: 'Research',
    slug: 'deep-water',
    ways: {
      company: { here: true, sentence: 'For a team: a team owner turns it on below, and then gives it to each agent.' },
      project: NOT_FOR_A_PROJECT('research is turned on for a whole team.'),
      you: { sentence: 'Not for one person: ask for research in a conversation once your team has it on.' },
    },
  },
  github: ticketsTool('github', 'GitHub'),
  'google-workspace': {
    about: 'Your Google mail, calendar and Meet, for the agents you talk to — each capability granted on its own.',
    communityNote:
      'A community Gmail app is also listed in All apps. It is not needed for a Google account connected here.',
    name: 'Google Workspace',
    purpose: 'Mail and calendar',
    slug: 'google-workspace',
    ways: {
      company: {
        href: '/admin/connections',
        hrefLabel: 'Open Company connections',
        sentence: 'For the company: a shared inbox connects as a shared mailbox on Company connections.',
      },
      project: NOT_FOR_A_PROJECT('a Google account is always one person’s, used only when that person asks.'),
      you: { here: true, sentence: 'Sign in with Google below and choose what agents may do.' },
    },
  },
  jira: ticketsTool('jira', 'Jira'),
  linear: ticketsTool('linear', 'Linear'),
  'local-ai': {
    about: 'AI models on your own computer, for the agents you own — never sent to the cloud.',
    communityNote: null,
    name: 'Local AI',
    purpose: 'AI',
    slug: 'local-ai',
    ways: {
      company: {
        href: '/admin/models',
        hrefLabel: 'Open AI models',
        sentence: 'For the company: whether people may run AI on their own computers is set on AI models.',
      },
      project: NOT_FOR_A_PROJECT('a model on a computer serves the agents its owner owns.'),
      you: { here: true, sentence: 'Find the models on this computer below.' },
    },
  },
  'microsoft-365': {
    about: 'Your Microsoft mail, imported so your automations and your Chief of Staff can work with it.',
    communityNote: 'A community Outlook app may be listed in All apps. It is not needed for an account connected here.',
    name: 'Microsoft 365',
    purpose: 'Mail and calendar',
    slug: 'microsoft-365',
    ways: {
      company: {
        href: '/admin/connections',
        hrefLabel: 'Open Company connections',
        sentence: 'For the company: a shared inbox connects as a shared mailbox on Company connections.',
      },
      project: NOT_FOR_A_PROJECT('a Microsoft account is always one person’s.'),
      you: { here: true, sentence: 'Sign in with Microsoft below.' },
    },
  },
  slack: {
    about: 'Your Slack messages, imported so your automations and your Chief of Staff can work across them.',
    communityNote: 'A community Slack app is also listed in All apps. It is not needed for an account connected here.',
    name: 'Slack',
    purpose: 'Chat',
    slug: 'slack',
    ways: {
      company: { sentence: 'Not for the whole company yet: each person connects their own Slack.' },
      project: NOT_FOR_A_PROJECT('a Slack account is always one person’s.'),
      you: { here: true, sentence: 'Connect your own Slack account below.' },
    },
  },
  trello: ticketsTool('trello', 'Trello'),
}

export const integrationFor = (slug: string | undefined): Integration | null =>
  slug && (INTEGRATION_SLUGS as readonly string[]).includes(slug)
    ? INTEGRATIONS[slug as IntegrationSlug]
    : null

export const integrationPath = (slug: IntegrationSlug): string => `/admin/apps/integrations/${slug}`
