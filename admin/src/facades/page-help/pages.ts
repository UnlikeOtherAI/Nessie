import { matchRoutePath } from '../../lib/route-match'
import { financePageHelp } from '../finance-help/page-help'
import { financeHelpPage } from '../finance-help/pages'
import type { PageHelpTopic } from '../../lib/page-help-topics'
import { PAGE_HELP } from './content'
import type { HelpText, PageHelp } from './model'

const NEW = 'new'

/**
 * The pages whose help never changes, by address. The web page of each opens the rail with the same topic.
 * A page that explains itself in two ways, such as a website chat among the channels, names its own.
 */
const PAGES: readonly [path: string, topic: PageHelpTopic][] = [
  ['/calendar', 'calendar'],
  ['/calendar/events/:eventId', 'calendar'],
  ['/calendar/crews/:resourceId', 'calendar'],
  ['/calendar/places/:resourceId', 'calendar'],
  ['/calendar/bookables/:resourceId', 'calendar'],
  ['/comms/dashboard', 'clients'],
  ['/comms/newsletter', 'newsletters'],
  ['/comms/newsletter/campaigns/:campaignId/content', 'newsletterBuilder'],
  // One form's own page, which the web draws without a rail.
  ['/comms/newsletter/forms/:formId', 'signupForms'],
  ['/comms/outreach', 'outreach'],
  ['/channels/inbox/all', 'mail'],
  ['/channels/inbox/mail/compose', 'mail'],
  ['/channels/inbox/mail/:source/:accountId', 'mail'],
  ['/channels/inbox/mail/:source/:accountId/compose', 'mail'],
  ['/channels/inbox/mail/:source/:accountId/threads/:threadId', 'mail'],
  ['/knowledge-base/tables', 'tables'],
  ['/projects/:projectId/docs/tables', 'tables'],
  ['/dev/deeptest', 'deepTest'],
  ['/dev/deeptest/example', 'securityProject'],
  ['/dev/deeptest/example/findings/:findingId', 'securityFinding'],
  ['/projects/security/:projectId', 'securityProject'],
  ['/projects/security/:projectId/findings/:findingId', 'securityFinding'],
  ['/projects/:projectId/architecture', 'architectureReview'],
  ['/projects/:projectId/architecture/findings/:findingId', 'architectureReview'],
  ['/admin/agents/:agentId', 'agent'],
  ['/admin/computers', 'computers'],
  ['/admin/personal/computers', 'computers'],
  ['/settings/computers', 'computers'],
  ['/admin/models', 'models'],
  ['/admin/phone-numbers', 'numbers'],
  ['/admin/phone-numbers/new', 'numbers'],
  ['/admin/phone-numbers/applications/:applicationId', 'numberApplication'],
  ['/admin/phone-numbers/:numberId', 'numbers'],
  ['/admin/teams/:teamId/phone-numbers/:numberId', 'teamNumber'],
  ['/admin/email-addresses', 'emailAddresses'],
  ['/admin/email-addresses/new', 'emailAddresses'],
  ['/admin/advanced/models', 'modelPlan'],
  ['/admin/advanced/model-profiles', 'modelProfiles'],
  ['/admin/advanced/skills', 'platformSkills'],
  ['/admin/advanced/skills/:skillId', 'platformSkills'],
  ['/admin/advanced/agent-templates', 'templates'],
  ['/admin/advanced/agent-templates/:key', 'templates'],
]

/** Whoever reads the page. Its help is written for them, never for what the page shows. */
export type HelpReader = {
  /** An owner or admin with a team open, who manages the team's own addresses too. */
  managesTeam: boolean
}

const topicAt = (pathname: string, query: URLSearchParams, { managesTeam }: HelpReader): PageHelpTopic | null => {
  const topic = PAGES.find(([path]) => matchRoutePath(path, pathname))?.[1]
  // "New" is no agent and no template yet, and neither page has help.
  if (topic === undefined || (topic === 'agent' && pathname.endsWith(`/${NEW}`))) return null
  if (topic === 'newsletters' && query.get('tab') === 'forms') return 'signupForms'
  if (topic === 'emailAddresses' && !managesTeam) return 'personalEmail'
  // The voice page beside the models has none.
  if (topic === 'models' && query.get('tab') === 'audio') return null
  return topic
}

/** Every Finance page has help written for it, also the employee's own, which the web draws without a rail. */
const isFinance = (pathname: string): boolean =>
  pathname === '/admin/finance' || /^\/finance(?:\/|$)/.test(pathname)

/** The words of one topic. `t` takes `namespace:path`. */
export const topicHelp = (topic: PageHelpTopic, t: HelpText): PageHelp => {
  const { words, write } = PAGE_HELP[topic]
  return write((key, values) => t(`${words}:${key}`, values))
}

/** The written help of an address, or null where the web page has none. */
export const pageHelpAt = (address: string, reader: HelpReader, t: HelpText): PageHelp | null => {
  const [pathname = '', search = ''] = address.split('#', 1)[0]!.split('?')
  const query = new URLSearchParams(search)
  if (isFinance(pathname)) return financePageHelp(financeHelpPage(pathname, search), t)
  const topic = topicAt(pathname, query, reader)
  return topic === null ? null : topicHelp(topic, t)
}
