import { Demo, type DemoSpec } from '../demos'
import { contactUrl } from '../home/content'
import { Button } from '../home/ui'
import { useCopy } from '../i18n/catalog'
import { linkTags } from '../i18n/link-tags'
import { Rich } from '../i18n/rich'
import { AreaHero } from './area-visuals/area-hero'

// /communication: the team chat itself, the part of Nessie a team opens every
// day — channels, threads, direct messages and calls, with agents as members
// of it. Every claim is something the chat does today: calls run in the
// team's meeting service (docs/standards/calls.md), the phone apps are not
// out (the Download page says the same), and there is no Slack import. The
// agent's side of it is /agents; where the data lives is /eu. The page opens
// with the Communication card's scene (area-visuals/area-hero.tsx).

export const CommunicationPage = () => {
  const copy = useCopy('communication')
  return (
    <>
      <AreaHero area="communication" />
      <p>{copy.intro}</p>

      <div className="n-prose-demo">
        <Demo index={0} spec={{ kind: 'channel', ...copy.channelDemo } as DemoSpec} />
      </div>

      <h2 id="chat">{copy.chat.title}</h2>
      <ul>
        {copy.chat.items.map((item) => <li key={item}><Rich text={item} /></li>)}
      </ul>

      <h2 id="agents">{copy.agents.title}</h2>
      <p><Rich text={copy.agents.text} /></p>
      <p><Rich tags={linkTags({ agents: '/agents' })} text={copy.agents.link} /></p>

      <h2 id="approvals">{copy.approvals.title}</h2>
      <p><Rich text={copy.approvals.text} /></p>
      <div className="n-prose-demo">
        <Demo index={1} spec={{ kind: 'approval', ...copy.approvals.demo } as DemoSpec} />
      </div>

      <h2 id="assistant">{copy.assistant.title}</h2>
      <p>{copy.assistant.text}</p>

      <h2 id="screens">{copy.screens.title}</h2>
      <p>{copy.screens.text}</p>

      <h2 id="control">{copy.control.title}</h2>
      <ul>
        {copy.control.items.map((item) => <li key={item}><Rich text={item} /></li>)}
      </ul>
      <p><Rich tags={linkTags({ eu: '/eu' })} text={copy.control.link} /></p>

      <h2 id="get-started">{copy.start.title}</h2>
      <p>
        <Rich
          tags={linkTags({ conversations: '/docs/agent-conversations', pricing: '#pricing' })}
          text={copy.start.text}
        />
      </p>
      <p><Button href={contactUrl}>{copy.start.cta}</Button></p>
    </>
  )
}
