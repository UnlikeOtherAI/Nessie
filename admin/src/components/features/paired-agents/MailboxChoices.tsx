import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { isInvalidMailboxSelection, useAgentAccessMailboxChoices } from '../../../facades/agent-access/hooks'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { activeTeam } from '../../../lib/teams'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { Checkbox } from '../../primitives/Checkbox'
import { Notice } from '../../primitives/Notice'
import { QueryState } from '../../shared/QueryState'
import { mailboxProviderLabel } from './paired-agent-presentation'

/**
 * The mailboxes ticked for one decision in the team this session is in. A
 * token names one choice for one request in one team, so a different request
 * or a team switch starts again from nothing ticked rather than carrying a
 * token somewhere it means nothing.
 */
export const useMailboxSelection = (requestKey: string) => {
  const { me } = useAuthSession()
  const { t } = useTranslation('settings')
  const identity = `${requestKey}:${me?.context.teamId ?? ''}`
  const [state, setState] = useState<{ identity: string; tokens: string[] }>({ identity, tokens: [] })
  const tokens = state.identity === identity ? state.tokens : []
  const setTokens = useCallback((next: string[]) => setState({ identity, tokens: next }), [identity])
  const decisionError = (error: unknown) => {
    if (!isInvalidMailboxSelection(error)) return formErrorMessage(error, t('pairedAgents.decisionFailed'))
    // The list is refreshing. Discard refused choices even if that read fails.
    setTokens([])
    return t('pairedAgents.mail.chooseAgain')
  }
  return { mailboxes: tokens, setMailboxes: setTokens, decisionError }
}

/**
 * Which mailboxes a program may read in this team: every one the person may
 * read here, none ticked, each with its address and whether it is theirs or
 * the team's. Above the list, the two facts a person must know before
 * ticking any: the program reads without asking each time, and what it has
 * read stays with it.
 */
export function useMailboxChoices({ onSelectedChange, requestKey, selected }: {
  onSelectedChange: (next: string[]) => void; requestKey: string; selected: string[]
}, enabled = true) {
  const { t } = useTranslation('settings')
  const { me } = useAuthSession()
  const team = activeTeam(me)?.label ?? ''
  const choices = useAgentAccessMailboxChoices({
    enabled, requestKey, teamId: me?.context.teamId ?? null,
  })

  // A mailbox that is no longer offered cannot stay ticked.
  useEffect(() => {
    if (!enabled || !choices.data) return
    const offered = new Set(choices.data.map((choice) => choice.selectionToken))
    const kept = selected.filter((token) => offered.has(token))
    if (kept.length !== selected.length) onSelectedChange(kept)
  }, [enabled, choices.data, onSelectedChange, selected])

  return { t, team, choices }
}

export const MailboxChoices = ({ onSelectedChange, requestKey, selected }: {
  onSelectedChange: (next: string[]) => void
  requestKey: string
  selected: string[]
}) => {
  const { t, team, choices } = useMailboxChoices({ onSelectedChange, requestKey, selected })
  return (
    <fieldset className="grid gap-2 rounded-md border border-[var(--bd)] p-3" data-testid="mailbox-choices">
      <legend className="px-1 text-sm font-medium text-[color:var(--tx)]">
        {t('pairedAgents.mail.chooseTitle', { team })}
      </legend>
      <Notice data-testid="mailbox-choices-warning" size="sm" tone="warning">
        {t('pairedAgents.mail.automatic')} {t('pairedAgents.mail.retention')}
      </Notice>
      <QueryState
        className="py-3"
        emptyLabel={t('pairedAgents.mail.noneToChoose', { team })}
        errorLabel={t('pairedAgents.mail.loadFailed')}
        isEmpty={(choices.data?.length ?? 0) === 0}
        loadingLabel={t('pairedAgents.mail.loading')}
        query={choices}
      >
        {() => (
          <div className="grid gap-2">
            {choices.data?.map((choice) => (
              <Checkbox
                checked={selected.includes(choice.selectionToken)}
                description={[
                  mailboxProviderLabel(choice.source, t),
                  choice.address !== choice.label ? choice.address : null,
                  t(choice.scope === 'personal' ? 'pairedAgents.mail.personal' : 'pairedAgents.mail.shared'),
                ].filter(Boolean).join(' · ')}
                key={choice.selectionToken}
                label={choice.label}
                onChange={(checked) => onSelectedChange(checked
                  ? [...selected, choice.selectionToken]
                  : selected.filter((token) => token !== choice.selectionToken))}
              />
            ))}
          </div>
        )}
      </QueryState>
      <p className="text-xs text-[color:var(--tx3)]">{t('pairedAgents.mail.later')}</p>
      <p className="text-xs text-[color:var(--tx3)]">{t('pairedAgents.mail.clientsHistory')}</p>
    </fieldset>
  )
}
