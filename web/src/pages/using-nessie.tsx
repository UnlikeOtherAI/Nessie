import { useCopy } from '../i18n/catalog'
import { LocalLink } from '../i18n/paths'
import { GuideSections, type GuideSection } from './guide'

const sections: GuideSection[] = [
  { id: 'find-your-way', key: 'navigation' },
  { id: 'search-your-team', key: 'search' },
  { id: 'catch-up-on-alerts', key: 'alerts' },
  { id: 'switch-teams', key: 'teams' },
  { id: 'phone-apps', key: 'phoneApps' },
  { id: 'find-help', key: 'help' },
]

export const UsingNessiePage = () => {
  const copy = useCopy('usingNessie')
  return (
    <GuideSections
      copy={copy}
      sections={sections}
      tags={{
        conversations: (text) => <LocalLink to="/docs/agent-conversations">{text}</LocalLink>,
        docs: (text) => <LocalLink to="/docs">{text}</LocalLink>,
        inbox: (text) => <LocalLink to="/docs/inbox">{text}</LocalLink>,
        documents: (text) => <LocalLink to="/docs/documents">{text}</LocalLink>,
        projects: (text) => <LocalLink to="/docs/projects">{text}</LocalLink>,
        settings: (text) => <LocalLink to="/docs/your-settings">{text}</LocalLink>,
        switching: (text) => <LocalLink to="/docs/installation#switching-teams">{text}</LocalLink>,
      }}
    />
  )
}
