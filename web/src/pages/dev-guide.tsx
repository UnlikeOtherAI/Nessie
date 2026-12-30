import type { ReactNode } from 'react'

import { useCopy } from '../i18n/catalog'
import { linkTags } from '../i18n/link-tags'
import { Rich } from '../i18n/rich'
import { DocFigure } from './doc-media'
import { FactoryLink } from './factory-link'
import { GuideSection } from './guide-section'

const tags = {
  ...linkTags({
    computers: '/docs/executors',
    deepTest: '/docs/deeptest',
    development: '/docs/development',
    setup: '/docs/executor-setup',
  }),
  // A section further down this page: an anchor, not a page address.
  connect: (children: ReactNode) => <a href="#connect-t3-code">{children}</a>,
}

const Para = ({ text }: { text: string }) => <p><Rich tags={tags} text={text} /></p>

const Items = ({ items, ordered = false }: { items: readonly string[]; ordered?: boolean }) => {
  const rows = items.map((item) => <li key={item}><Rich tags={tags} text={item} /></li>)
  return ordered ? <ol>{rows}</ol> : <ul>{rows}</ul>
}

const MEDIA = '/media/dev'

/** Dev: the tickets being developed, their coding sessions and the machines they run on. */
export const DevGuidePage = () => {
  const copy = useCopy('devGuide')
  const { apps, availability, connect, machines, modelPreferences, pause, placement, t3, ticket, words, work } = copy
  return (
    <>
      <h2 id="what-it-is-for">{copy.purpose.title}</h2>
      <p>{copy.purpose.text}</p>

      <h2 id="where-to-find-it">{copy.where.title}</h2>
      <Items items={copy.where.items} />

      <h2 id="before-you-start">{copy.before.title}</h2>
      <Items items={copy.before.items} />

      <h2 id="what-t3-code-is">{t3.title}</h2>
      <p>{t3.intro}</p>
      <Items items={t3.items} />
      <h2 id="sessions">{copy.sessions.title}</h2>
      <Para text={t3.native} />
      <Para text={t3.personal} />
      <Para text={copy.sessions.read} />
      <Para text={copy.sessions.follow} />
      <p>{copy.sessions.pin}</p>
      <p>{copy.sessions.account}</p>
      <p>{copy.sessions.latest}</p>

      <h2 id="work">{work.title}</h2>
      <Para text={work.intro} />
      <DocFigure alt={work.figure.alt} caption={work.figure.caption} height={958}
        src={`${MEDIA}/work.webp`} width={1920} />
      <Items items={work.steps} ordered />
      <Para text={work.allSessions} />

      <h2 id="ticket">{ticket.title}</h2>
      <DocFigure alt={ticket.figure.alt} caption={ticket.figure.caption} height={1090}
        src={`${MEDIA}/ticket-needs-you.webp`} width={1280} />
      <Items items={ticket.steps} ordered />
      <DocFigure alt={ticket.log.alt} caption={ticket.log.caption} height={700} src={`${MEDIA}/session-log.webp`}
        width={1280} narrow={{ height: 900, src: `${MEDIA}/session-log-phone.webp`, width: 390 }} />
      <h2 id="organize-t3-sessions">{copy.organize.title}</h2>
      <p>{copy.organize.text}</p>
      <p>{copy.organize.availability}</p>
      <p>{copy.organize.project}</p>
      <p>{copy.organize.fold}</p>

      <h2 id="where-it-runs">{placement.title}</h2>
      <Para text={placement.intro} />
      <Items items={placement.steps} ordered />
      <p>{placement.rules}</p>

      <h2 id="machines">{machines.title}</h2>
      <Para text={machines.intro} />
      <Items items={machines.groups} />
      <DocFigure alt={machines.figure.alt} caption={machines.figure.caption} height={1314}
        src={`${MEDIA}/machines.webp`} width={1280} />
      <Para text={machines.columns} />
      <Para text={machines.t3} />

      <GuideSection copy={copy.dashboard} id="watch-load-and-quotas" tags={tags} />

      <h2 id="builderella">{copy.builds.title}</h2>
      <p>{copy.builds.intro}</p>
      <p>{copy.builds.dashboard}</p>
      <p>{copy.builds.adaptive}</p>
      <p>{copy.builds.caching}</p>
      <p>{copy.builds.reservations}</p>
      <p>{copy.builds.text}</p>
      <p>{copy.builds.revision}</p>
      <GuideSection copy={copy.buildStates} id="build-states" level={3} tags={tags} />
      <GuideSection copy={copy.stopBuild} id="stop-a-build" level={3} tags={tags} />

      <GuideSection copy={copy.failingCi} id="failing-ci" tags={tags} />

      <h2 id="availability">{availability.title}</h2>
      <Para text={availability.intro} />
      <Items items={availability.steps} ordered />
      <DocFigure alt={availability.figure.alt} caption={availability.figure.caption} height={1100}
        src={`${MEDIA}/machine-availability.webp`} width={1280} />
      <Para text={availability.rules} />

      <h2 id="pause-all-work">{pause.title}</h2>
      <p>{pause.intro}</p>
      <Items items={pause.steps} ordered />
      <DocFigure alt={pause.figure.alt} caption={pause.figure.caption} height={390}
        src={`${MEDIA}/machine-paused.webp`} width={1280} />
      <Para text={pause.rules} />
      <Para text={pause.agents} />

      <h2 id="connect-t3-code">{connect.title}</h2>
      <p>{connect.intro}</p>
      <Items items={connect.steps} ordered />
      <p>{connect.agentPicks}</p>
      <Para text={connect.states} />
      <p>{connect.who}</p>

      <GuideSection copy={copy.t3Permissions} id="t3-permissions" tags={tags} />

      <h2 id="model-preferences">{modelPreferences.title}</h2>
      <Para text={modelPreferences.intro} />
      <Items items={modelPreferences.steps} ordered />
      <Para text={modelPreferences.rules} />

      <h2 id="deeptest">{copy.deepTest.title}</h2>
      <Para text={copy.deepTest.preview} />
      <Para text={copy.deepTest.access} />

      <h2 id="in-the-apps">{apps.title}</h2>
      <Para text={apps.intro} />
      <Items items={apps.items} />
      <Para text={apps.pages} />

      <h2 id="words">{words.title}</h2>
      <table>
        <thead>
          <tr><th>{words.headers.word}</th><th>{words.headers.meaning}</th></tr>
        </thead>
        <tbody>
          {words.rows.map((row) => (
            <tr key={row.word}>
              <td><strong>{row.word}</strong></td>
              <td><Rich tags={tags} text={row.meaning} /></td>
            </tr>
          ))}
        </tbody>
      </table>

      <h2 id="good-to-know">{copy.good.title}</h2>
      <Items items={copy.good.items} />
      <Para text={copy.good.more} />
      <FactoryLink />
    </>
  )
}
