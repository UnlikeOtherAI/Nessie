import {
  useGuidanceLineChanges,
  useMemberGuidance,
  useSupervisedMembersGuidance,
} from '../../../facades/member-rules/hooks'
import { useMemberSupervision } from '../../../facades/supervision/hooks'
import { useMemberAgentChoices } from './agent-choices'
import { GuidanceList } from './GuidanceList'
import { useMemberRulesCopy } from './member-rules-copy'

export type RulesMember = {
  /** The member's local user id; null for somebody who has never signed in. */
  userId: string | null
  name: string
}

/**
 * Admin › People › a member › Guidance (docs/standards/member-agent-rules.md):
 * the lines every agent follows when it works for this member, and, for a
 * supervised member, the lines for every supervised member of the team. Takes
 * only the member, so the family's Parents section can place it as it is.
 */
export function useMemberGuidancePanel(member: RulesMember) {
  const { copy, ready } = useMemberRulesCopy()
  const userId = member.userId
  const guidance = useMemberGuidance(userId)
  const supervision = useMemberSupervision(userId)
  const supervised = supervision.data?.supervised === true
  const teamLines = useSupervisedMembersGuidance(supervised)
  const memberChanges = useGuidanceLineChanges({ kind: 'member', userId: userId ?? '' })
  const teamChanges = useGuidanceLineChanges({ kind: 'supervised' })
  const { choices } = useMemberAgentChoices({ withAssistant: true })
  const refusal = !userId ? 'not_signed_in' : guidance.data?.refusal

  return { copy, ready, guidance, supervised, teamLines, memberChanges, teamChanges, choices, refusal }
}

export const MemberGuidancePanel = ({ member }: { member: RulesMember }) => {
  const { copy, ready, guidance, supervised, teamLines, memberChanges, teamChanges, choices, refusal } =
    useMemberGuidancePanel(member)
  if (!ready) return null
  return (
    <section className="space-y-3 border-t border-[color:var(--sep)] pt-4" data-testid="member-guidance">
      <div className="space-y-1">
        <h3 className="text-sm font-medium text-[color:var(--tx)]">{copy('guidance.title')}</h3>
        <p className="text-xs text-[color:var(--tx3)]">{copy('guidance.description', { name: member.name })}</p>
      </div>
      {guidance.isError ? <p className="text-xs text-[color:var(--danger-text)]">{copy('guidance.loadFailed')}</p> : null}
      {refusal ? (
        <p className="text-xs text-[color:var(--tx3)]">{copy(`refusal.${refusal}`, { name: member.name })}</p>
      ) : guidance.data ? (
        <GuidanceList agents={choices} changes={memberChanges} copy={copy} disabled={false}
          lines={guidance.data.lines} testId="member-guidance-list" />
      ) : null}
      {supervised && !refusal ? (
        <div className="space-y-2 pt-2" data-testid="supervised-guidance">
          <div className="space-y-1">
            <h4 className="text-sm font-medium text-[color:var(--tx)]">{copy('guidance.supervisedTitle')}</h4>
            <p className="text-xs text-[color:var(--tx3)]">
              {copy('guidance.supervisedDescription', { name: member.name })}
            </p>
          </div>
          {teamLines.isError ? (
            <p className="text-xs text-[color:var(--danger-text)]">{copy('guidance.loadFailed')}</p>
          ) : teamLines.data ? (
            <GuidanceList agents={choices} changes={teamChanges} copy={copy} disabled={false}
              lines={teamLines.data.lines} testId="supervised-guidance-list" />
          ) : null}
        </div>
      ) : null}
    </section>
  )
}
