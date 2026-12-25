import { useOwnAgentHours } from '../../../facades/member-rules/hooks'
import { agentsBack } from './agents-back'
import { useMemberRulesCopy } from './member-rules-copy'

/**
 * For a member whose team admins set hours: in a conversation with an agent,
 * outside those hours, when agents answer again. Before this the member found
 * out by writing and getting the away line
 * (docs/standards/member-agent-rules.md). Only the reader's own hours are
 * read; nothing is shown while agents answer, or to a member without hours.
 */
export const AgentHoursNotice = ({ withAgent }: { withAgent: boolean }) => {
  const own = useOwnAgentHours(withAgent)
  const { copy, language, ready } = useMemberRulesCopy()
  const back = withAgent ? agentsBack(own.data, language) : null
  if (!back || !ready) return null
  return (
    <div
      className="border-b border-[color:var(--sep)] px-5 py-2 text-xs text-[color:var(--tx2)]"
      data-testid="agent-hours-notice"
      role="status"
    >
      {back.when === 'today' ? copy('hours.back.today', { time: back.time })
        : back.when === 'tomorrow' ? copy('hours.back.tomorrow', { time: back.time })
          : copy('hours.back.later', { day: back.day, time: back.time })}
    </div>
  )
}
