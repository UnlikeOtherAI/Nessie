// How a customer's question is answered, drawn as the Support page argues it:
// every channel lands in one inbox, the agent searches only the folders the
// team chose, and either answers from them or hands the conversation to a
// person. The channels are the ones the page's inbox section names.
import { useCopy } from '../../i18n/catalog'
import { Arrow, ChannelList } from './parts'

export const SupportFlow = () => {
  const { flow } = useCopy('support')
  return (
    <figure aria-label={flow.label} className="n-av n-av-flow">
      <div className="n-av-flow-step">
        <p className="n-av-heading">{flow.channels}</p>
        <ChannelList />
      </div>
      <Arrow />
      <div className="n-av-flow-step n-av-node">
        <p className="n-av-heading">{flow.inbox}</p>
        <p>{flow.inboxText}</p>
      </div>
      <Arrow />
      <div className="n-av-flow-step n-av-node n-av-node-agent">
        <p className="n-av-heading">{flow.agent}</p>
        <p>{flow.agentText}</p>
      </div>
      <Arrow />
      <div className="n-av-flow-step n-av-outcomes">
        <div className="n-av-node n-av-node-done">
          <p className="n-av-heading">{flow.answer}</p>
        </div>
        <div className="n-av-node n-av-node-person">
          <p className="n-av-heading">{flow.handover}</p>
          <p>{flow.handoverText}</p>
        </div>
      </div>
    </figure>
  )
}
