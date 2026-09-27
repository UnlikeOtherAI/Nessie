import { useEffect, useState } from 'react'

import { formErrorMessage } from '../../../facades/forms/form-errors'
import { useAddLocalTeamMember, useLocalRoster } from '../../../facades/users/member-roster'
import { useToasts } from '../../../providers/ToastProvider'
import { Dialog } from '../../shared/Dialog'
import { FormActions, FormError } from '../../shared/FormActions'
import { FormField } from '../../shared/FormField'
import { Select } from '../../shared/FormControls'
import { QueryState } from '../../shared/QueryState'
import { memberAddedToast } from '../settings/member-roster-feedback'

// The organisation's first hundred active people are the choice: a local
// install is small, and the organisation roster says each one's teams, so
// nobody already in this team is offered.
const CANDIDATE_LIMIT = 100

/**
 * Add to team on an install with no sign-in provider: somebody already in the
 * organisation joins one of its teams (`POST /api/teams/:teamId/members`, the
 * owner's). Removing somebody from a team or changing a team role has no local
 * route, so this is the one team change a local roster offers.
 */
export const LocalAddToTeamDialog = ({
  onClose,
  open,
  team,
}: {
  onClose: () => void
  open: boolean
  team: { id: string; name: string }
}) => {
  const people = useLocalRoster('organization', 'ACTIVE', open, undefined, {
    limit: CANDIDATE_LIMIT,
    paramPrefix: 'add-',
  })
  const addMember = useAddLocalTeamMember(team.id)
  const { pushToast } = useToasts()
  const [userId, setUserId] = useState('')
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (open) return
    setUserId('')
    setError(null)
  }, [open])

  const candidates = people.items.filter((person) => !person.teams.some((joined) => joined.id === team.id))
  // The choice is only ever somebody still offered: when somebody joins the
  // team meanwhile (a 409 reads the lists again), they leave the list and the
  // choice with them, rather than staying selected behind an Add that can't.
  const chosen = candidates.find((candidate) => candidate.userId === userId)

  const add = async () => {
    if (!chosen) return
    setError(null)
    try {
      await addMember.mutateAsync({ userId: chosen.userId })
      pushToast(memberAddedToast(chosen.displayName, team.name))
      onClose()
    } catch (caught) {
      // Somebody already in the team is the server's own sentence (a 409 that
      // also refreshes the list); anything else keeps the general one.
      setError(formErrorMessage(caught, 'Couldn’t add them to this team. Try again.'))
    }
  }

  return (
    <Dialog
      description={`Choose somebody in your organisation to join ${team.name}.`}
      dismissDisabled={addMember.isPending}
      onClose={onClose}
      open={open}
      title="Add to team"
    >
      <div className="grid gap-3 p-4">
        <QueryState
          emptyLabel={`Everybody in your organisation is already in ${team.name}.`}
          errorLabel="People could not be loaded."
          isEmpty={candidates.length === 0}
          loadingLabel="Loading people…"
          query={people.query}
        >
          {() => (
            <FormField label="Person">
              <Select onChange={(event) => setUserId(event.target.value)} value={chosen ? userId : ''}>
                <option value="">Choose somebody…</option>
                {candidates.map((person) => (
                  <option key={person.userId} value={person.userId}>
                    {`${person.displayName} · ${person.email}`}
                  </option>
                ))}
              </Select>
            </FormField>
          )}
        </QueryState>
        <FormError>{error}</FormError>
        <FormActions>
          <button
            className="admin-button admin-button-secondary"
            disabled={addMember.isPending}
            onClick={onClose}
            type="button"
          >
            Cancel
          </button>
          <button
            className="admin-button admin-button-primary"
            disabled={!chosen || addMember.isPending}
            onClick={() => void add()}
            type="button"
          >
            {addMember.isPending ? 'Adding…' : 'Add to team'}
          </button>
        </FormActions>
      </div>
    </Dialog>
  )
}
