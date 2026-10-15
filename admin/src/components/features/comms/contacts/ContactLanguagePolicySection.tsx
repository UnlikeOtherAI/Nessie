import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { ApiClientError } from '@nessie/client-core'
import type { CommsContactDetail, CommsContactLanguagePolicy } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'

import { useAutosave } from '../../../../hooks/useAutosave'
import { useUpdateContactLanguagePolicy } from '../../../../facades/comms/translation'
import { commsContactKeys } from '../../../../facades/comms-contacts/keys'
import { Checkbox } from '../../../primitives/Checkbox'
import { Select } from '../../../shared/FormControls'
import { SaveStatus } from '../../../shared/SaveStatus'
import { LanguagePicker, languageName } from '../LanguagePicker'

type Contact = Extract<CommsContactDetail, { status: 'ready' }>['contact']
type Policy = Omit<CommsContactLanguagePolicy, 'revision'>

const samePolicy = (left: Policy, right: Policy) =>
  left.handling === right.handling && left.preferredLanguage === right.preferredLanguage
  && left.languages.length === right.languages.length
  && left.languages.every((language, index) => language === right.languages[index])

const Row = ({ children, label, labelId }: { children: ReactNode; label: string; labelId?: string }) => (
  <div className="grid min-w-0 gap-2 sm:grid-cols-[7rem_minmax(0,1fr)] sm:items-baseline">
    <span className="text-sm font-medium text-[color:var(--tx)]" id={labelId}>{label}</span>
    {children}
  </div>
)

/**
 * A client's languages on their contact page
 * (docs/plans/2026-10-15-clients-ui-simplification.md §4): what they speak,
 * which of those replies go out in once there is a choice, and whether only
 * people who share one may handle them. Every change saves the whole policy
 * with the revision the section last saw (`useAutosave`); a refusal because
 * someone else changed it shows their values and says so on the one status
 * line.
 */
export const ContactLanguagePolicySection = ({ contact, standing }: {
  contact: Contact
  standing?: string
}) => {
  const { t, i18n } = useTranslation('comms')
  const id = useId()
  const update = useUpdateContactLanguagePolicy(contact.id)
  const cache = useQueryClient()
  const live = contact.languagePolicy
  // What the person last chose, shown until the contact read says the same.
  const [chosen, setChosen] = useState<Policy | null>(null)
  const refused = useRef<Policy | null>(null)
  const revision = useRef(live.revision)
  const autosave = useAutosave<Policy>(async (policy) => {
    const saved = await update.mutateAsync({ ...policy, revision: revision.current })
    revision.current = saved.revision
  }, (policy, error) => {
    setChosen(null)
    refused.current = policy
    if (error instanceof ApiClientError && error.status === 409) {
      void cache.invalidateQueries({ queryKey: commsContactKeys.detail(contact.id) })
    }
  })
  useEffect(() => {
    if (!chosen) revision.current = live.revision
    else if (samePolicy(chosen, live)) setChosen(null)
  }, [chosen, live])

  const policy: Policy = chosen ?? live
  const change = (next: Partial<Policy>) => {
    const merged = { ...policy, ...next }
    setChosen(merged)
    autosave.save(merged)
  }
  const status = autosave.error instanceof ApiClientError ? autosave.error.status : 0
  // Someone else's change, or a permission that went away, is not fixed by trying again.
  const refusal = status === 409 ? t('translation.changedElsewhere')
    : status === 403 ? t('translation.clientPolicyPermissionChanged') : null
  const replyIn = policy.preferredLanguage ?? policy.languages[0] ?? ''
  return (
    <div className="grid max-w-2xl gap-3" title={contact.canAct ? undefined : standing}>
      <Row label={t('translation.speaks')}>
        <LanguagePicker disabled={!contact.canAct} label={t('translation.clientLanguages')}
          onChange={(languages) => change({ languages,
            preferredLanguage: policy.preferredLanguage && languages.includes(policy.preferredLanguage)
              ? policy.preferredLanguage : null })}
          value={policy.languages} />
      </Row>
      {policy.languages.length > 1 ? (
        <Row label={t('translation.replyIn')} labelId={`${id}-reply-in`}>
          <div>
            <Select aria-labelledby={`${id}-reply-in`} disabled={!contact.canAct}
              onChange={(event) => change({ preferredLanguage: event.target.value })} size="compact" value={replyIn}>
              {policy.languages.map((language) => (
                <option key={language} value={language}>{languageName(language, i18n.language)}</option>
              ))}
            </Select>
          </div>
        </Row>
      ) : null}
      {policy.languages.length > 0 ? (
        <Checkbox checked={policy.handling === 'shared_language_required'} disabled={!contact.canAct}
          label={t('translation.sharedLanguageOnly')}
          onChange={(only) => change({ handling: only ? 'shared_language_required' : 'translation_allowed' })}
          target="touch" />
      ) : null}
      <SaveStatus error={refusal}
        onRetry={refusal ? undefined : () => { if (refused.current) change(refused.current) }}
        state={autosave.state} />
    </div>
  )
}
