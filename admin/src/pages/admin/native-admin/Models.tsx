import { MODEL_RESIDENCIES, MODEL_RESIDENCY_SURCHARGE_PERCENT } from '@nessie/schemas'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { AdminItem, AdminPublisher, AdminSheet } from '../../../lib/native-admin-presentation'
import { openExternalUrl } from '../../../lib/open-external-url'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { useAdministratorContact } from '../../../components/shared/AdministratorContact'
import {
  decidedBySentence, inForceSentence, ownComputersSentence, placeAvailable, placeDescription, regionPercent,
  requireDetail, surchargeOf, teamChoiceOf, teamOwnComputersSentence,
} from '../../../components/features/inference-models/home/models-home-model'
import { useModelsTab } from '../../../components/features/inference-models/home/ModelsTabs'
import { useModelsPolicy } from '../../../components/features/inference-models/home/useModelsPolicy'
import { usePolicyChanges } from '../../../components/features/inference-models/home/usePolicyChanges'
import { MODELS_GUIDE_HREF, residencyName, residencyPriceTag } from '../../../components/features/model-tiers/tier-copy'
import { AdminContent } from './AdminContent'
import { DeviceAudio } from './DeviceAudio'
import { useLevelRows } from './ModelAccess'

export default function Models({ publish }: AdminPublisher) {
  const { t } = useTranslation('aiModels')
  const { t: pages } = useTranslation('operations')
  const [tab, select] = useModelsTab()
  const title = pages('adminPages.models')
  const tabs: AdminItem = { kind: 'tabs', id: 'tabs', label: t('tabs.label'), selected: tab,
    choices: (['models', 'audio'] as const).map(id => ({ id, label: t(`tabs.${id}`), run: () => select(id) })) }
  return tab === 'audio' ? <DeviceAudio title={title} tabs={tabs} publish={publish} />
    : <ModelPolicy title={title} tabs={tabs} publish={publish} />
}

function ModelPolicy({ title, tabs, publish }: AdminPublisher & { title: string; tabs: AdminItem }) {
  const { t } = useTranslation('aiModels')
  const { t: pages } = useTranslation('operations')
  const { t: common } = useTranslation('common')
  const { t: tiers } = useTranslation('modelTiers')
  const open = useOpenRoute()
  const [help, explain] = useState(false)
  const policy = useModelsPolicy()
  const { data, message, saving } = policy
  const { canManage, contacts, team, residency, levels, ownComputers, superUser } = data
  const {
    settings, pending, setPending, refusal, changeTeamPlace, changeOrganisationPlace, changeAccess, changeRequired,
  } = usePolicyChanges(policy)
  const levelRows = useLevelRows(data, changeAccess, saving)
  const contact = useAdministratorContact({ names: contacts })
  const items: AdminItem[] = [tabs,
    { id: 'intro', kind: 'notice', label: !team ? t('intro.organisation')
      : t(residency === null ? 'intro.reader' : 'intro.manager', { team: team.name }) },
    { id: 'help', kind: 'button', label: common('helpRail.show'), run: () => explain(true) }]
  if (!residency) items.push({ id: 'contact', kind: 'notice', label: pages('adminPages.modelsRefusal') + ' ' + contact })
  const read = residency ?? levels
  if (read?.state === 'loading') items.push({ id: 'loading', kind: 'loading', label: t('rows.loading') })
  if (read?.state === 'failed') items.push({ id: 'loadError', kind: 'notice', tone: 'danger', label: read.message })
  if (saving) items.push({ id: 'saving', kind: 'loading', label: common('autosave.saving') })
  else if (refusal || message) items.push({ id: 'feedback', kind: 'notice',
    label: refusal || message!.text, tone: refusal ? 'danger' : message?.tone })

  if (settings) {
    const { organisation, team: own, canEdit } = settings
    const options = MODEL_RESIDENCIES.filter(id => placeAvailable(settings, id))
    const label = (id: typeof MODEL_RESIDENCIES[number]) => residencyName(id, tiers)
    const editableTeam = team && own && !organisation.required && canEdit.team
    if (canEdit.organisation || editableTeam) {
      items.push({ id: 'prices', kind: 'row', label: t('residency.title'),
        detail: t('residency.surchargeNote', { percent: regionPercent(settings) }) })
      for (const place of MODEL_RESIDENCIES) items.push({ id: place, kind: 'row', label: label(place),
        detail: placeDescription(settings, place, t, tiers),
        meta: residencyPriceTag(place, surchargeOf(settings), options.includes(place), tiers).text })
      if (superUser && options.length < MODEL_RESIDENCIES.length) items.push({
        id: 'plan', kind: 'button', label: t('residency.unavailableSetUp'), run: () => open('/admin/advanced/models'),
      })
    }
    if (canEdit.organisation) {
      items.push({ id: 'organisation', kind: 'select', selected: organisation.value,
        label: t(organisation.required ? 'residency.intro.organisationRequired' : 'residency.intro.organisation'),
        choices: MODEL_RESIDENCIES.filter(id => id === organisation.value || (!saving && options.includes(id)))
          .map(id => ({ id, label: label(id), run: () => changeOrganisationPlace(id) })) })
      if (!organisation.chosen) items.push({ id: 'default', kind: 'notice', label: t('residency.notChosen') })
      items.push({ id: 'required', kind: 'switchRow', label: t('residency.require'), checked: organisation.required,
        detail: requireDetail(settings, t, tiers),
        run: saving ? undefined : () => changeRequired(!organisation.required) })
    }
    if (own && team) {
      const teamTitle = t('residency.teamTitle', { team: team.name })
      if (editableTeam) {
        const selected = teamChoiceOf(settings)
        items.push({ id: 'team', kind: 'select', label: teamTitle, selected,
          choices: (['follow', ...MODEL_RESIDENCIES] as const)
            .filter(id => id === selected || (!saving && (id === 'follow' || options.includes(id))))
            .map(id => ({ id, label: id === 'follow'
              ? t('residency.follow.name', { residency: label(organisation.value) }) : label(id),
            run: () => changeTeamPlace(id) })) })
      } else items.push({ id: 'effective', kind: 'row', label: teamTitle,
        detail: inForceSentence(own.effective, surchargeOf(settings)[own.effective], team, t, tiers)
          + ' ' + decidedBySentence(own.source, team, t) })
    }
  } else if (team && levels?.state === 'ready') items.push({ id: 'effective', kind: 'row',
    label: t('residency.title'), detail: inForceSentence(levels.residency, levels.surchargePercent, team, t, tiers)
      + ' ' + decidedBySentence(levels.residencySource, team, t) })
  items.push(...levelRows)
  if (canManage) {
    const { organisation, team: own } = ownComputers
    for (const level of ['organisation', 'team'] as const) {
      if (level === 'team' && (!team || organisation.standing !== 'allowed' || organisation.lockedForTeams)) continue
      const row = level === 'team' ? own : organisation
      if (!row) continue
      const label = level === 'team' ? t('rows.ownComputers.teamTitle', { team: team?.name })
        : t('rows.ownComputers.title')
      const detail = level === 'team' && team ? teamOwnComputersSentence(row, team, t) : ownComputersSentence(row, t)
      const id = 'computers-' + level
      if (row.standing === 'allowed') {
        items.push({ id, label, detail, kind: 'switchRow', checked: row.enabled, run: row.canEdit && !saving
          ? () => policy.onOwnComputersChange(level, !row.enabled) : undefined })
        if (level === 'organisation') items.push({ id: 'lock', kind: 'switchRow', checked: row.lockedForTeams,
          label: t('rows.ownComputers.lock'), run: row.canEdit && !saving
            ? () => policy.onOwnComputersLockChange(!row.lockedForTeams) : undefined })
      } else {
        items.push({ id, kind: 'row', label, detail })
        if (row.standing === 'unavailable') items.push({ id: 'retry-' + level, kind: 'button',
          label: common('retry'), run: () => policy.onRetryPolicy(level) })
      }
    }
  }

  let sheet: AdminSheet | undefined
  if (pending) {
    const close = () => setPending(null)
    sheet = { title: pending.copy.title, close, items: [
      ...pending.copy.lines.map((label, index) => ({ id: String(index), kind: 'notice' as const, label })),
      { id: 'confirm', kind: 'button', primary: true, label: pending.copy.confirmLabel,
        run: () => { close(); pending.run() } },
      { id: 'cancel', kind: 'button', label: t('residency.confirm.cancel'), run: close },
    ] }
  } else if (help) {
    const close = () => explain(false)
    const topics = ['whoDecides', 'residency', 'require', 'surcharge', 'differences', 'levels', 'access',
      'thinking', 'ownComputers', 'level', 'runsOn', 'ownModel'] as const
    sheet = { title, close, items: [
      ...topics.map(id => ({ id, kind: 'row' as const, label: t(`help.home.${id}`),
        detail: t(`help.home.${id}${['level', 'runsOn', 'ownModel'].includes(id) ? 'Meaning' : 'Text'}`,
          { percent: MODEL_RESIDENCY_SURCHARGE_PERCENT.us }) })),
      { id: 'guide', kind: 'button', label: common('helpRail.guide'), run: () => void openExternalUrl(MODELS_GUIDE_HREF) },
      { id: 'close', kind: 'button', label: common('close'), run: close },
    ] }
  }
  return <AdminContent title={title} items={items} publish={publish} sheet={sheet} />
}
