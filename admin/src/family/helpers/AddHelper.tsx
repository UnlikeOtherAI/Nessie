import { ApiClientError } from '@nessie/client-core'
import type { NessieRecruitSummary } from '@nessie/schemas'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { useHireNessieRecruit, useNessieRecruits } from '../../facades/recruits/hooks'
import { useToasts } from '../../providers/ToastProvider'
import { FamilyButton, FamilyEmptyState, HelperPortrait } from '../shell'
import { HelperCard } from './HelperCard'
import { helperAudienceLabel, helperCopy, helperPortraitOf, isFamilyRecruitKey, type FamilyRecruitKey } from './helper-copy'

/**
 * Add a helper: the store in the family look. It lists the helpers Nessie
 * provides that this family has not added yet, from the same shelf and hire
 * the work Agent Store uses (`/api/recruits`), which answers for the family's
 * interface. Only a parent sees Add; the server's hire makes an ordinary
 * shared helper of the family, owned by the parent who pressed it.
 */
export const AddHelper = ({ onAdded, parent }: { onAdded: () => void; parent: boolean }) => {
  const { t } = useTranslation('family-helpers')
  const { t: shellT } = useTranslation('family-shell')
  const recruits = useNessieRecruits()
  const hire = useHireNessieRecruit()
  const { pushToast } = useToasts()
  const [error, setError] = useState<string | null>(null)
  const [adding, setAdding] = useState<FamilyRecruitKey | null>(null)

  if (recruits.isPending) return <p className="family-helpers-status" role="status">{t('storeLoading')}</p>
  if (recruits.isError) {
    return (
      <FamilyEmptyState
        action={<FamilyButton onClick={() => void recruits.refetch()} tone="quiet">{t('retry')}</FamilyButton>}
        body={t('storeError')}
      />
    )
  }

  const shelf = recruits.data.recruits.flatMap((recruit) =>
    isFamilyRecruitKey(recruit.key) && !recruit.hiredAgentId && !recruit.hireAccessRequired
      ? [{ key: recruit.key, recruit }] : [])
  if (shelf.length === 0) return <FamilyEmptyState body={t('store.allAdded')} />

  const add = (key: FamilyRecruitKey, name: string) => {
    setError(null)
    setAdding(key)
    hire.mutate(key, {
      onError: (cause) => {
        const code = cause instanceof ApiClientError ? cause.code : undefined
        setError(code === 'RECRUIT_NAME_TAKEN' ? t('store.nameTaken', { name }) : t('store.addFailed', { name }))
      },
      onSettled: () => setAdding(null),
      onSuccess: (result) => {
        pushToast({ body: t('store.added', { name: result.name }), title: result.name })
        onAdded()
      },
    })
  }

  const actionFor = (key: FamilyRecruitKey, recruit: NessieRecruitSummary, name: string) => {
    if (!recruit.available) return <span className="family-helper-note">{t('store.notReady')}</span>
    if (!parent || !recruit.canHire) return null
    return (
      <FamilyButton
        aria-label={t('store.addNamed', { name })}
        data-testid={`family-helper-add-${key}`}
        disabled={hire.isPending}
        onClick={() => add(key, name)}
      >
        {adding === key ? t('store.adding') : t('store.add')}
      </FamilyButton>
    )
  }

  return (
    <div className="family-helpers-store">
      {parent ? null : <p className="family-helper-note" data-testid="family-helpers-parents-only">
        {t('store.parentsOnly')}
      </p>}
      {error ? <p className="family-helpers-error" role="alert">{error}</p> : null}
      <ul className="family-helper-grid" aria-label={t('tabs.add')}>
        {shelf.map(({ key, recruit }) => {
          const name = shellT(`helpers.${helperPortraitOf(key)}`)
          const copy = helperCopy(key, t)
          return (
            <HelperCard
              about={copy.about}
              actions={actionFor(key, recruit, name)}
              chip={helperAudienceLabel(recruit, t)}
              job={copy.job}
              key={key}
              name={name}
              portrait={<HelperPortrait helper={helperPortraitOf(key)} label={name} size={72} />}
              testId={`family-helper-offer-${key}`}
            />
          )
        })}
      </ul>
    </div>
  )
}
