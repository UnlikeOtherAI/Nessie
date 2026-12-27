import { useCopy } from '../i18n/catalog'
import { GuideSections } from './guide-section'

// /docs/deeptest: running a security review of a repository with DeepTest —
// the identity check and the agreement, creating a security project, choosing
// what a review looks at and following it, reading findings, getting a report,
// and choosing who can open a project.

export const DeepTestGuidePage = () => {
  const copy = useCopy('deepTestGuide')
  return (
    <GuideSections
      copy={copy}
      sections={[
        { id: 'what-deeptest-is-for', key: 'purpose' },
        { id: 'where-to-find-it', key: 'where' },
        { id: 'before-you-start', key: 'before' },
        { id: 'create-a-security-project', key: 'create' },
        { id: 'follow-a-review', key: 'review' },
        { id: 'choose-what-a-review-looks-at', key: 'tracks' },
        { id: 'read-the-findings', key: 'findings' },
        { id: 'turn-a-finding-into-a-ticket', key: 'tickets' },
        { id: 'see-what-was-checked', key: 'coverage' },
        { id: 'get-a-report', key: 'reports' },
        { id: 'choose-who-can-open-a-project', key: 'people' },
        { id: 'what-the-words-mean', key: 'words' },
        { id: 'good-to-know', key: 'good' },
      ]}
      tags={{}}
    />
  )
}
