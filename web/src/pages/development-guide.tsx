import type { ReactNode } from 'react'

import { useCopy } from '../i18n/catalog'
import { linkTags } from '../i18n/link-tags'
import { Rich } from '../i18n/rich'
import { DocFigure } from './doc-media'
import { FactoryLink } from './factory-link'
import { GuideSection } from './guide-section'

const tags = linkTags({
  boardSources: '/docs/board-sources',
  computers: '/docs/executors',
  cto: '/docs/cto-engineering',
  dev: '/docs/dev',
  setup: '/docs/executor-setup',
})

const Para = ({ text }: { text: string }) => <p><Rich tags={tags} text={text} /></p>

const Items = ({ items, ordered = false }: { items: readonly string[]; ordered?: boolean }) => {
  const rows = items.map((item) => <li key={item}><Rich tags={tags} text={item} /></li>)
  return ordered ? <ol>{rows}</ol> : <ul>{rows}</ul>
}

const Table = ({ headers, rows }: { headers: readonly string[]; rows: readonly (readonly string[])[] }) => (
  <table>
    <thead>
      <tr>{headers.map((header) => <th key={header}>{header}</th>)}</tr>
    </thead>
    <tbody>
      {rows.map((cells) => (
        <tr key={cells[0]}>
          {cells.map((cell, column): ReactNode => <td key={column}><Rich tags={tags} text={cell} /></td>)}
        </tr>
      ))}
    </tbody>
  </table>
)

export const DevelopmentGuidePage = () => {
  const copy = useCopy('developmentGuide')
  const { answer, figures, pause, repositories, words } = copy
  return (
    <>
      <h2 id="what-it-is-for">{copy.purpose.title}</h2>
      <p>{copy.purpose.text}</p>

      <h2 id="where-to-find-it">{copy.where.title}</h2>
      <Items items={copy.where.items} />

      <h2 id="before-you-start">{copy.before.title}</h2>
      <Items items={copy.before.items} />

      {repositories && (
        <>
          <h2 id="repositories">{repositories.title}</h2>
          <Para text={repositories.checkout} />
          <Para text={repositories.issues} />
        </>
      )}

      <h2 id="cto-agent">{copy.cto.title}</h2>
      <p>{copy.cto.intro}</p>
      <Items items={copy.cto.steps} ordered />
      <Para text={copy.cto.operator} />

      <h2 id="tickets-to-computers">{copy.tickets.title}</h2>
      <p>{copy.tickets.intro}</p>
      <Items items={copy.tickets.steps} ordered />
      <Para text={copy.tickets.rules} />
      <Para text={copy.tickets.computers} />
      <p>{copy.tickets.t3Setup}</p>
      <p>{copy.tickets.choice}</p>
      <Para text={copy.tickets.review} />
      <p>{copy.tickets.missing}</p>

      <GuideSection copy={copy.standingRules} id="standing-rules" level={3} tags={tags} />

      <GuideSection copy={copy.unattended} id="unattended-ticket-work" tags={tags} />

      <h2 id="dev-section">{copy.dev.title}</h2>
      <Para text={copy.dev.intro} />
      <Para text={copy.dev.first} />
      <Para text={copy.dev.grouping} />
      <Para text={copy.dev.sections} />
      <Para text={copy.dev.rollout} />
      <Para text={copy.dev.transcript} />

      <h3 id="start-a-session">{copy.start.title}</h3>
      <p>{copy.start.intro}</p>
      <Items items={copy.start.steps} ordered />
      <Para text={copy.start.assistant} />
      <Para text={copy.start.before} />

      <h3 id="answer-requests">{answer.title}</h3>
      <p>{answer.intro}</p>
      <DocFigure
        alt={figures.session.alt}
        caption={figures.session.caption}
        height={720}
        src="/media/development/session-approval.webp"
        width={1280}
      />
      <Items items={answer.steps} ordered />
      <Table
        headers={[answer.headers.asks, answer.headers.answer]}
        rows={answer.rows.map((row) => [row.asks, row.answer])}
      />
      <DocFigure
        alt={figures.phone.alt}
        caption={figures.phone.caption}
        height={844}
        src="/media/development/session-approval-phone.webp"
        width={390}
      />
      <Para text={answer.alerts} />

      <h3 id="words">{words.title}</h3>
      <Table
        headers={[words.headers.word, words.headers.meaning]}
        rows={words.rows.map((row) => [`<strong>${row.word}</strong>`, row.meaning])}
      />

      <h2 id="existing-sessions">{copy.existing.title}</h2>
      <Para text={copy.existing.text} />
      <Para text={copy.existing.switch} />
      <Para text={copy.existing.send} />

      <h2 id="sharing">{copy.sharing.title}</h2>
      <Para text={copy.sharing.intro} />
      <Items items={copy.sharing.steps} ordered />
      <DocFigure
        alt={figures.people.alt}
        caption={figures.people.caption}
        height={640}
        src="/media/development/computer-people.webp"
        width={1280}
      />
      <Para text={copy.sharing.who} />
      <Para text={copy.sharing.drive} />

      <h2 id="pausing">{pause.title}</h2>
      <Table
        headers={[pause.headers.action, pause.headers.where, pause.headers.effect]}
        rows={pause.rows.map((row) => [row.action, row.where, row.effect])}
      />

      <h2 id="good-to-know">{copy.good.title}</h2>
      <Items items={copy.good.items} />
      <Para text={copy.good.more} />
      <FactoryLink />
    </>
  )
}
