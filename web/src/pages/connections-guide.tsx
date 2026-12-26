import { useCopy, type Catalogs } from '../i18n/catalog'
import { linkTags } from '../i18n/link-tags'
import { GuideSections, type GuideSectionSpec } from './guide-section'

// /docs/connections, for admins: what the company has connected for its agents,
// locked and required apps, and the tool registry. Checked against the admin's
// Company connections, Apps and Tool registry screens and their en-GB labels.
// Connecting a service from a person's side stays on /docs/mcp.

const tags = linkTags({
  agentAccess: '/docs/agents#access',
  billing: '/docs/billing',
  browsers: '/docs/browsers',
  connectApp: '/docs/mcp#connect-a-service-in-apps',
  emailAddresses: '/docs/email-addresses',
  google: '/docs/google-workspace',
  repair: '/docs/mcp#repair-a-service-connection',
  teams: '/docs/teams-and-organisation',
})

const sections: GuideSectionSpec<keyof Catalogs['connectionsGuide'] & string>[] = [
  { id: 'what-it-is-for', key: 'purpose' },
  { id: 'where-to-find-it', key: 'where' },
  { id: 'company-connections', key: 'company' },
  { id: 'shared-mailbox', key: 'mailbox' },
  { id: 'browser-home-page', key: 'browser' },
  { id: 'locked-and-blocked-apps', key: 'locked' },
  { id: 'required-apps', key: 'required' },
  { id: 'tool-registry', key: 'registry' },
  { id: 'approve-a-tool', key: 'approve' },
  { id: 'choose-agents-for-a-tool', key: 'agents' },
  { id: 'team-overrides', key: 'overrides' },
  { id: 'what-the-words-mean', key: 'words' },
  { id: 'good-to-know', key: 'good' },
]

export const ConnectionsGuidePage = () => (
  <GuideSections copy={useCopy('connectionsGuide')} sections={sections} tags={tags} />
)
