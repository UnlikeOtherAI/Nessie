import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { CommsContactList, NewsletterCampaignStatus, NewsletterCampaignSummary } from '@nessie/schemas'

import { ContextMenu } from '../../../overlays/ContextMenu'
import { Icon } from '../../../primitives/icons'
import { Pill, type PillTone } from '../../../primitives/Pill'
import { DataTable } from '../../../shared/DataTable'
import { formatCount, formatPercent, statusSentence } from './newsletter-format'
import { clickRate, openRate, settledCounts, unsubscribedCount } from './newsletter-model'

const STATUS_TONE: Record<NewsletterCampaignStatus, PillTone> = {
  draft: 'muted', scheduled: 'info', sending: 'accent', sent: 'success',
}

/** The status word alone, for the chip; the sentence with its moment sits beside it. A paused send says so. */
export const StatusPill = ({ paused = false, status }: { paused?: boolean; status: NewsletterCampaignStatus }) => {
  const { t } = useTranslation('commsNewsletter')
  return paused
    ? <Pill height="control" radius="chip" tone="warning">{t('status.paused')}</Pill>
    : <Pill height="control" radius="chip" tone={STATUS_TONE[status]}>{t(`status.${status}`)}</Pill>
}

const RowMenu = ({ campaign, onDelete, onDuplicate }: {
  campaign: NewsletterCampaignSummary
  onDelete: (id: string) => void
  onDuplicate: (id: string) => void
}) => {
  const { t } = useTranslation('commsNewsletter')
  const button = useRef<HTMLButtonElement | null>(null)
  const [open, setOpen] = useState(false)
  return (
    <>
      <button
        aria-haspopup="menu"
        aria-label={t('table.actionsFor', { name: campaign.name })}
        className="inline-flex h-8 w-8 items-center justify-center rounded text-[color:var(--tx3)] hover:bg-[color:var(--main-hover)] hover:text-[color:var(--tx)]"
        onClick={(event) => { event.stopPropagation(); setOpen(true) }}
        ref={button}
        type="button"
      >
        <Icon name="ellipsis" size="sm" />
      </button>
      <ContextMenu
        anchor={open ? { kind: 'element', ref: button } : null}
        items={[
          { id: 'duplicate', iconName: 'copy', kind: 'item', label: t('actions.duplicate'), onSelect: () => onDuplicate(campaign.id) },
          // A sent campaign is a record of what went out; only something that has not gone can be thrown away.
          ...(campaign.status === 'draft'
            ? [{ destructive: true, id: 'delete', iconName: 'trash' as const, kind: 'item' as const, label: t('actions.delete'),
                onSelect: () => onDelete(campaign.id) }]
            : []),
        ]}
        label={t('table.actionsFor', { name: campaign.name })}
        onClose={() => setOpen(false)}
        returnFocusRef={button}
      />
    </>
  )
}

/**
 * The campaigns, newest first. The name is the team's handle and the subject
 * is what recipients saw; status carries its moment, or how far a send has
 * got; To names the list and how many; the two rates are what a person
 * compares campaigns by; Unsubscribed says who the email cost. A row opens
 * the campaign.
 */
export const CampaignsTable = ({ campaigns, lists, loading = false, onDelete, onDuplicate, onOpen }: {
  campaigns: NewsletterCampaignSummary[]
  lists: readonly CommsContactList[]
  loading?: boolean
  onDelete: (id: string) => void
  onDuplicate: (id: string) => void
  onOpen: (id: string) => void
}) => {
  const { i18n, t } = useTranslation('commsNewsletter')
  const locale = i18n.language
  const listName = (id: string | null) => lists.find((list) => list.id === id)?.name ?? t('table.noList')
  const rates = (campaign: NewsletterCampaignSummary) => {
    const counts = settledCounts(campaign)
    return counts
      ? t('table.ratesLine', { clicked: formatPercent(clickRate(counts), locale), opened: formatPercent(openRate(counts), locale) })
      : null
  }
  return (
    <DataTable
      columns={[
        {
          header: t('table.campaign'),
          key: 'name',
          render: (campaign) => (
            <div className="min-w-0">
              <div className="truncate font-medium">{campaign.name}</div>
              <div className="truncate text-xs text-[color:var(--tx2)]">
                {campaign.subject || <span className="italic text-[color:var(--tx3)]">{t('table.noSubject')}</span>}
              </div>
              <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[color:var(--tx3)] @3xl:hidden">
                <StatusPill paused={campaign.paused !== null} status={campaign.status} />
                <span>{statusSentence(campaign, t, locale)}</span>
                {rates(campaign) ? <span>{rates(campaign)}</span> : null}
              </div>
            </div>
          ),
        },
        {
          header: t('table.status'),
          hideWhenNarrow: true,
          key: 'status',
          render: (campaign) => (
            <div className="flex flex-col items-start gap-1">
              <StatusPill paused={campaign.paused !== null} status={campaign.status} />
              <span className="text-xs text-[color:var(--tx3)]">{statusSentence(campaign, t, locale)}</span>
            </div>
          ),
        },
        {
          header: t('table.to'),
          hideWhenNarrow: true,
          key: 'to',
          render: (campaign) => {
            // Once the audience is fixed, the number is who it goes to; before that, who is on the list.
            const count = campaign.counts?.recipients ?? lists.find((row) => row.id === campaign.listId)?.count
            return (
              <div className="min-w-0">
                <div className="truncate">{listName(campaign.listId)}</div>
                {count !== undefined ? (
                  <div className="text-xs text-[color:var(--tx3)]">{t('table.people', { count })}</div>
                ) : null}
              </div>
            )
          },
        },
        {
          align: 'right',
          header: t('table.opened'),
          hideWhenNarrow: true,
          key: 'opened',
          render: (campaign) => { const counts = settledCounts(campaign); return counts ? formatPercent(openRate(counts), locale) : '—' },
        },
        {
          align: 'right',
          header: t('table.clicked'),
          hideWhenNarrow: true,
          key: 'clicked',
          render: (campaign) => { const counts = settledCounts(campaign); return counts ? formatPercent(clickRate(counts), locale) : '—' },
        },
        {
          align: 'right',
          header: t('table.left'),
          hideWhenNarrow: true,
          key: 'left',
          render: (campaign) => {
            const counts = settledCounts(campaign)
            return counts ? formatCount(unsubscribedCount(counts), locale) : '—'
          },
        },
        {
          compact: true,
          header: t('table.actions'),
          headerSrOnly: true,
          key: 'actions',
          render: (campaign) => <RowMenu campaign={campaign} onDelete={onDelete} onDuplicate={onDuplicate} />,
          width: '1px',
        },
      ]}
      expandable={false}
      label={t('table.label')}
      loading={loading}
      onRowClick={(campaign) => onOpen(campaign.id)}
      rowActionLabel={(campaign) => t('table.open', { name: campaign.name })}
      rowKey={(campaign) => campaign.id}
      rows={campaigns}
    />
  )
}
