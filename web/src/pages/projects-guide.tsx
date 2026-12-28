import { useCopy } from '../i18n/catalog'
import { linkTags } from '../i18n/link-tags'
import { FactoryLink } from './factory-link'
import { GuideFigure, GuideSection } from './guide-section'

// /docs/projects: creating a project, its interview, its overview, people and visibility,
// its Docs, conversations and dashboards, shortcuts, archiving and deleting.
// Boards and tickets have their own guide (/docs/boards). The pictures are the
// real admin rendered over demo data (admin/e2e/projects-docs).

const media = '/media/projects'
const tags = linkTags({
  boards: '/docs/boards',
  computers: '/docs/executors',
  cto: '/docs/cto-engineering',
  dashboards: '/docs/dashboards',
  deepTest: '/docs/deeptest',
  development: '/docs/development',
  documents: '/docs/documents',
  guests: '/docs/people#invite-a-guest',
  phone: '/docs/boards#boards-and-projects-on-a-phone',
  share: '/docs/boards#share-a-board-with-another-team',
})

export const ProjectsGuidePage = () => {
  const copy = useCopy('projectsGuide')
  const { figures } = copy
  return (
    <>
      <GuideSection copy={copy.purpose} id="what-projects-are-for" tags={tags} />
      <GuideSection copy={copy.where} id="where-to-find-them" tags={tags} />
      <GuideSection copy={copy.before} id="before-you-start" tags={tags} />
      <GuideSection copy={copy.create} id="create-a-project" tags={tags}>
        <GuideFigure copy={figures.create} picture={{ height: 746, src: `${media}/create-project.webp`, width: 1000 }} />
      </GuideSection>
      <GuideSection copy={copy.kickoff} id="plan-a-new-project" tags={tags}>
        <GuideFigure copy={figures.kickoff} picture={{ height: 746, src: `${media}/plan-project.webp`, width: 1600 }} />
      </GuideSection>
      <GuideSection copy={copy.overview} id="the-overview" tags={tags}>
        <GuideFigure copy={figures.overview} picture={{ height: 1000, src: `${media}/overview.webp`, width: 1600 }} />
      </GuideSection>
      <GuideSection copy={copy.stalled} id="tickets-that-stopped-moving" tags={tags} />
      <GuideSection copy={copy.activity} id="find-recent-work-and-documents" tags={tags} />
      <GuideSection copy={copy.people} id="people-and-visibility" tags={tags} />
      <GuideSection copy={copy.addPeople} id="add-or-remove-people" level={3} tags={tags}>
        <GuideFigure copy={figures.people} picture={{ height: 700, src: `${media}/people.webp`, width: 1600 }} />
      </GuideSection>
      <GuideSection copy={copy.inviteGuest} id="invite-a-guest-to-a-project" level={3} tags={tags} />
      <GuideSection copy={copy.visibility} id="public-or-protected" level={3} tags={tags} />
      <GuideSection copy={copy.sharedTeams} id="projects-shared-with-another-team" level={3} tags={tags} />
      <GuideSection copy={copy.star} id="star-a-project" level={3} tags={tags} />
      <GuideSection copy={copy.agents} id="agents-in-a-project" tags={tags} />
      <GuideSection copy={copy.computers} id="share-a-computer-with-a-project" level={3} tags={tags} />
      <GuideSection copy={copy.docs} id="docs-conversations-and-dashboards" tags={tags} />
      <GuideSection copy={copy.general} id="name-description-and-picture" tags={tags} />
      <GuideSection copy={copy.liveVerification} id="live-verification" tags={tags} />
      <GuideSection copy={copy.liveEvals} id="add-a-live-check" level={3} tags={tags} />
      <GuideSection copy={copy.liveResults} id="run-a-live-check" level={3} tags={tags} />
      <GuideSection copy={copy.qualityReadiness} id="software-trackability-gaps" tags={tags} />
      <GuideSection copy={copy.shortcut} id="add-a-shortcut" tags={tags} />
      <GuideSection copy={copy.archive} id="archive-a-project" tags={tags}>
        <GuideFigure copy={figures.archive} picture={{ height: 552, src: `${media}/archive-project.webp`, width: 1000 }} />
      </GuideSection>
      <GuideSection copy={copy.delete} id="delete-a-project" tags={tags} />
      <GuideSection copy={copy.words} id="what-the-words-mean" tags={tags} />
      <GuideSection copy={copy.good} id="good-to-know" tags={tags} />
      <FactoryLink />
    </>
  )
}
