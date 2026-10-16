/**
 * The organisation surface's team checkboxes. Each one saves as it is
 * pressed, as the team surface's single switch does: the domain's whole team
 * list with that team added or taken away, and a refusal draws it back.
 *
 * A `fieldset`/`legend` because it is one question with several answers, and
 * `Checkbox` rather than `Switch` for the same reason — the admin's rule is
 * that a switch turns one thing on and a checkbox picks several out of many.
 * The bordered scroll box is the pattern `MemberDetailsDialog` already uses for
 * workspace access, so the two read as the same control.
 */

import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type {
  AutomaticMembershipRuleRecord,
  AutomaticMembershipTeamOption,
} from '@nessie/schemas'

import { Checkbox } from '../../primitives/Checkbox'
import { EmptyState } from '../../shared/EmptyState'

type Props = {
  domainId: string
  options: AutomaticMembershipTeamOption[]
  rules: AutomaticMembershipRuleRecord[]
  /** True while a save is in flight too: one list write at a time. */
  disabled: boolean
  /** Resolves false when the save was refused. */
  onSave: (teamIds: string[]) => Promise<boolean>
}

export const AutomaticMembershipTeamPicker = ({
  disabled,
  domainId,
  onSave,
  options,
  rules,
}: Props) => {
  const { t } = useTranslation('settings')
  const selectedFromServer = rules.map((rule) => rule.teamId)
  // Re-sync when the server's answer changes — after a save, or after another
  // administrator edits the same domain. Adjusting state during render against
  // a remembered key is React's documented shape for this; an effect would run
  // a frame late and needs a dependency the linter cannot check.
  const serverKey = `${domainId}:${[...selectedFromServer].sort().join(',')}`
  const [selection, setSelection] = useState({ ids: selectedFromServer, key: serverKey })
  if (selection.key !== serverKey) {
    setSelection({ ids: selectedFromServer, key: serverKey })
  }
  const selected = selection.ids

  const toggle = (teamId: string, checked: boolean) => {
    const next = checked ? [...selected, teamId] : selected.filter((id) => id !== teamId)
    setSelection({ ids: next, key: serverKey })
    void onSave(next).then((saved) => {
      if (!saved) setSelection({ ids: selectedFromServer, key: serverKey })
    })
  }

  if (options.length === 0) {
    return (
      <EmptyState title={t('automaticMembership.noTeamsYet')}>
        {t('automaticMembership.createTeamFirst')}
      </EmptyState>
    )
  }

  return (
    <div className="grid gap-3">
      <fieldset className="grid gap-2" disabled={disabled}>
        <legend className="text-xs uppercase tracking-wide text-[color:var(--tx3)]">
          {t('automaticMembership.teamsToAddPeople')}
        </legend>
        {/* No second frame: the domain card is already a bordered box, and
            docs/standards/design-system.md forbids nesting one inside another.
            Depth here is spacing and a divider, not another border. */}
        <div className="max-h-64 overflow-y-auto border-t border-[color:var(--border)] pt-3">
          <div className="grid gap-2">
            {options.map((team) => (
              <Checkbox
                checked={selected.includes(team.id)}
                disabled={disabled}
                key={team.id}
                label={team.name ?? t('team.teamNameUnavailable')}
                onChange={(checked) => toggle(team.id, checked)}
              />
            ))}
          </div>
        </div>
      </fieldset>
    </div>
  )
}
