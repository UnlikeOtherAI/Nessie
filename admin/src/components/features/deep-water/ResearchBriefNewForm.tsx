import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  DeepWaterBriefContextSchema,
  DeepWaterBriefTopicSchema,
  type DeepWaterBriefOriginRequest,
} from '@nessie/schemas'
import { useIsOrganizationAdmin } from '../../../facades/auth/hooks'
import { useDeepWaterViewerScope } from '../../../facades/deep-water/hooks'
import { useCreateResearchBrief } from '../../../facades/deep-water/mutations'
import { draftKey, useDraft } from '../../../navigation/useDraft'
import { FormField } from '../../shared/FormField'
import { Textarea } from '../../shared/FormControls'
import { newBriefFailure } from './brief-action-errors'
import { reviveHeldActionId, type HeldActionId } from './intent-action-ids'
import { useStoredIntentActionId } from './useIntentActionId'

/**
 * The start of a brief: the question, and anything the planner should know.
 * Nothing else is asked here — DeepWater's planner answers with questions, the
 * pillars and the settings, and the person agrees them in the brief itself.
 * A create form cannot flush to a server before it is sent, so it keeps a
 * local draft per person and place
 * (`draft:research-brief-new:<user>:<organisation>:<place>`), never one a
 * second person on the same browser would be shown.
 *
 * The draft also holds the key the question was last sent with, until the
 * server has answered it: a lost answer may still have opened the brief, so
 * pressing Plan with DeepWater again — after closing the dialog or reloading —
 * sends the same key, and the server answers with that brief instead of
 * opening, and paying for, a second one.
 */

type NewBriefDraft = { context: string; held: HeldActionId | null; topic: string }

/** One draft per place a brief comes back to: a conversation, one of its reply threads, or the PA. */
const originKey = (origin: DeepWaterBriefOriginRequest): string => {
  if (origin.kind === 'personal') return 'personal'
  return origin.rootMessageId ? `${origin.threadId}:${origin.rootMessageId}` : origin.threadId
}

const reviveNewBrief = (stored: unknown): NewBriefDraft | null => {
  if (!stored || typeof stored !== 'object') return null
  const record = stored as Record<string, unknown>
  return {
    context: typeof record.context === 'string' ? record.context : '',
    held: reviveHeldActionId(record.held),
    topic: typeof record.topic === 'string' ? record.topic : '',
  }
}

export const ResearchBriefNewForm = ({
  freshForRunId,
  initialTopic,
  onCreated,
  origin,
}: {
  freshForRunId?: string
  initialTopic: string
  onCreated: (runId: string) => void
  origin: DeepWaterBriefOriginRequest
}) => {
  const { t } = useTranslation('deepWater')
  const create = useCreateResearchBrief()
  const scope = useDeepWaterViewerScope()
  const viewerIsOrganizationAdmin = useIsOrganizationAdmin()
  const [error, setError] = useState<string | null>(null)
  // A withdrawn source starts a separate creation intent. Preserve ordinary
  // unsent work, but never replay its possibly successful old creation key.
  const placeKey = `${originKey(origin)}${freshForRunId ? `:after:${freshForRunId}` : ''}`
  const [topicError, setTopicError] = useState<string | undefined>()
  const [contextError, setContextError] = useState<string | undefined>()
  // A doorway's question (the composer's text, "Start again") is the form's
  // baseline: it fills an empty form, but a draft the person already wrote
  // here is restored over it, and an untouched prefill is never stored.
  const { draft, setDraft, clear, flush } = useDraft<NewBriefDraft>(
    draftKey(
      'research-brief-new',
      scope ? `${scope.userId}:${scope.organizationId}:${placeKey}` : null,
    ),
    {
      initial: { context: '', held: null, topic: initialTopic },
      revive: reviveNewBrief,
    },
  )
  // Stored at once, not on the draft's debounce: the key must be kept before
  // the request that carries it leaves.
  const actionId = useStoredIntentActionId(draft.held, (held) => {
    setDraft((current) => ({ ...current, held }))
    void flush()
  })
  const topic = draft.topic
  const topicValid = DeepWaterBriefTopicSchema.safeParse(topic).success
  const contextValid = DeepWaterBriefContextSchema.safeParse(draft.context).success

  const submit = () => {
    setTopicError(topicValid ? undefined : t('newBrief.topicInvalid'))
    setContextError(contextValid ? undefined : t('newBrief.contextTooLong'))
    if (!topicValid || !contextValid || create.isPending) return
    setError(null)
    const context = draft.context.trim()
    const body = { origin, topic: topic.trim(), ...(context ? { context } : {}) }
    const id = actionId.take(body)
    create.mutate({ actionId: id, ...body }, {
      onError: (failure) => {
        const read = newBriefFailure(failure, viewerIsOrganizationAdmin)
        actionId.settle(read.retrySameAction)
        setError(read.message)
      },
      onSuccess: (brief) => {
        actionId.settle(false)
        clear()
        onCreated(brief.id)
      },
    })
  }

  return (
    <div className="flex flex-col gap-4" data-testid="research-brief-new">
      <FormField
        error={topicError}
        help={t('newBrief.topicHelp')}
        label={t('newBrief.topicLabel')}
        required
      >
        <Textarea
          disabled={create.isPending}
          className="min-h-28"
          maxLength={20_000}
          onChange={(event) => {
            setDraft((current) => ({ ...current, topic: event.target.value }))
            setTopicError(undefined)
          }}
          value={topic}
        />
      </FormField>
      <FormField error={contextError} help={t('newBrief.backgroundHelp')} label={t('newBrief.backgroundLabel')}>
        <Textarea
          disabled={create.isPending}
          className="min-h-20"
          maxLength={50_000}
          onChange={(event) => {
            setDraft((current) => ({ ...current, context: event.target.value }))
            setContextError(undefined)
          }}
          value={draft.context}
        />
      </FormField>
      {error ? <p className="text-sm text-[color:var(--danger-text)]" role="alert">{error}</p> : null}
      <div className="sticky -bottom-6 -mx-6 -mb-6 flex justify-end border-t border-[color:var(--sep)] bg-[color:var(--panel)] px-6 pb-6 pt-3">
        <button
          className="admin-button admin-button-primary min-h-11!"
          disabled={create.isPending}
          onClick={submit}
          type="button"
        >
          {create.isPending ? t('common.sending') : t('newBrief.plan')}
        </button>
      </div>
    </div>
  )
}
