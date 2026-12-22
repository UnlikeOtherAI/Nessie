import type { AgentStoreAudience, AgentStoreInventory } from '@nessie/schemas'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation } from 'react-router-dom'
import { useAgentStoreInventory, useAgentStorePublication, useAgentStoreVersion } from '../../../facades/agent-store/publish-hooks'
import type { AdminItem, AdminPublisher } from '../../../lib/native-admin-presentation'
import { toggled } from '../../../components/features/agent-store/install-view'
import { usePublishChoices } from '../../../components/features/agent-store/publish/usePublishChoices'
import type { TravelRow } from '../../../components/features/agent-store/publish/PublishTravelGroup'
import { AdminContent, useAdminList } from './AdminContent'
import { usePublishListing } from './PublishListing'
import { PublishReview } from './PublishReview'

export default function AgentPublish({ publish }: AdminPublisher) {
  const { t } = useTranslation('agentStore')
  const { state } = useAdminList()
  const agentId = useLocation().pathname.split('/')[3] ?? ''
  const publication = useAgentStorePublication(agentId)
  const data = publication.isSuccess && !publication.isPlaceholderData ? publication.data : undefined
  const id = data?.openVersion?.id
  const version = useAgentStoreVersion(id)
  const inventory = useAgentStoreInventory(agentId, !!data?.publishable && !id)
  const frame = (items: AdminItem[] | null) => <AdminContent title={t('publish.titleFallback')} publish={publish}
    items={items ?? [{ id: 'loading', kind: 'loading' }]} />
  if (!data) return frame(state(publication, t('publish.loadError')))
  if (id) {
    if (!version.data || version.isPlaceholderData || version.data.id !== id) {
      return frame(state(version, t('publish.loadError')))
    }
    if (version.data.agentId !== agentId) return frame([{ id: 'missing', kind: 'empty', label: t('publish.loadError') }])
    return <PublishReview key={id} version={version.data} publish={publish} />
  }
  if (!data.publishable || !data.audiences.length) {
    const reasons = {
      built_in: t('doorway.notPublishableBuiltIn'), external_product: t('doorway.notPublishableExternal'),
      helper: t('doorway.notPublishableHelper'), local_model: t('doorway.notPublishableLocal'),
      not_yours_to_edit: t('doorway.notPublishableNotYours'),
    }
    return frame([{ id: 'denied', kind: 'empty', label: data.notPublishableReason
      ? reasons[data.notPublishableReason] : t('publish.notPublishable') }])
  }
  if (!inventory.isSuccess || inventory.isPlaceholderData) return frame(state(inventory, t('publish.loadError')))
  return <Choose key={agentId} publish={publish} agentId={agentId}
    inventory={inventory.data} audiences={data.audiences} />
}

type Group = 'documentIds' | 'memoryIds' | 'checklistIds' | 'scheduleIds'

function Choose({ publish, agentId, inventory, audiences }: AdminPublisher & {
  agentId: string; inventory: AgentStoreInventory; audiences: AgentStoreAudience[]
}) {
  const { t, createDraft, form, setForm, tried, error, problems, select, allOf, documentRows, memoryRows,
    checklistRows, scheduleRows, audienceOptions, sharing, staying, prepare } =
      usePublishChoices(agentId, audiences, inventory)
  const [expanded, expand] = useState<ReadonlySet<string>>(new Set())
  const listing = usePublishListing().fields('listing', form.listing, inventory.nextVersion, tried ? problems : [],
    next => setForm(current => ({ ...current, listing: next })))
  const items: AdminItem[] = [
    { id: 'step', kind: 'notice', label: t('publish.step1') }, ...listing.items,
    { id: 'audience', kind: 'select', label: t('publish.audienceHeading'), selected: form.audience,
      choices: audienceOptions.filter(option => !option.disabled).map(({ label, value }) => ({
        id: value, label, run: () => setForm(current => ({ ...current, audience: value })),
      })) },
  ]
  for (const option of audienceOptions) {
    if (option.value === form.audience || option.disabled) items.push({ id: 'scope-' + option.value, kind: 'row',
      label: option.label, detail: option.description })
  }
  if (form.audience === 'global') items.push({ id: 'byline', kind: 'switchRow', checked: form.showPublisher,
    label: t('publish.showPublisher', { organization: inventory.organizationName }),
    detail: !form.showPublisher ? t('publish.showPublisherOff') : undefined,
    run: () => setForm(current => ({ ...current, showPublisher: !current.showPublisher })) })
  items.push({ id: 'shares', kind: 'row', label: t('publish.travelsHeading') },
    { id: 'always', kind: 'row', label: t('publish.groupInstructions'), detail: t('publish.alwaysIncluded') })
  const group = (key: Group, label: string, rows: TravelRow[], help?: string) => {
    const selected = form.selection[key]
    const allowed = rows.filter(row => row.refusal === null).map(row => row.id)
    const count = allowed.filter(id => selected.has(id)).length
    const all = !!allowed.length && count === allowed.length
    const summary = rows.length ? t('publish.selectedOf', { selected: count, total: rows.length }) : t('publish.nothingHere')
    items.push({ id: key, kind: 'switchRow', label, checked: all, detail: [summary, help].filter(Boolean).join('\n'),
      run: allowed.length ? () => select({ [key]: allOf(allowed, !all) }) : undefined })
    if (!rows.length) return
    const open = expanded.has(key)
    items.push({ id: key + '-show', kind: 'button', label: t(open ? 'publish.hideItems' : 'publish.showItems'),
      run: () => expand(toggled(expanded, key, !open)) })
    if (open) rows.forEach((row, index) => items.push({ id: key + '-' + index, kind: 'switchRow', label: row.title,
      checked: selected.has(row.id), detail: [row.detail, row.refusal].filter(Boolean).join('\n'),
      run: row.refusal === null
        ? () => select({ [key]: toggled(selected, row.id, !selected.has(row.id)) }) : undefined }))
  }
  group('documentIds', t('publish.groupDocuments'), documentRows, t('publish.knowledgeHelp'))
  group('memoryIds', t('publish.groupLearned'), memoryRows)
  group('checklistIds', t('publish.groupChecklists'), checklistRows)
  group('scheduleIds', t('publish.groupSchedules'), scheduleRows, t('publish.schedulesHelp'))
  const { picture, pictureAffirmed } = form.selection
  if (!inventory.hasPicture) items.push({ id: 'picture', kind: 'row', label: t('publish.groupPicture'),
    detail: t('publish.noPicture') })
  else {
    items.push({ id: 'picture', kind: 'switchRow', label: t('publish.usePicture'), checked: picture,
      run: () => select({ picture: !picture, pictureAffirmed: false }) })
    if (picture) items.push({ id: 'affirm', kind: 'switchRow', label: t('publish.pictureAffirm'), checked: pictureAffirmed,
      detail: tried && problems.includes('picture') ? t('publish.required') : undefined,
      run: () => select({ pictureAffirmed: !pictureAffirmed }) })
  }
  items.push({ id: 'sharing', kind: 'row', label: t('publish.sharing', { list: sharing }),
    detail: t('publish.staying', { list: staying }) })
  if (error) items.push({ id: 'error', kind: 'notice', label: error, tone: 'danger' })
  items.push({ id: 'prepare', kind: 'submit', form: 'listing', primary: true,
    disabled: createDraft.isPending || !audiences.includes(form.audience),
    label: t(createDraft.isPending ? 'publish.preparing' : 'publish.prepare'), run: values => prepare(listing.read(values)) })
  return <AdminContent title={t('publish.title', { name: inventory.listing.name })} publish={publish} items={items} />
}
