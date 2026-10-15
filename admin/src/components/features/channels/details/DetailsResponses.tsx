import { useTranslation } from 'react-i18next'
import {
  ChannelDecisionPolicySchema,
  DEFAULT_CHANNEL_DECISION_POLICY,
  type ChannelDecisionPolicy,
} from '@nessie/schemas'
import { useEffect, useRef, useState } from 'react'
import { useUpdateChannel } from '../../../../facades/channels/hooks'
import type { AgentRecord, ChannelRecord } from '../../../../lib/api-client'
import { ChannelDecisionPolicyEditor } from '../../../shared/ChannelDecisionPolicyEditor'
import { SaveStatus } from '../../../shared/SaveStatus'
import { useAutosave } from '../../../../hooks/useAutosave'

const serialize = (policy: ChannelDecisionPolicy): string => JSON.stringify(policy)
const livePolicy = (channel: ChannelRecord): ChannelDecisionPolicy =>
  channel.decisionPolicy ?? DEFAULT_CHANNEL_DECISION_POLICY
const issuesOf = (policy: ChannelDecisionPolicy): Record<string, string> => {
  const parsed = ChannelDecisionPolicySchema.safeParse(policy)
  return parsed.success ? {} : Object.fromEntries(parsed.error.issues.map((issue) => [issue.path.join('.'), issue.message]))
}

type DetailsResponsesProps = {
  boundAgents: AgentRecord[]
  channel: ChannelRecord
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
  const [failure, setFailure] = useState<'conflict' | 'refused' | null>(null)
  // The policy as stored, as far as this editor knows; and the one a save of
  // ours replaced, until the channel's own record catches up with it.
  const saved = useRef(serialize(livePolicy(channel)))
  const replacedByUs = useRef<string | null>(null)
  // Bumped when somebody else's policy is taken, so an edit queued before it is never sent over it.
  const generation = useRef(0)

  const autosave = useAutosave<{ generation: number; policy: ChannelDecisionPolicy }>(async (patch) => {
    if (patch.generation !== generation.current || serialize(patch.policy) === saved.current) return
    await updateChannel({ channelId: channel.id, decisionPolicy: patch.policy })
    replacedByUs.current = saved.current
    saved.current = serialize(patch.policy)
    // A retried switch shows what it saved.
    setPolicy((current) => (current.enabled === patch.policy.enabled ? current
      : { ...current, enabled: patch.policy.enabled }))
  }, (patch) => {
    // The words stay for Retry; a refused switch goes back to what is stored.
    const stored = JSON.parse(saved.current) as ChannelDecisionPolicy
    if (patch.policy.enabled !== stored.enabled) setPolicy((current) => ({ ...current, enabled: stored.enabled }))
    setFailure('refused')
  })
  const { flush, retry, save, saveAfterRest, state } = autosave

  const live = serialize(livePolicy(channel))
  useEffect(() => {
    if (live === saved.current || live === replacedByUs.current) return
    // Somebody else saved the policy: it is what this editor shows and builds on now.
    generation.current += 1
    saved.current = live
    replacedByUs.current = null
    setPolicy(JSON.parse(live) as ChannelDecisionPolicy)
    setErrors({})
    setFailure('conflict')
  }, [live])

  const change = (next: ChannelDecisionPolicy) => {
    const pressed = next.enabled !== policy.enabled
    const added = next.reactions.length !== policy.reactions.length || next.questions.length !== policy.questions.length
    setPolicy(next)
    setFailure(null)
    const issues = issuesOf(next)
    // Rules already on screen follow the edit; new ones wait for the field to be left.
    if (Object.keys(errors).length > 0) setErrors(issues)
    if (Object.keys(issues).length > 0) {
      // The switch still saves on its own: the stored policy with only it moved.
      const stored = JSON.parse(saved.current) as ChannelDecisionPolicy
      if (pressed) save({ generation: generation.current, policy: { ...stored, enabled: next.enabled } })
      return
    }
    const patch = { generation: generation.current, policy: next }
    if (pressed || added) save(patch)
    else saveAfterRest(patch)
  }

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
          setErrors(issuesOf(policy))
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
            : failure === 'refused' ? t('overhaul.decisionsSaveFailed') : null}
          onRetry={failure === 'conflict' ? undefined : retry}
          state={failure === 'conflict' ? 'failed' : state}
        />
      ) : null}
    </div>
  )
}
