import { useSearchParams } from 'react-router-dom'

import type { CommsContactMergeResult } from '../../../../facades/comms-contacts/hooks'
import { ContactPickerDialog } from './ContactPickerDialog'
import { AssignmentDialog } from './AssignmentDialog'
import { MergeReviewDialog } from './MergeReviewDialog'
import { readReviewTarget, reviewPairValue, type ReviewContact } from './merge-review'

/**
 * The dialogs a contact opens where it is shown — its own page and a
 * conversation's customer panel (surfaces.md §5). Each is URL state written
 * with `replace`: `?review=<suggestion>`, `?review=with:<contact>` and
 * `?review=choose` for the Merge into… picker, `?link=1` for the record link.
 * A reload lands on the same dialog, and Back closes it through the overlay
 * before it leaves the page.
 */
export const ContactDialogs = ({ contact, onAssigned, onMerged }: {
  contact: ReviewContact | null
  onAssigned: (contactId: string) => void
  onMerged: (result: CommsContactMergeResult) => void
}) => {
  const [params, setParams] = useSearchParams()
  const target = readReviewTarget(params.get('review'))
  const set = (values: Record<string, string | null>) => setParams((previous) => {
    const next = new URLSearchParams(previous)
    for (const [key, value] of Object.entries(values)) {
      if (value === null) next.delete(key)
      else next.set(key, value)
    }
    return next
  }, { replace: true })
  const suggestion = target?.kind === 'suggestion'
    ? contact?.suggestions.find((row) => row.id === target.suggestionId) : undefined
  const pair = !contact || !target ? null
    : target.kind === 'pair' ? { a: contact.id, b: target.otherId }
      : suggestion?.kind === 'merge' && suggestion.other ? { a: suggestion.contact.id, b: suggestion.other.id } : null
  const assignmentId = params.get('assign') ?? (params.get('link') === '1' ? 'choose' : null)
  return (
    <>
      <ContactPickerDialog
        contact={contact}
        onClose={() => set({ review: null })}
        onPick={(otherId) => set({ review: reviewPairValue(otherId) })}
        open={Boolean(contact) && target?.kind === 'choose'}
      />
      <MergeReviewDialog
        onClose={() => set({ review: null })}
        onMerged={(result) => {
          set({ review: null })
          onMerged(result)
        }}
        open={Boolean(contact) && (target?.kind === 'pair' || target?.kind === 'suggestion')}
        pair={pair}
        suggestion={suggestion}
      />
      {contact && assignmentId ? (
        <AssignmentDialog
          key={`${contact.id}:${assignmentId}`}
          contact={contact}
          identityId={assignmentId === 'choose' ? null : assignmentId}
          onAssigned={onAssigned}
          onClose={() => set({ assign: null, link: null })}
        />
      ) : null}
    </>
  )
}
