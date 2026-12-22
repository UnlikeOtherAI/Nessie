import type { AgentListingDetail, AgentListingItemSummary } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'
import type { AdminItem } from '../../../lib/native-admin-presentation'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { useStoreDates } from '../../../components/features/agent-store/agent-store-dates'
import { listingDetailTrust } from '../../../components/features/agent-store/agent-store-view'
import {
  comesWithRows, groupItems, learnedSection, listingAboutCopy, listingItemCopy,
  LEARNED_SECTIONS, type ListingGroup,
} from '../../../components/features/agent-store/listing-view'
import { findingSentenceKey } from '../../../components/features/agent-store/publish/publish-view'
import { modelTierName } from '../../../components/features/model-tiers/tier-copy'

type OpenContent = (focus: { group: ListingGroup } | { item: string }) => void

export function useListingReader(listing: AgentListingDetail, show: OpenContent) {
  const { t } = useTranslation('agentStore')
  const { t: tiersT } = useTranslation('modelTiers')
  const open = useOpenRoute()
  const dates = useStoreDates()
  const { needs, checks, modelHint: hint } = listing
  const trust = {
    reviewed: t('trust.reviewedFull'), pending: t('trust.pendingFull'), none: t('trust.notListed'),
    organization: t('trust.organization'), team: t('trust.team'),
  }
  const header: AdminItem[] = [
    { id: 'listing', kind: 'row', avatar: true, label: listing.name,
      detail: [listing.role, listing.description || listing.summary].filter(Boolean).join('\n') },
    { id: 'trust', kind: 'row', label: trust[listingDetailTrust(listing)] },
  ]

  function about(): AdminItem[] {
    const { rowLabel, appState } = listingAboutCopy(t)
    const items: AdminItem[] = [{ id: 'includes', kind: 'row', label: t('listing.comesWith') }]
    for (const row of comesWithRows(listing.counts)) {
      const detail = row.kind === 'instructions' ? t('listing.comesInstructionsHelp')
        : row.kind === 'schedules' ? t('listing.comesSchedulesHelp') : undefined
      items.push({ id: row.kind, kind: 'row', label: rowLabel[row.kind], detail,
        meta: row.count == null ? undefined : String(row.count), run: () => show({ group: row.group }) })
    }
    if (listing.worksWithTeam) items.push({ id: 'team', kind: 'notice', label: t('listing.worksWithTeam') })
    items.push({ id: 'needs', kind: 'row', label: t('listing.asksFor'),
      detail: needs.apps.length || needs.grants.length ? undefined : t('listing.asksNothing') })
    for (const app of needs.apps) items.push({
      id: 'app-' + app.catalogueKey, kind: 'row', label: app.name, detail: appState[app.state],
      run: app.appSlug ? () => void open('/admin/apps/' + app.appSlug) : undefined,
    })
    for (const grant of needs.grants) items.push({ id: 'grant-' + grant, kind: 'row', label: t(`grant.${grant}`) })
    if (needs.grants.length) items.push({ id: 'grants', kind: 'notice', label: t('listing.grantsHelp') })
    if (hint) items.push({ id: 'model', kind: 'row', label: t('listing.model'), detail: hint.tier
      ? t('listing.modelHintTier', { model: hint.displayName, tier: modelTierName(hint.tier, tiersT) })
      : t('listing.modelHint', { model: hint.displayName }) })
    return items
  }

  function inside<T extends AgentListingItemSummary>(entries: readonly T[], group: string | null,
    mark?: (entry: T) => string | undefined): AdminItem[] {
    const { groupLabel, sectionLabel, detail } = listingItemCopy(t)
    const groups = groupItems(entries).sort((a, b) => Number(b.group === group) - Number(a.group === group))
    const items: AdminItem[] = []
    const entryRow = (entry: T) => items.push({ kind: 'row', id: entry.id, label: entry.title,
      detail: detail(entry) ?? undefined, meta: mark?.(entry), run: () => show({ item: entry.id }) })
    for (const batch of groups) {
      items.push({ id: 'group-' + batch.group, kind: 'row', label: groupLabel[batch.group] })
      if (batch.group === 'learned') {
        for (const section of LEARNED_SECTIONS) {
          const rows = batch.items.filter(entry => learnedSection(entry) === section)
          if (!rows.length) continue
          items.push({ id: 'section-' + section, kind: 'row', label: sectionLabel[section] })
          rows.forEach(entryRow)
        }
      } else batch.items.forEach(entryRow)
    }
    return items
  }

  function checkItems(): AdminItem[] {
    const items: AdminItem[] = [{
      id: 'checks', kind: 'row', label: checks.checkedAt
        ? t('listing.checkedOn', { date: dates.date(checks.checkedAt) }) : t('listing.notChecked'),
      detail: [t('listing.checkHidden'), t('listing.checkSecrets'), t('listing.checkLinks'),
        t('listing.checkNames'), t('listing.checkInstaller'), t('listing.checkIntent')].join('\n'),
    }, {
      id: 'review', kind: 'row', label: checks.reviewedAt
        ? t('listing.reviewedOn', { date: dates.date(checks.reviewedAt) })
        : t(listing.audience === 'team' ? 'listing.notReviewedTeam' : 'listing.notReviewedOrganization'),
    }]
    if (checks.kept.length) items.push({ id: 'kept', kind: 'row',
      label: t('listing.kept', { count: checks.kept.length }) })
    checks.kept.forEach((entry, index) => items.push({ id: 'kept-' + index, kind: 'row', label: entry.itemTitle,
      detail: t(`finding.${findingSentenceKey(entry.detector, 'reader')}`), run: () => show({ item: entry.itemId }) }))
    items.push({ id: 'limits', kind: 'notice', tone: 'warning', label: t('listing.notGuarantee') },
      { id: 'instructions', kind: 'row', label: t('listing.readInstructions'),
        run: () => show({ group: 'instructions' }) })
    return items
  }
  return { header, about, inside, checkItems }
}
