import { useCopy } from '../i18n/catalog'
import { linkTags } from '../i18n/link-tags'
import { FactoryLink } from './factory-link'
import { GuideFigure, GuideSection } from './guide-section'

// /docs/boards: a project's boards, columns, views and tickets (with their checklists and evals), ticket types
// and epics, labels, custom fields, and agents working tickets through a
// workflow the Project Manager sets up. Connected GitHub, Jira, Linear and
// Trello work has its own guide (/docs/board-sources).

const media = '/media/projects'
const tags = linkTags({
  agents: '/docs/boards#agents-on-the-board',
  clients: '/docs/clients#create-a-ticket',
  development: '/docs/development',
  live: '/docs/projects#live-verification',
  phone: '/docs/boards#boards-and-projects-on-a-phone',
  projects: '/docs/projects',
  share: '/docs/boards#share-a-board-with-another-team',
  sources: '/docs/board-sources',
})

export const BoardsGuidePage = () => {
  const copy = useCopy('boardsGuide')
  const { figures } = copy
  return (
    <>
      <GuideSection copy={copy.purpose} id="what-boards-are-for" tags={tags}>
        <GuideFigure copy={figures.board} picture={{ height: 964, src: `${media}/board.webp`, width: 1800 }} />
      </GuideSection>
      <GuideSection copy={copy.where} id="where-to-find-them" tags={tags}>
        <GuideFigure copy={figures.phone} phone picture={{ height: 1688, src: `${media}/board-phone.webp`, width: 780 }} />
      </GuideSection>
      <GuideSection copy={copy.before} id="before-you-start" tags={tags} />
      <GuideSection copy={copy.boards} id="boards" tags={tags} />
      <GuideSection copy={copy.createBoard} id="create-a-board" level={3} tags={tags}>
        <GuideFigure copy={figures.newBoard} picture={{ height: 826, src: `${media}/new-board.webp`, width: 1000 }} />
      </GuideSection>
      <GuideSection copy={copy.boardSettings} id="board-settings" level={3} tags={tags} />
      <GuideSection copy={copy.shareBoard} id="share-a-board-with-another-team" level={3} tags={tags} />
      <GuideSection copy={copy.sharedBoard} id="open-a-shared-board" level={3} tags={tags} />
      <GuideSection copy={copy.columns} id="columns" level={3} tags={tags} />
      <GuideSection copy={copy.removeBoard} id="archive-move-or-delete-a-board" level={3} tags={tags} />
      <GuideSection copy={copy.views} id="views-and-filters" tags={tags}>
        <GuideFigure copy={figures.list} picture={{ height: 1000, src: `${media}/list-view.webp`, width: 1600 }} />
      </GuideSection>
      <GuideSection copy={copy.tickets} id="tickets" tags={tags} />
      <GuideSection copy={copy.createTicket} id="create-a-ticket" level={3} tags={tags} />
      <GuideSection copy={copy.clientTicket} id="ticket-from-a-clients-conversation" level={3} tags={tags} />
      <GuideSection copy={copy.ticketNumbers} id="ticket-numbers" level={3} tags={tags} />
      <GuideSection copy={copy.assign} id="assign-a-ticket" level={3} tags={tags} />
      <GuideSection copy={copy.moveTicket} id="move-a-ticket" level={3} tags={tags} />
      <GuideSection copy={copy.ticketDetails} id="comments-files-documents-and-labels" level={3} tags={tags}>
        <GuideFigure copy={figures.ticket} picture={{ height: 1126, src: `${media}/ticket.webp`, width: 1600 }} />
      </GuideSection>
      <GuideSection copy={copy.checklist} id="checklists" level={3} tags={tags}>
        <GuideFigure copy={figures.checklist} picture={{ height: 1126, src: `${media}/checklist.webp`, width: 1600 }} />
      </GuideSection>
      <GuideSection copy={copy.evals} id="evals" level={3} tags={tags} />
      <GuideSection copy={copy.finish} id="finish-archive-or-cancel" level={3} tags={tags} />
      <GuideSection copy={copy.types} id="ticket-types-and-epics" tags={tags} />
      <GuideSection copy={copy.epics} id="epics" level={3} tags={tags} />
      <GuideSection copy={copy.dependencies} id="dependencies" level={3} tags={tags} />
      <GuideSection copy={copy.labels} id="labels" tags={tags} />
      <GuideSection copy={copy.fields} id="custom-fields" tags={tags}>
        <GuideFigure copy={figures.fields} picture={{ height: 526, src: `${media}/custom-fields.webp`, width: 1600 }} />
      </GuideSection>
      <GuideSection copy={copy.agents} id="agents-on-the-board" tags={tags} />
      <GuideSection copy={copy.projectManager} id="set-up-a-workflow-with-the-project-manager" level={3} tags={tags}>
        <GuideFigure copy={figures.projectManager} picture={{ height: 776, src: `${media}/board-general.webp`, width: 1600 }} />
      </GuideSection>
      <GuideSection copy={copy.startedWork} id="when-an-agent-starts-work" level={3} tags={tags} />
      <GuideSection copy={copy.phone} id="boards-and-projects-on-a-phone" tags={tags} />
      <GuideSection copy={copy.words} id="what-the-words-mean" tags={tags} />
      <GuideSection copy={copy.good} id="good-to-know" tags={tags} />
      <FactoryLink />
    </>
  )
}
