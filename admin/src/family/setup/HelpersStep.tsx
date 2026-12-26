import { ApiClientError } from '@nessie/client-core'
import { FamButton } from '@nessie/family-ui'
import type { NessieRecruitSummary } from '@nessie/schemas'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Switch } from '../../components/primitives/Switch'
import { useHireNessieRecruit, useNessieRecruits } from '../../facades/recruits/hooks'
import { readKeptFamilySignUpAnswers } from '../../lib/family-sign-up'
import { HelperAccess } from '../helpers/HelperAccess'
import { HelperCard } from '../helpers/HelperCard'
import { helperAccessLabel } from '../helpers/helper-access'
import { helperAudienceLabel, helperCopy, helperPortraitOf, isFamilyRecruitKey, type FamilyRecruitKey } from '../helpers/helper-copy'
import { FamilyCard, HelperPortrait } from '../shell'
import type { SetupFrameProps } from './FamilySetupPage'
import { SetupStepFrame } from './SetupStepFrame'
import { accessToGrant, initialAccessChoice, suggestedHelpers } from './steps'

type Offer = { key: FamilyRecruitKey; recruit: NessieRecruitSummary }

/**
 * Your family's helpers (mockups/e-onboarding.html, "Pick your first helpers"),
 * for the parent who made the family: the helpers suggested by what they told
 * the family website, each with what it will be able to do. Add hires it
 * through the shelf's own hire (`POST /api/v1/agents/recruits/:key/hire`) and grants
 * exactly the access the parent left switched on. Using the web (`browser`)
 * starts switched off, and a parent can allow it later on the helper's card.
 */
export const HelpersStep = ({ frame }: { frame: SetupFrameProps }) => {
  const { t } = useTranslation('family-setup')
  const [kept] = useState(() => readKeptFamilySignUpAnswers())
  const recruits = useNessieRecruits()
  const suggested = suggestedHelpers(kept?.help ?? null)
  const offers = suggested.flatMap((key): Offer[] => {
    const recruit = recruits.data?.recruits.find((entry) => entry.key === key)
    return recruit && isFamilyRecruitKey(recruit.key) && !recruit.hireAccessRequired ? [{ key, recruit }] : []
  })
  return (
    <SetupStepFrame {...frame} lede={kept?.help.length ? t('helpers.lede') : t('helpers.ledeNoAnswers')}
      title={t('helpers.title')}>
      {recruits.isPending ? <p className="fsetup-note" role="status">{t('helpers.loading')}</p> : null}
      {recruits.isError ? (
        <p className="fsetup-error" role="alert">
          {t('helpers.loadFailed')}{' '}
          <button className="fsetup-link" onClick={() => void recruits.refetch()} type="button">{t('retry')}</button>
        </p>
      ) : null}
      {recruits.isSuccess && offers.length === 0 ? (
        <FamilyCard><p className="fsetup-note">{t('helpers.none')}</p></FamilyCard>
      ) : null}
      {offers.length > 0 ? (
        <ul className="family-helper-grid fsetup-helpers" aria-label={t('helpers.title')}>
          {offers.map((offer) => <SuggestedHelper key={offer.key} offer={offer} />)}
        </ul>
      ) : null}
      <p className="fsetup-note">{t('helpers.more')}</p>
    </SetupStepFrame>
  )
}

const SuggestedHelper = ({ offer }: { offer: Offer }) => {
  const { t } = useTranslation('family-setup')
  const { t: helpersT } = useTranslation('family-helpers')
  const { t: shellT } = useTranslation('family-shell')
  const hire = useHireNessieRecruit()
  const [error, setError] = useState<string | null>(null)
  const { key, recruit } = offer
  const name = shellT(`helpers.${helperPortraitOf(key)}`)
  const copy = helperCopy(key, helpersT)
  // What each switch starts as: on for whatever the parent may allow, except using the web.
  const [allowed, setAllowed] = useState<Record<string, boolean>>(() => initialAccessChoice(recruit.access))
  const browser = recruit.access.find((entry) => entry.access === 'browser')

  const add = () => {
    setError(null)
    hire.mutate({ access: accessToGrant(recruit.access, allowed), key }, {
      onError: (cause) => {
        const code = cause instanceof ApiClientError ? cause.code : undefined
        setError(code === 'RECRUIT_NAME_TAKEN' ? t('helpers.nameTaken', { name }) : t('helpers.addFailed', { name }))
      },
    })
  }

  const added = Boolean(recruit.hiredAgentId) || hire.isSuccess
  const action = added ? <span className="fsetup-connected">{t('helpers.added', { name })}</span>
    : !recruit.available ? <span className="fsetup-note">{t('helpers.notReady')}</span>
      : !recruit.canHire ? null : (
        <FamButton aria-label={t('helpers.addNamed', { name })} data-testid={`family-setup-add-${key}`}
          disabled={hire.isPending} onClick={add} size="compact">
          {hire.isPending ? t('helpers.adding') : t('helpers.add')}
        </FamButton>
      )

  return (
    <HelperCard
      about={copy.about}
      action={action}
      chip={helperAudienceLabel(recruit, helpersT)}
      extra={recruit.hiredAgentId ? <HelperAccess agentId={recruit.hiredAgentId} name={name} />
        : recruit.access.length > 0 ? (
        <div className="family-helper-access" data-testid={`family-setup-access-${key}`}>
          <p className="family-helper-access-heading">{t('helpers.willBeAble', { name })}</p>
          <ul className="family-helper-access-list">
            {recruit.access.map((entry) => {
              const label = helperAccessLabel(entry.access, helpersT)
              return (
                <li className="family-helper-access-row" data-access={entry.access}
                  data-allowed={String(entry.canGrant && allowed[entry.access] === true)} key={entry.access}>
                  <span className="family-helper-access-words"><span>{label}</span></span>
                  {entry.canGrant ? (
                    <Switch checked={allowed[entry.access] === true} disabled={hire.isPending || added} label={label}
                      onChange={(on) => setAllowed((current) => ({ ...current, [entry.access]: on }))} />
                  ) : null}
                </li>
              )
            })}
          </ul>
          {browser ? <p className="family-helper-note">{t('helpers.browserLater', { name })}</p> : null}
          {error ? <p className="fsetup-error" role="alert">{error}</p> : null}
        </div>
      ) : error ? <p className="fsetup-error" role="alert">{error}</p> : null}
      job={copy.job}
      name={name}
      portrait={<HelperPortrait helper={helperPortraitOf(key)} label={name} size={52} />}
      testId={`family-setup-helper-${key}`}
    />
  )
}
