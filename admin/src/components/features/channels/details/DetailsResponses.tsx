import { useTranslation } from 'react-i18next'
import {
  ChannelDecisionPolicySchema,
  DEFAULT_CHANNEL_DECISION_POLICY,
  type ChannelDecisionPolicy,
} from '@nessie/schemas'
import { useLayoutEffect, useRef, useState } from 'react'
import { useUpdateChannel } from '../../../../facades/channels/hooks'
import type { AgentRecord, ChannelRecord } from '../../../../lib/api-client'
import { ChannelDecisionPolicyEditor } from '../../../shared/ChannelDecisionPolicyEditor'
import { SaveStatus } from '../../../shared/SaveStatus'
import { useAutosave } from '../../../../hooks/useAutosave'

const serialize = (policy: ChannelDecisionPolicy): string => JSON.stringify(policy)
const livePolicy = (channel: ChannelRecord): ChannelDecisionPolicy =>
  channel.decisionPolicy ?? DEFAULT_CHANNEL_DECISION_POLICY
const issuesOf = (parsed: ReturnType<typeof ChannelDecisionPolicySchema.safeParse>): Record<string, string> =>
  parsed.success ? {} : Object.fromEntries(parsed.error.issues.map((issue) => [issue.path.join('.'), issue.message]))

type DetailsResponsesProps = {
  boundAgents: AgentRecord[]
  channel: ChannelRecord
}

type PolicyWrite = {
  generation: number
  edit: number
  enabled: boolean
  // A switch pressed while a field is invalid changes only the last confirmed policy.
  policy: ChannelDecisionPolicy | null
}

/**
 * Details › How agents respond: the room's decision policy, whole, under a
 * name a person can read (docs/standards/channel-decision-policy.md).
 *
 * The policy saves as it changes, always whole and never with the room's name
 * or topic: the switch when it is pressed, an added or removed reaction or
 * decision at once, the words and the confidence when typing rests or the
 * person moves on. A policy that does not hold yet — a decision with no name,
 * two outcomes with one name — is not sent; its rule is shown by the field
 * when the person leaves it, and it is sent once it holds. The update API has
 * no revision to match, so a change somebody else saves meanwhile (another
 * editor, or the Personal Assistant's `channel_update`) is noticed here: the
 * editor takes the latest policy and the line says so. Somebody who may not
 * change the room reads the policy with every control disabled.
 */
export const DetailsResponses = ({ boundAgents, channel }: DetailsResponsesProps) => {
  const { t } = useTranslation('channels')
  const { t: common } = useTranslation('common')
  const { mutateAsync: updateChannel } = useUpdateChannel()
  const canManage = channel.viewerCanManage
  const [policy, setPolicy] = useState<ChannelDecisionPolicy>(() => livePolicy(channel))
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [failure, setFailure] = useState<'conflict' | PolicyWrite | null>(null)
  const saved = useRef(livePolicy(channel))
  const revision = useRef(channel.updatedAt)
  const sending = useRef<string | null>(null)
  // Bumped when somebody else's policy is taken, so an edit queued before it is never sent over it.
  const generation = useRef(0)
  const edit = useRef(0)

  const autosave = useAutosave<PolicyWrite>(async (patch) => {
    if (!canManage || patch.generation !== generation.current) return false
    const next = patch.policy ?? { ...saved.current, enabled: patch.enabled }
    if (serialize(next) === serialize(saved.current)) return false
    sending.current = serialize(next)
    try {
      const result = await updateChannel({ channelId: channel.id, decisionPolicy: next })
      if (patch.generation !== generation.current || Date.parse(result.updatedAt) < Date.parse(revision.current)) {
        return false
      }
      revision.current = result.updatedAt
      saved.current = livePolicy(result)
    } finally {
      sending.current = null
    }
  }, (patch) => {
    if (!canManage || patch.generation !== generation.current || patch.edit !== edit.current) return
    // The words stay for Retry; a refused switch goes back to what is stored.
    const { enabled } = saved.current
    if (patch.enabled !== enabled) setPolicy((current) => ({ ...current, enabled }))
    setFailure(patch)
  })
  const { clearPending, flush, save, saveAfterRest, state } = autosave

  const live = livePolicy(channel)
  useLayoutEffect(() => {
    const fresh = Date.parse(channel.updatedAt) >= Date.parse(revision.current)
    if (fresh) {
      const previous = serialize(saved.current)
      revision.current = channel.updatedAt
      saved.current = live
      // The directory can show our write before the PATCH resolves. A later
      // return to the previous value, however, is a real edit by somebody else.
      const current = serialize(live)
      if (canManage && (current === previous || current === sending.current)) return
    } else if (canManage) return
    generation.current += 1
    sending.current = null
    clearPending()
    setPolicy(saved.current)
    setErrors({})
    setFailure(canManage ? 'conflict' : null)
  }, [canManage, channel.updatedAt, clearPending, live])

  const change = (next: ChannelDecisionPolicy) => {
    if (!canManage) return
    // A whole policy supersedes the previous debounce, even if it is now
    // invalid. Otherwise blur can send an intermediate, no longer visible value.
    clearPending()
    edit.current += 1
    const pressed = next.enabled !== policy.enabled
    const added = next.reactions.length !== policy.reactions.length || next.questions.length !== policy.questions.length
    setPolicy(next)
    setFailure(null)
    // Rules already on screen follow the edit; new ones wait for the field to be left.
    const parsed = ChannelDecisionPolicySchema.safeParse(next)
    if (Object.keys(errors).length > 0) setErrors(issuesOf(parsed))
    if (!parsed.success && !pressed) return
    const patch: PolicyWrite = {
      generation: generation.current, edit: edit.current, enabled: next.enabled,
      policy: parsed.success ? parsed.data : null,
    }
    if (pressed || added) save(patch)
    else saveAfterRest(patch)
  }

  const retry = () => {
    if (!failure || failure === 'conflict') return
    setPolicy((current) => ({ ...current, enabled: failure.enabled }))
    setFailure(null)
    save(failure)
  }
  const settled = state === 'failed' || (state === 'saved' && Object.keys(errors).length) ? 'idle' : state

  return (
    <div className="grid min-w-0 gap-4">
      {!canManage ? (
        <p className="text-sm text-[color:var(--tx3)]">
          {t('overhaul.responsesPermission')}
        </p>
      ) : null}
      <fieldset
        className="min-w-0 border-0 p-0"
        disabled={!canManage}
        // Leaving any field: what is waiting goes now, and a rule that does not hold is said.
        onBlur={() => {
          setErrors(issuesOf(ChannelDecisionPolicySchema.safeParse(policy)))
          flush()
        }}
      >
        <ChannelDecisionPolicyEditor
          agents={boundAgents}
          errors={errors}
          onChange={change}
          policy={policy}
        />
      </fieldset>
      {canManage ? (
        <SaveStatus
          error={failure === 'conflict' ? common('autosave.conflict')
            : failure ? t('overhaul.decisionsSaveFailed') : null}
          onRetry={failure && failure !== 'conflict' ? retry : undefined}
          state={failure ? 'failed' : settled}
        />
      ) : null}
    </div>
  )
}
