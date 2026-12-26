import { useCopy } from '../i18n/catalog'
import { linkTags } from '../i18n/link-tags'
import { Rich } from '../i18n/rich'
import { agentMedia, Narrow, RichItems, RichSteps } from './agent-docs'
import { DocFigure } from './doc-media'

// /docs/agent-conversations: working with an agent day to day — where its
// conversations are, agents in channels and reply threads, watching a run,
// steering it at its next step (docs/standards/working-run-messages.md),
// stopping it, a person's own conversation with a shared agent
// (docs/standards/disclosure-boundaries/private-conversation-lineage.md),
// the conversations routines and ticket work post into, and moving them
// (docs/plans/2026-12-17-agent-conversation-organisation.md), approval cards
// (docs/approval-gating-spec.md), cards and secure entry, the Files tab,
// failed runs, and reporting a problem to Nessie Support
// (docs/standards/nessie-support.md).

const tags = linkTags({
  agentPhone: '/docs/agents#phone',
  agents: '/docs/agents',
  channels: '/docs/channels',
  connect: '/docs/connect#approval-permissions',
  automations: '/docs/agent-automations',
  localModels: '/docs/local-models',
  settings: '/docs/your-settings#live-progress',
})

export const AgentConversationsPage = () => {
  const copy = useCopy('agentConversations')
  return (
    <>
      <p>{copy.intro}</p>

      <h2 id="where">{copy.where.title}</h2>
      <RichItems items={copy.where.items} />

      <h2 id="start">{copy.start.title}</h2>
      <p>{copy.start.emptyMenu}</p>
      <RichSteps items={copy.start.steps} />

      <h2 id="channels">{copy.channels.title}</h2>
      <p>{copy.channels.access}</p>
      <RichItems items={copy.channels.items} />

      <h3 id="how-agents-respond">{copy.respond.title}</h3>
      {copy.respond.text.map((text) => <p key={text}><Rich tags={tags} text={text} /></p>)}

      <h3 id="mark-all-as-read">{copy.unread.title}</h3>
      <p>{copy.unread.text}</p>

      <h3 id="mention-a-teammate">{copy.mentionTeammate.title}</h3>
      <p>{copy.mentionTeammate.openChat}</p>
      <p>{copy.mentionTeammate.intro}</p>
      <RichItems items={copy.mentionTeammate.choices} />
      <p>{copy.mentionTeammate.cancel}</p>

      <h3 id="channel-webhooks">{copy.webhooks.title}</h3>
      <p>{copy.webhooks.intro}</p>
      <RichSteps items={copy.webhooks.steps} />
      <RichItems items={copy.webhooks.notes} />

      <h2 id="participants-and-notifications">{copy.participants.title}</h2>
      <RichItems items={copy.participants.items} />

      <h2 id="direct-conversations">{copy.direct.title}</h2>
      <p><Rich text={copy.direct.intro} /></p>
      <RichItems items={copy.direct.items} />
      <RichItems items={copy.direct.notes} />

      <h3 id="specialist-handoffs">{copy.handoffs.title}</h3>
      <p><Rich text={copy.handoffs.text} /></p>

      <h2 id="ongoing-updates">{copy.ongoing.title}</h2>
      <p><Rich text={copy.ongoing.intro} /></p>
      <RichItems items={copy.ongoing.items} />

      <h3 id="move-updates">{copy.moveUpdates.title}</h3>
      <RichSteps items={copy.moveUpdates.steps} />
      <RichItems items={copy.moveUpdates.notes} />

      <h3 id="ticket-work">{copy.ticketWork.title}</h3>
      <p><Rich text={copy.ticketWork.intro} /></p>
      <RichItems items={copy.ticketWork.items} />

      <h3 id="what-stays-the-same">{copy.unchanged.title}</h3>
      <RichItems items={copy.unchanged.items} />

      <h2 id="watch">{copy.watch.title}</h2>
      <p><Rich text={copy.watch.text} /></p>
      <DocFigure alt={copy.watch.figureAlt} caption={copy.watch.figureCaption} {...agentMedia.working} />

      <h3 id="goals-and-to-dos">{copy.progress.title}</h3>
      <RichItems items={copy.progress.items} />
      <RichSteps items={copy.progress.steps} />
      <p><Rich text={copy.progress.ticket} /></p>
      <RichItems items={copy.progress.states} />

      <h3 id="live-progress">{copy.liveProgress.title}</h3>
      <p>{copy.liveProgress.intro}</p>
      <RichSteps items={copy.liveProgress.steps} />
      <RichItems items={copy.liveProgress.notes} tags={tags} />

      <h2 id="steer">{copy.steer.title}</h2>
      <RichSteps items={copy.steer.steps} />
      <RichItems items={copy.steer.notes} />

      <h2 id="stop">{copy.stop.title}</h2>
      <RichSteps items={copy.stop.steps} />
      <p>{copy.stop.busy}</p>
      <p><Rich text={copy.stop.stalled} /></p>
      <p><Rich text={copy.stop.document} /></p>

      <h2 id="approvals">{copy.approvals.title}</h2>
      <p>{copy.approvals.intro}</p>
      <RichSteps items={copy.approvals.steps} />
      <Narrow width={agentMedia.card.width}>
        <DocFigure alt={copy.approvals.figureAlt} caption={copy.approvals.figureCaption} {...agentMedia.card} />
      </Narrow>
      <RichItems items={copy.approvals.notes} tags={tags} />

      <h3 id="cards">{copy.cards.title}</h3>
      <RichItems items={copy.cards.items} />

      <h3 id="chat-results">{copy.results.title}</h3>
      <RichItems items={copy.results.items} />

      <h3 id="agent-appearance">{copy.appearance.title}</h3>
      <p>{copy.appearance.text}</p>

      <h2 id="send-files">{copy.sendFiles.title}</h2>
      <RichSteps items={copy.sendFiles.steps} />

      <h2 id="files">{copy.files.title}</h2>
      <p><Rich text={copy.files.intro} /></p>
      <RichSteps items={copy.files.steps} />
      <RichItems items={copy.files.notes} />

      <h2 id="voice-calls">{copy.voiceCalls.title}</h2>
      <p>{copy.voiceCalls.intro}</p>
      <RichSteps items={copy.voiceCalls.steps} />
      <p><Rich tags={tags} text={copy.voiceCalls.voice} /></p>
      <RichItems items={copy.voiceCalls.notes} />

      <h2 id="failures">{copy.failures.title}</h2>
      <RichItems items={copy.failures.items} />

      <h3 id="report-to-nessie-support">{copy.nessieSupport.title}</h3>
      <p><Rich text={copy.nessieSupport.intro} /></p>
      <RichSteps items={copy.nessieSupport.steps} />
      <RichItems items={copy.nessieSupport.notes} />

      <h2 id="words">{copy.words.title}</h2>
      <RichItems items={copy.words.items} />

      <h2 id="good-to-know">{copy.good.title}</h2>
      <RichItems items={copy.good.items} tags={tags} />
    </>
  )
}
