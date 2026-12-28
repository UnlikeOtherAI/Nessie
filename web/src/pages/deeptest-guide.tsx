import { useCopy } from '../i18n/catalog'
import { GuideSections } from './guide-section'

// /docs/deeptest: having DeepTest review a repository — a project's
// architecture, and its security in a security project with an identity check
// and an agreement — then following the review, reading its findings, deciding
// which become tickets, and getting a report. The pictures are the real admin
// rendered over demo data (admin/e2e/deep-test).

const media = '/media/deeptest'
const size = { height: 1000, width: 1600 }

export const DeepTestGuidePage = () => {
  const copy = useCopy('deepTestGuide')
  return (
    <GuideSections
      copy={copy}
      sections={[
        { id: 'what-deeptest-is-for', key: 'purpose' },
        { id: 'where-to-find-it', key: 'where' },
        {
          id: 'review-the-architecture-of-a-project', key: 'architecture',
          figure: { ...size, src: `${media}/findings.webp` },
        },
        { id: 'before-you-start', key: 'before' },
        { id: 'create-a-security-project', key: 'create' },
        { id: 'follow-a-review', key: 'review' },
        { id: 'choose-what-a-review-looks-at', key: 'tracks' },
        { id: 'where-the-ai-runs', key: 'inference' },
        { id: 'read-the-findings', key: 'findings' },
        {
          id: 'turn-a-finding-into-a-ticket', key: 'tickets',
          figure: { ...size, src: `${media}/create-tickets.webp` },
        },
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
