import { useCopy } from '../i18n/catalog'
import { linkTags } from '../i18n/link-tags'
import { LocalLink } from '../i18n/paths'
import { agentMedia, Narrow, RichItems, RichSteps } from './agent-docs'
import { DocFigure } from './doc-media'
import { FactoryLink } from './factory-link'

// /docs/agent-automations: what wakes an agent without anybody asking — the
// trigger types in the editor (admin triggers catalog), scheduling from a
// conversation (docs/standards/personal-assistant-tools.md → "Exact scheduled
// messages for every agent"), arrival watches (docs/standards/arrival-watches.md),
// and running, pausing and reauthorising.

const tags = linkTags({ conversations: '/docs/agent-conversations' })

export const AgentAutomationsPage = () => {
  const copy = useCopy('agentAutomations')
  const { reply } = useCopy('docsClients')
  return (
    <>
      <p>{copy.intro}</p>

      <h2 id="where">{copy.where.title}</h2>
      <RichItems items={copy.where.items} />

      <h2 id="before">{copy.before.title}</h2>
      <RichItems items={copy.before.items} />

      <h2 id="types">{copy.types.title}</h2>
      <RichItems items={copy.types.items} />

      <h3 id="ticket-trigger-status">{copy.ticketTriggerStatus.title}</h3>
      <p>{copy.ticketTriggerStatus.text}</p>

      <h3 id="inbox-readers">{copy.inboxReaders.title}</h3>
      <RichItems items={copy.inboxReaders.items} />
      <p><LocalLink to="/docs/clients#answer-a-conversation">{reply.title}</LocalLink></p>

      <h2 id="schedule">{copy.schedule.title}</h2>
      <RichSteps items={copy.schedule.steps} />
      <Narrow width={agentMedia.schedule.width}>
        <DocFigure alt={copy.schedule.figureAlt} caption={copy.schedule.figureCaption} {...agentMedia.schedule} />
      </Narrow>
      <p>{copy.schedule.instructions}</p>

      <h2 id="private-or-team-wide">{copy.visibility.title}</h2>
      <RichItems items={copy.visibility.items} />

      <h2 id="serial-board-research">{copy.boardResearch.title}</h2>
      <RichSteps items={copy.boardResearch.steps} />
      <RichItems items={copy.boardResearch.limits} />

      <h2 id="from-a-conversation">{copy.chat.title}</h2>
      <RichItems items={copy.chat.items} />

      <h2 id="arrival-watches">{copy.watches.title}</h2>
      <RichSteps items={copy.watches.steps} />
      <RichItems items={copy.watches.items} />

      <h2 id="repository">GitHub / Forgejo</h2>
      <p>{copy.repository}</p>

      <h2 id="sentry">{copy.sentry.title}</h2>
      <RichSteps items={copy.sentry.steps} />
      <p>{copy.sentry.limits}</p>
      <p>{copy.sentry.recovery}</p>

      <h2 id="manage">{copy.manage.title}</h2>
      <RichItems items={copy.manage.items} />

      <h3 id="pause-after-failures">{copy.failurePause.title}</h3>
      <p>{copy.failurePause.text}</p>
      <h3 id="check-trigger-history">{copy.history.title}</h3>
      <RichSteps items={copy.history.steps} />
      <p>{copy.connectedSourceDoorways}</p>

      <h3 id="one-time-starts">{copy.oneTimeStarts.title}</h3>
      <p>{copy.oneTimeStarts.text}</p>

      <h2 id="subscribe-to-agent-emails">{copy.subscriptions.title}</h2>
      <RichSteps items={copy.subscriptions.steps} />

      <h2 id="words">{copy.words.title}</h2>
      <RichItems items={copy.words.items} />

      <h2 id="good-to-know">{copy.good.title}</h2>
      <RichItems items={copy.good.items} tags={tags} />
      <FactoryLink />
    </>
  )
}
