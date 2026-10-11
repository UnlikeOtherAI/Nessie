import { useTranslation } from 'react-i18next'
import {
  ChannelDecisionPolicySchema,
  DEFAULT_CHANNEL_DECISION_POLICY,
  type ChannelDecisionPolicy,
} from '@nessie/schemas'
import { useEffect, useState, type FormEvent } from 'react'
import { useUpdateChannel } from '../../../../facades/channels/hooks'
import type { AgentRecord, ChannelRecord } from '../../../../lib/api-client'
import { ChannelDecisionPolicyEditor } from '../../../shared/ChannelDecisionPolicyEditor'
import { FormActions, FormError, FormSuccess } from '../../../shared/FormActions'
import { usePatchQueue } from '../../../../hooks/usePatchQueue'

const serialize = (policy: ChannelDecisionPolicy): string => JSON.stringify(policy)
const livePolicy = (channel: ChannelRecord): ChannelDecisionPolicy =>
  channel.decisionPolicy ?? DEFAULT_CHANNEL_DECISION_POLICY

type DetailsResponsesProps = {
  boundAgents: AgentRecord[]
  channel: ChannelRecord
}

/**
 * Details › How agents respond: the room's decision policy, whole, under a
 * name a person can read (docs/standards/channel-decision-policy.md).
 *
 * It saves only the policy, never the room's name or topic — General has its
 * own Save — and it keeps an unfinished edit across a refresh of the channel.
 * Its on/off switch saves as it is pressed: the saved policy with only that
 * switch moved, whatever else is mid-edit; the rest of the policy is one
 * document, saved whole with Save.
 * When the saved policy changes under an edit (another editor, or the
 * Personal Assistant's `channel_update`), saving waits for the person to load
 * the latest version: the update API has no revision to match atomically, so
 * this is the check. Somebody who may not change the room reads the policy
 * with every control disabled.
 */
export const DetailsResponses = ({ boundAgents, channel }: DetailsResponsesProps) => {
  const { t } = useTranslation('channels')
  const updateChannel = useUpdateChannel()
  const canManage = channel.viewerCanManage
  const [policy, setPolicy] = useState<ChannelDecisionPolicy>(() => livePolicy(channel))
  const [savedPolicy, setSavedPolicy] = useState(() => serialize(livePolicy(channel)))
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [formError, setFormError] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)
  // The saved policy a switch press of ours replaced, until the channel's own
  // record catches up with it: not somebody else's change.
  const [replacedByUs, setReplacedByUs] = useState<string | null>(null)
  const changed = serialize(policy) !== savedPolicy
  const live = serialize(livePolicy(channel))
  const conflict = changed && live !== savedPolicy && live !== replacedByUs
  const { mutateAsync: updateChannelAsync } = updateChannel
  const enabledSaves = usePatchQueue<ChannelDecisionPolicy>(
    async (next) => {
      await updateChannelAsync({ channelId: channel.id, decisionPolicy: next })
      setReplacedByUs(savedPolicy)
      setSavedPolicy(serialize(next))
      setSaved(true)
    },
    () => {
      const stored = JSON.parse(savedPolicy) as ChannelDecisionPolicy
      setPolicy((current) => ({ ...current, enabled: stored.enabled }))
      setFormError(t('overhaul.decisionsSaveFailed'))
    },
  )
  const pressEnabled = (enabled: boolean) => {
    if (!canManage || conflict) return
    const stored = JSON.parse(savedPolicy) as ChannelDecisionPolicy
    const write = ChannelDecisionPolicySchema.safeParse({ ...stored, enabled })
    if (write.success) enabledSaves.save(write.data)
  }

  useEffect(() => {
    if (!saved) return
    const id = window.setTimeout(() => setSaved(false), 2500)
    return () => window.clearTimeout(id)
  }, [saved])

  const loadLatest = () => {
    const latest = livePolicy(channel)
    setPolicy(latest)
    setSavedPolicy(serialize(latest))
    setErrors({})
  }

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!canManage || !changed || conflict) return
    const parsed = ChannelDecisionPolicySchema.safeParse(policy)
    if (!parsed.success) {
      setErrors(Object.fromEntries(parsed.error.issues.map((issue) => [issue.path.join('.'), issue.message])))
      return
    }
    setFormError(null)
    try {
      await updateChannel.mutateAsync({ channelId: channel.id, decisionPolicy: parsed.data })
      setSavedPolicy(serialize(parsed.data))
      setSaved(true)
    } catch {
      setFormError(t('overhaul.decisionsSaveFailed'))
    }
  }

  return (
    <form className="grid min-w-0 gap-4" noValidate onSubmit={(event) => void submit(event)}>
      {!canManage ? (
        <p className="text-sm text-[color:var(--tx3)]">
          {t('overhaul.responsesPermission')}
        </p>
      ) : null}
      {conflict ? (
        <div className="grid gap-2 text-sm" role="alert">
          <p>{t('overhaul.decisionsChanged')}</p>
          <button className="admin-button admin-button-secondary justify-self-start" onClick={loadLatest} type="button">
            {t('overhaul.loadLatest')}
          </button>
        </div>
      ) : null}
      <fieldset className="min-w-0 border-0 p-0" disabled={!canManage}>
        <ChannelDecisionPolicyEditor
          agents={boundAgents}
          errors={errors}
          onChange={(next) => {
            const pressed = next.enabled !== policy.enabled
            setPolicy(next)
            setErrors({})
            setFormError(null)
            if (pressed) pressEnabled(next.enabled)
          }}
          policy={policy}
        />
      </fieldset>
      <FormError>{formError ?? undefined}</FormError>
      <FormSuccess>{saved ? t('overhaul.saved') : undefined}</FormSuccess>
      <FormActions>
        <button
          className="admin-button admin-button-primary"
          disabled={!canManage || !changed || conflict || updateChannel.isPending}
          type="submit"
        >
          {updateChannel.isPending ? t('overhaul.saving') : t('overhaul.save')}
        </button>
      </FormActions>
    </form>
  )
}
