import type { CommsContactDetail, CommsContactSuggestion } from '@nessie/schemas'
import { ApiClientError } from '@nessie/client-core'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import {
  useContact,
  useManagesEndpoint,
  useMergeContacts,
  type CommsContactMergeResult,
} from '../../../../facades/comms-contacts/hooks'
import { Button } from '../../../primitives/Button'
import { Dialog } from '../../../shared/Dialog'
import { QueryState } from '../../../shared/QueryState'
import { evidenceChips, standingEndpoint } from './contact-presentation'
import { EvidenceChips } from './EvidenceChips'
import {
  defaultMergeRecords,
  defaultSurvivorId,
  mergeRequestBody,
  recordConflict,
  type ReviewContact,
} from './merge-review'
import { RecordChoice, ReviewColumn } from './MergeReviewParts'

const ready = (detail: CommsContactDetail | undefined): ReviewContact | null =>
  detail?.status === 'ready' ? detail.contact : null

/**
 * Merge contacts (surfaces.md §5): which of the two to keep, what each holds,
 * and — only when both are linked to different records in one CRM — which
 * record to keep and whether to merge the records there too. DeepCRM's box is
 * on by default because DeepCRM can undo it; HubSpot's is off and says it
 * cannot be undone. The shell cannot be dismissed while the merge runs.
 */
export const MergeReviewDialog = ({ onClose, onMerged, open, pair, suggestion }: {
  onClose: () => void
  onMerged: (result: CommsContactMergeResult) => void
  open: boolean
  /** The two contacts, or null when the suggestion the address named is gone. */
  pair: { a: string; b: string } | null
  suggestion?: CommsContactSuggestion
}) => {
  const { t } = useTranslation('commsCrm')
  const first = useContact(open && pair ? pair.a : null)
  const second = useContact(open && pair ? pair.b : null)
  const merge = useMergeContacts()
  const manages = useManagesEndpoint()
  const [survivorChoice, setSurvivorChoice] = useState<string | null>(null)
  const [keepRecordOf, setKeepRecordOf] = useState<'survivor' | 'merged'>('survivor')
  const [mergeRecordsChoice, setMergeRecordsChoice] = useState<boolean | null>(null)
  const [error, setError] = useState('')
  const a = ready(first.data)
  const b = ready(second.data)
  const survivorId = a && b ? survivorChoice ?? defaultSurvivorId(a, b) : null
  const survivor = survivorId === a?.id ? a : survivorId === b?.id ? b : null
  const merged = survivor ? (survivor === a ? b : a) : null
  const conflict = a && b ? recordConflict(a, b) : null
  const mergeRecords = mergeRecordsChoice ?? (conflict ? defaultMergeRecords(conflict) : false)
  const irreversible = conflict === 'hubspot' && mergeRecords
  const gone = first.data?.status === 'merged' || second.data?.status === 'merged'
  // A merge needs `manager` on every account either contact came through.
  const canAct = Boolean(a?.canAct && b?.canAct)
  const blocking = a && b && !canAct ? standingEndpoint([a, b], manages) : null
  const standing = !a || !b || canAct ? undefined
    : blocking ? t('contact.standing', { endpoint: blocking }) : t('contact.standingAny')

  const close = () => {
    setSurvivorChoice(null)
    setKeepRecordOf('survivor')
    setMergeRecordsChoice(null)
    setError('')
    onClose()
  }

  const submit = async () => {
    if (!survivor || !merged) return
    setError('')
    try {
      const result = await merge.mutateAsync({
        survivorId: survivor.id,
        input: mergeRequestBody({
          survivor, merged, suggestionId: suggestion?.id,
          crm: conflict ? { keepRecordOf, mergeRecords } : null,
        }),
      })
      setSurvivorChoice(null)
      setMergeRecordsChoice(null)
      onMerged(result)
    } catch (cause) {
      const code = cause instanceof ApiClientError ? cause.code : undefined
      const survivorOf = cause instanceof ApiClientError
        && typeof cause.details === 'object' && cause.details !== null && 'survivorId' in cause.details
        ? String((cause.details as { survivorId: unknown }).survivorId) : null
      // Merged already into the contact chosen here: someone else did exactly this.
      if (code === 'CONTACT_MERGED' && survivorOf === survivor.id) {
        onMerged({ mergeId: '', survivorId: survivor.id, crm: { state: 'not_requested', error: null, conflicts: null } })
        return
      }
      setError(t(code === 'CONTACT_CHANGED' ? 'merge.changed'
        : code === 'CONTACT_MERGED' ? 'merge.alreadyMerged'
          : code === 'CONTACT_FORBIDDEN' ? 'merge.forbidden' : 'merge.failed'))
      if (code === 'CONTACT_CHANGED' || code === 'CONTACT_MERGED') {
        void first.refetch()
        void second.refetch()
      }
    }
  }

  return (
    <Dialog
      description={t('merge.description')}
      dismissDisabled={merge.isPending}
      onClose={close}
      open={open}
      size="lg"
      title={t('merge.title')}
    >
      {!pair ? <p className="py-4 text-sm text-[color:var(--tx2)]">{t('merge.gone')}</p> : (
        <QueryState
          className="py-6"
          errorLabel={t('merge.loadFailed')}
          loadingLabel={t('merge.loading')}
          query={{
            isError: first.isError || second.isError,
            isLoading: first.isLoading || second.isLoading,
            refetch: () => Promise.all([first.refetch(), second.refetch()]),
          }}
        >
          {() => gone || !a || !b || !survivor || !merged ? (
            <p className="py-4 text-sm text-[color:var(--tx2)]">{t('merge.alreadyMerged')}</p>
          ) : (
            <div className="@container grid gap-4 pt-3">
              {suggestion ? (() => {
                const chips = evidenceChips(suggestion.evidence)
                const judged = chips.find((chip) => chip.kind === 'model_judgement')
                return (
                  <div className="grid gap-1.5">
                    <div className="flex flex-wrap gap-1"><EvidenceChips chips={chips} /></div>
                    {judged?.reason ? (
                      <p className="text-sm text-[color:var(--tx2)]">
                        {t('suggestions.why', { reason: judged.reason })}
                        {judged.model ? (
                          <span className="ml-2 text-xs text-[color:var(--tx3)]">{t('suggestions.judgedBy', { model: judged.model })}</span>
                        ) : null}
                      </p>
                    ) : null}
                  </div>
                )
              })() : null}
              <div className="grid gap-4 @min-[520px]:grid-cols-2">
                {[a, b].map((contact) => (
                  <ReviewColumn
                    contact={contact}
                    key={contact.id}
                    keep={contact.id === survivor.id}
                    onKeep={() => setSurvivorChoice(contact.id)}
                  />
                ))}
              </div>
              {conflict ? (
                <section aria-labelledby="merge-crm-records" className="grid gap-3 border-t border-[color:var(--sep)] pt-4">
                  <h3 className="text-sm font-semibold text-[color:var(--tx)]" id="merge-crm-records">
                    {t('merge.crmRecords')}
                  </h3>
                  <div className="grid gap-3 @min-[520px]:grid-cols-2">
                    {[a, b].map((contact) => {
                      const side = contact.id === survivor.id ? 'survivor' : 'merged'
                      return (
                        <RecordChoice
                          checked={keepRecordOf === side}
                          contact={contact}
                          key={contact.id}
                          onChoose={() => setKeepRecordOf(side)}
                        />
                      )
                    })}
                  </div>
                  <label className={`flex items-start gap-2 text-sm ${conflict === 'hubspot'
                    ? 'text-[color:var(--danger-text)]' : 'text-[color:var(--tx)]'}`}
                  >
                    <input
                      checked={mergeRecords}
                      className="mt-0.5"
                      onChange={(event) => setMergeRecordsChoice(event.target.checked)}
                      type="checkbox"
                    />
                    <span>{t(conflict === 'hubspot' ? 'merge.hubSpot' : 'merge.deepCrm')}</span>
                  </label>
                </section>
              ) : null}
              {error ? <p className="text-sm text-[color:var(--danger-text)]" role="alert">{error}</p> : null}
            </div>
          )}
        </QueryState>
      )}
      <div className="flex justify-end gap-2 pt-5">
        <Button disabled={merge.isPending} onClick={close}>{t('merge.cancel')}</Button>
        <Button disabled={!survivor || !merged || gone || !canAct || merge.isPending}
          onClick={() => void submit()} title={standing} variant={irreversible ? 'danger' : 'primary'}>
          {merge.isPending ? t('merge.submitting') : t('merge.submit')}
        </Button>
      </div>
    </Dialog>
  )
}
