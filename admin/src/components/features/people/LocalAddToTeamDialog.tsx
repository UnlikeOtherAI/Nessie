import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'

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
 * organisation joins one of its teams (`POST /api/v1/identity/teams/:teamId/members`, the
 * owner's). Removing somebody from a team or changing a team role has no local
 * route, so this is the one team change a local roster offers.
 */
export function useLocalTeamAddition(team: { id: string; name: string }, open: boolean, onClose: () => void) {
  const { t } = useTranslation('settings')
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
      pushToast(memberAddedToast(chosen.displayName, team.name, t))
      onClose()
    } catch (caught) {
      // Somebody already in the team is the server's own sentence (a 409 that
      // also refreshes the list); anything else keeps the general one.
      setError(formErrorMessage(caught, t('people.addToTeamFailed')))
    }
  }

  return { t, people, addMember, userId, setUserId, error, candidates, chosen, add }
}

export const LocalAddToTeamDialog = ({
  onClose,
  open,
  team,
}: {
  onClose: () => void
  open: boolean
  team: { id: string; name: string }
}) => {
  const { t, people, addMember, userId, setUserId, error, candidates, chosen, add } = useLocalTeamAddition(
    team, open, onClose,
  )
  return (
    <Dialog
      description={t('people.addToTeamDescription', { value: team.name })}
      dismissDisabled={addMember.isPending}
      onClose={onClose}
      open={open}
      title={t('people.addToTeam')}
    >
      <div className="grid gap-3">
        <QueryState
          emptyLabel={t('people.everyoneAlreadyInTeam', { value: team.name })}
          errorLabel={t('people.peopleLoadFailed')}
          isEmpty={candidates.length === 0}
          loadingLabel={t('people.loadingPeople')}
          query={people.query}
        >
          {() => (
            <FormField label={t('people.person')}>
              <Select onChange={(event) => setUserId(event.target.value)} value={chosen ? userId : ''}>
                <option value="">{t('people.chooseSomebody')}</option>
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
            {t('people.cancel')}
          </button>
          <button
            className="admin-button admin-button-primary"
            disabled={!chosen || addMember.isPending}
            onClick={() => void add()}
            type="button"
          >
            {addMember.isPending ? t('people.adding') : t('people.addToTeam')}
          </button>
        </FormActions>
      </div>
    </Dialog>
  )
}
