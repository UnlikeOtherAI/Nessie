import { ApiClientError } from '@nessie/client-core'
import type { NessieRecruitSummary } from '@nessie/schemas'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { ConfirmDialog } from '../../components/shared/ConfirmDialog'
import { useHireNessieRecruit, useNessieRecruits } from '../../facades/recruits/hooks'
import { useToasts } from '../../providers/ToastProvider'
import { FamilyButton, FamilyEmptyState, HelperPortrait } from '../shell'
import { HelperCard } from './HelperCard'
import { accessStartsAllowed, helperAccessLabel } from './helper-access'
import { helperAudienceLabel, helperCopy, helperPortraitOf, isFamilyRecruitKey, type FamilyRecruitKey } from './helper-copy'

type Offer = { key: FamilyRecruitKey; name: string; recruit: NessieRecruitSummary }

/**
 * Add a helper: the store in the family look. It lists the helpers Nessie
 * provides that this family has not added yet, from the same shelf and hire
 * the work Agent Store uses (`/api/v1/agents/recruits`), which answers for the family's
 * interface. A grown-up adds one; a child (a supervised member) does not. A
 * helper whose job needs more than talking lists what it will be able to do
 * before the press, and the press allows each thing the person may allow; a
 * parent can allow the rest later from the helper's card.
 */
export const AddHelper = ({ canAdd, onAdded }: { canAdd: boolean; onAdded: () => void }) => {
  const { t } = useTranslation('family-helpers')
  const { t: shellT } = useTranslation('family-shell')
  const recruits = useNessieRecruits()
  const hire = useHireNessieRecruit()
  const { pushToast } = useToasts()
  const [error, setError] = useState<string | null>(null)
  const [adding, setAdding] = useState<FamilyRecruitKey | null>(null)
  const [confirming, setConfirming] = useState<Offer | null>(null)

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

  const add = ({ key, name, recruit }: Offer) => {
    setError(null)
    setAdding(key)
    // What the list showed as allowed from the start, and nothing else.
    const access = recruit.access.flatMap((offer) => (accessStartsAllowed(offer) ? [offer.access] : []))
    hire.mutate({ access, key }, {
      onError: (cause) => {
        const code = cause instanceof ApiClientError ? cause.code : undefined
        setError(code === 'RECRUIT_NAME_TAKEN' ? t('store.nameTaken', { name }) : t('store.addFailed', { name }))
      },
      onSettled: () => { setAdding(null); setConfirming(null) },
      onSuccess: (result) => {
        pushToast({ body: t('store.added', { name: result.name }), title: result.name })
        onAdded()
      },
    })
  }

  const actionFor = (offer: Offer) => {
    if (!offer.recruit.available) return <span className="family-helper-note">{t('store.notReady')}</span>
    if (!canAdd || !offer.recruit.canHire) return null
    return (
      <FamilyButton
        aria-label={t('store.addNamed', { name: offer.name })}
        data-testid={`family-helper-add-${offer.key}`}
        disabled={hire.isPending}
        onClick={() => (offer.recruit.access.length > 0 ? setConfirming(offer) : add(offer))}
      >
        {adding === offer.key ? t('store.adding') : t('store.add')}
      </FamilyButton>
    )
  }

  const later = confirming?.recruit.access.some((offer) => !offer.canGrant) ?? false

  return (
    <div className="family-helpers-store">
      {canAdd ? null : <p className="family-helper-note" data-testid="family-helpers-parents-only">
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
              actions={actionFor({ key, name, recruit })}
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
      <ConfirmDialog
        body={confirming ? (
          <div className="family-helper-confirm" data-testid="family-helper-confirm">
            <p>{t('access.willBeAble', { name: confirming.name })}</p>
            <ul className="family-helper-access-list">
              {confirming.recruit.access.map((offer) => (
                <li className="family-helper-access-row" data-access={offer.access}
                  data-can-grant={String(offer.canGrant)} data-starts-allowed={String(accessStartsAllowed(offer))}
                  key={offer.access}>
                  <span className="family-helper-access-words">
                    <span>{helperAccessLabel(offer.access, t)}</span>
                    {offer.canGrant ? null
                      : <span className="family-helper-access-state">{t('access.parentLater')}</span>}
                    {offer.canGrant && !accessStartsAllowed(offer)
                      ? <span className="family-helper-access-state">{t('access.offToStart')}</span> : null}
                  </span>
                </li>
              ))}
            </ul>
            {later ? <p className="family-helper-note">{t('access.addWithoutRest', { name: confirming.name })}</p>
              : null}
          </div>
        ) : null}
        cancelLabel={t('access.cancel')}
        confirmLabel={confirming ? t('access.confirm', { name: confirming.name }) : ''}
        onCancel={() => setConfirming(null)}
        onConfirm={() => { if (confirming) add(confirming) }}
        open={confirming !== null}
        pending={hire.isPending}
        stackActionsOnPhone
        title={confirming ? t('access.title', { name: confirming.name }) : ''}
      />
    </div>
  )
}
