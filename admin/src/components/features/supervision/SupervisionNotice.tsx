import { useAdministratorContacts } from '../../../facades/users/administrator-contacts'
import { useChannelSupervision } from '../../../facades/supervision/hooks'
import { useSupervisionCopy } from './supervision-copy'
import { useMemberRulesCopy } from '../member-rules/member-rules-copy'

/**
 * The notice every conversation the supervisors' read reaches shows to
 * everyone in it, from its start (docs/standards/member-supervision.md). The
 * server decides whether the room is one (`GET /api/v1/identity/channels/:id/supervision`);
 * this only draws it. In a family it names the parents by the names the family
 * shows for them, and says "Parents" when it has none to name. Below it, for
 * the reader alone, it says when the team's admins wrote guidance that an
 * agent here follows for them — that it exists, never what it says
 * (docs/standards/member-agent-rules.md).
 */
export const SupervisionNotice = ({ channelId }: { channelId: string | null | undefined }) => {
  const supervision = useChannelSupervision(channelId)
  const { copy, family, language, ready } = useSupervisionCopy()
  const readable = supervision.data?.readableBySupervisors === true
  const guidance = supervision.data?.guidanceForYou === true
  const rules = useMemberRulesCopy()
  const parents = useAdministratorContacts(family && readable)
  if ((!readable && !guidance) || !ready || !rules.ready) return null
  const text = !readable ? null : !family ? copy('notice')
    : parents.length > 0
      ? copy('notice', {
        count: parents.length,
        names: new Intl.ListFormat(language, { style: 'long', type: 'conjunction' }).format(parents),
      })
      : copy('noticeFallback')
  return (
    <div
      className="flex items-center gap-2 border-b border-[color:var(--sep)] px-5 py-2 text-xs text-[color:var(--tx2)]"
      data-testid="supervision-notice"
      role="status"
    >
      <svg aria-hidden="true" className="h-4 w-4 shrink-0" fill="none" stroke="currentColor" strokeLinecap="round"
        strokeLinejoin="round" strokeWidth={1.8} viewBox="0 0 24 24">
        <path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z" />
        <circle cx="12" cy="12" r="3" />
      </svg>
      <span className="min-w-0">
        {text ? <span className="block">{text}</span> : null}
        {/* Only that guidance exists for the reader; never what it says. */}
        {guidance ? <span className="block" data-testid="guidance-notice">{rules.copy('notice')}</span> : null}
      </span>
    </div>
  )
}
