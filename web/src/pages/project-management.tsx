import { contactUrl } from '../home/content'
import { Button } from '../home/ui'
import { useCopy } from '../i18n/catalog'
import { linkTags } from '../i18n/link-tags'
import { Rich } from '../i18n/rich'
import { TicketHolders } from './area-visuals/ticket-holders'
import { GuideFigure } from './guide-section'

// Projects as a Solutions article: people and agents on one board, handing a
// ticket to an agent, workflow rules set up by the Project Manager, structure,
// connected GitHub/Jira/Linear/Trello work and control — then the guides.
// It lives at /project-management because nessie.works/projects belongs to
// the app. The pictures are the real admin over demo data (admin/e2e/projects-docs).

const media = '/media/projects'
const tags = linkTags({ boards: '/docs/boards', projects: '/docs/projects', sources: '/docs/board-sources' })

export const ProjectManagementPage = () => {
  const copy = useCopy('projectManagement')
  const { figures } = copy
  return (
    <>
      <p>{copy.intro}</p>
      <GuideFigure copy={figures.board} picture={{ height: 964, src: `${media}/board.webp`, width: 1800 }} />

      <h2 id="one-board">{copy.board.title}</h2>
      <p>{copy.board.text}</p>
      <TicketHolders />

      <h2 id="hand-off">{copy.handOff.title}</h2>
      <p>{copy.handOff.text}</p>
      <ol>{copy.handOff.steps.map((step) => <li key={step}><Rich text={step} /></li>)}</ol>
      <GuideFigure copy={figures.ticket} picture={{ height: 1126, src: `${media}/ticket.webp`, width: 1600 }} />

      <h2 id="rules">{copy.rules.title}</h2>
      <p>{copy.rules.text}</p>

      <h2 id="structure">{copy.structure.title}</h2>
      <ul>{copy.structure.items.map((item) => <li key={item}><Rich text={item} /></li>)}</ul>
      <GuideFigure copy={figures.list} picture={{ height: 1000, src: `${media}/list-view.webp`, width: 1600 }} />

      <h2 id="connected-tools">{copy.sources.title}</h2>
      <p>{copy.sources.text}</p>

      <h2 id="control">{copy.control.title}</h2>
      <p>{copy.control.text}</p>

      <h2 id="guides">{copy.guides.title}</h2>
      <p><Rich tags={tags} text={copy.guides.text} /></p>
      <p><Button href={contactUrl}>{copy.guides.cta}</Button></p>
    </>
  )
}
