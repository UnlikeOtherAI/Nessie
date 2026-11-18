import type { ModelResidency } from '@nessie/schemas'
import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { Icon, type IconName } from '../../../primitives/icons'
import { Notice } from '../../../primitives/Notice'
import { Skeleton } from '../../../primitives/Skeleton'
import { AdministratorContact } from '../../../shared/AdministratorContact'
import { ConfirmDialog } from '../../../shared/ConfirmDialog'
import { HelpRailLayout, useHelpRail } from '../../../shared/HelpRail'
import { PageArrival } from '../../../shared/PageArrival'
import { ScreenHeader } from '../../../shared/ScreenHeader'
import { accessChangeNeedsConfirm, leavesNoLevel, type AccessChange } from './level-access-model'
import { LevelsSection } from './LevelsSection'
import { ModelsHelpRail } from './ModelsHelpRail'
import { ModelsTabs } from './ModelsTabs'
import { placeInForce, type ModelsHomeData, type ModelsLevel, type PlaceChoice } from './models-home-model'
import { OwnComputersRows } from './OwnComputersRows'
import { OrganisationPlaceSection, ReaderPlaceSection, TeamPlaceSection } from './PlaceSections'
import {
  accessNoneConfirm,
  organisationPlaceConfirm,
  requireConfirm,
  teamPlaceConfirm,
  type ConfirmCopy,
} from './residency-confirm'

export type ModelsHomeProps = {
  data: ModelsHomeData
  /** Open or closed to start; absent, the page's remembered choice, else open on a wide screen. */
  initialHelpOpen?: boolean
  /** What the last action said — a save, a refusal — above the sections. */
  notice?: ReactNode
  /** One level's access, once anything it moves has been confirmed. */
  onAccessChange: (change: AccessChange) => void
  onRetryPolicy?: (level: ModelsLevel) => void
  onOwnComputersChange: (level: ModelsLevel, enabled: boolean) => void
  /** The organisation's: teams may not set their own. */
  onOwnComputersLockChange: (locked: boolean) => void
  /** A place for the organisation, or a team's own (null: follow the organisation), once confirmed. */
  onPlaceChange: (level: ModelsLevel, value: ModelResidency | null) => void
  /** The organisation's switch, once anything it moves has been confirmed. */
  onRequireChange: (required: boolean) => void
}

/** The thing's own mark, in the title row. */
export const PageIcon = ({ name }: { name: IconName }) => (
  <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-[color:var(--overlay-weak)] text-[color:var(--tx2)]">
    <Icon name={name} size="md" />
  </span>
)

type Pending = { copy: ConfirmCopy; run: () => void }

/**
 * Admin › AI models: one screen for everybody. Top to bottom as the decision
 * goes: the organisation's place and whether every team must use it; where
 * the working team runs; then the levels people choose from and who can
 * choose each. An owner or admin of the organisation changes all of it, a
 * team's own owner or admin the team's part while the organisation allows
 * it, and anybody else reads what applies and whom to ask. Every change that
 * moves agents asks first and says exactly what moves. The models themselves
 * are the instance operator's; the help rail explains the rest.
 */
export const ModelsHome = ({
  data,
  initialHelpOpen,
  notice,
  onAccessChange,
  onOwnComputersChange,
  onRetryPolicy,
  onOwnComputersLockChange,
  onPlaceChange,
  onRequireChange,
}: ModelsHomeProps) => {
  const { t } = useTranslation('aiModels')
  const { t: tiersT } = useTranslation('modelTiers')
  const { t: pagesT } = useTranslation('operations')
  const help = useHelpRail('admin-models', initialHelpOpen)
  const [pending, setPending] = useState<Pending | null>(null)
  // A refusal the page can say before asking the server: the last open level.
  const [refusal, setRefusal] = useState<string | null>(null)
  const { canManage, levels, residency, superUser, team } = data
  const settings = residency?.state === 'ready' ? residency.settings : null
  const reader = residency === null
  const subtitle = !team
    ? t('intro.organisation')
    : t(reader ? 'intro.reader' : 'intro.manager', { team: team.name })

  const ask = (copy: ConfirmCopy | null, run: () => void) => {
    setRefusal(null)
    if (copy) setPending({ copy, run })
    else run()
  }
  const changeOrganisationPlace = (to: ModelResidency) => {
    if (!settings || to === settings.organisation.value) return
    ask(organisationPlaceConfirm(settings, to, t, tiersT), () => onPlaceChange('organisation', to))
  }
  const changeTeamPlace = (choice: PlaceChoice) => {
    if (!settings?.team || !team || choice === (settings.team.value ?? 'follow')) return
    // Following the organisation and choosing the place it is already in are different answers, both asked.
    ask(teamPlaceConfirm(settings, choice, team, t, tiersT), () => onPlaceChange('team', choice === 'follow' ? null : choice))
  }
  const changeRequired = (required: boolean) => {
    if (!settings) return
    ask(requireConfirm(settings, required, t, tiersT), () => onRequireChange(required))
  }
  const changeAccess = (change: AccessChange) => {
    if (!settings) return
    if (change.access === 'no_one' && leavesNoLevel(settings, change)) {
      setRefusal(t('levels.access.lastLevel'))
      return
    }
    ask(accessChangeNeedsConfirm(settings, change) ? accessNoneConfirm(settings, change, team, t, tiersT) : null,
      () => onAccessChange(change))
  }

  // The levels a manager sees are the team's place's own ladder; a reader's are what they are offered.
  const levelsView = settings ? (
    <LevelsSection
      access={{ kind: 'manage', onChange: changeAccess, settings }}
      ladder={settings.ladders[placeInForce(settings)]}
      referenceCredits={settings.referenceCredits}
      residency={placeInForce(settings)}
      team={team}
    />
  ) : levels?.state === 'ready' ? (
    <LevelsSection
      access={{ kind: 'read', offers: levels.offers }}
      ladder={levels.offers}
      referenceCredits={levels.referenceCredits}
      residency={levels.residency}
      team={team}
    />
  ) : levels?.state === 'failed' ? (
    <Notice role="alert" size="sm" tone="danger">{levels.message}</Notice>
  ) : levels ? <Skeleton label={t('rows.loading')} variant="list" /> : null

  return (
    <HelpRailLayout
      onClose={() => help.setOpen(false)} onOpen={() => help.setOpen(true)}
      open={help.open} rail={<ModelsHelpRail onClose={() => help.setOpen(false)} />} wide={help.wide}
    >
      <ScreenHeader subtitle={subtitle} title={pagesT('adminPages.models')} />
      <div className="admin-page-body admin-content-page-body min-h-0 flex-1 overflow-y-auto px-0 py-5">
        <PageArrival>
          <div className="admin-content-page-stack grid min-w-0 grid-cols-1 content-start gap-6">
            <ModelsTabs />
            {reader ? <AdministratorContact names={data.contacts} what={pagesT('adminPages.modelsRefusal')} /> : null}
            {refusal ? <Notice role="alert" size="sm" tone="danger">{refusal}</Notice> : notice}

            {residency?.state === 'loading' ? <Skeleton label={t('rows.loading')} variant="list" /> : null}
            {residency?.state === 'failed' ? <Notice role="alert" size="sm" tone="danger">{residency.message}</Notice> : null}
            {settings?.canEdit.organisation ? (
              <OrganisationPlaceSection
                onChange={changeOrganisationPlace}
                onRequireChange={changeRequired}
                settings={settings}
                superUser={superUser}
              />
            ) : null}
            {settings && team ? (
              <TeamPlaceSection
                canManage={settings.canEdit.organisation}
                onChange={changeTeamPlace}
                settings={settings}
                superUser={superUser}
                team={team}
              />
            ) : null}
            {reader && team && levels?.state === 'ready' ? (
              <ReaderPlaceSection
                percent={levels.surchargePercent}
                residency={levels.residency}
                source={levels.residencySource}
                team={team}
              />
            ) : null}

            {residency?.state === 'loading' ? null : levelsView}

            {canManage ? (
              <OwnComputersRows
                onRetry={onRetryPolicy}
                onChange={onOwnComputersChange}
                onLockChange={onOwnComputersLockChange}
                ownComputers={data.ownComputers}
                team={team}
              />
            ) : null}
          </div>
        </PageArrival>
      </div>
      <ConfirmDialog
        body={(
          <ul className="grid list-disc gap-1.5 pl-5" data-testid="models-confirm-lines">
            {pending?.copy.lines.map((line) => <li key={line}>{line}</li>)}
          </ul>
        )}
        cancelLabel={t('residency.confirm.cancel')}
        confirmLabel={pending?.copy.confirmLabel ?? ''}
        onCancel={() => setPending(null)}
        onConfirm={() => {
          pending?.run()
          setPending(null)
        }}
        open={pending !== null}
        stackActionsOnPhone
        title={pending?.copy.title ?? ''}
      />
    </HelpRailLayout>
  )
}
