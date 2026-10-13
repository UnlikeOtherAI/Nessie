import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { ContextMenu } from '../../../overlays/ContextMenu'
import { Icon } from '../../../primitives/icons'
import { Pill, type PillTone } from '../../../primitives/Pill'
import { DataTable } from '../../../shared/DataTable'
import { formatCount, formatPercent, statusSentence } from './newsletter-format'
import { clickRate, openRate, type Campaign, type CampaignStatus, type ContactList } from './newsletter-model'

const STATUS_TONE: Record<CampaignStatus, PillTone> = {
  draft: 'muted', scheduled: 'info', sending: 'accent', sent: 'success',
}

/** The status word alone, for the chip; the sentence with its moment sits beside it. */
export const StatusPill = ({ status }: { status: CampaignStatus }) => {
  const { t } = useTranslation('commsNewsletter')
  return <Pill height="control" radius="chip" tone={STATUS_TONE[status]}>{t(`status.${status}`)}</Pill>
}

const RowMenu = ({ campaign, onDelete, onDuplicate }: {
  campaign: Campaign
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
 * is what recipients saw; status carries its moment; To names the list and how
 * many; the two rates are what a person compares campaigns by; Left says who
 * the email cost. A row opens the campaign.
 */
export const CampaignsTable = ({ campaigns, lists, onDelete, onDuplicate, onOpen }: {
  campaigns: Campaign[]
  lists: readonly ContactList[]
  onDelete: (id: string) => void
  onDuplicate: (id: string) => void
  onOpen: (id: string) => void
}) => {
  const { i18n, t } = useTranslation('commsNewsletter')
  const locale = i18n.language
  const listName = (id: string | null) => lists.find((list) => list.id === id)?.name ?? t('table.noList')
  // A campaign still going out has no rates yet; its zeros would read as a disaster.
  const settled = (campaign: Campaign) => (campaign.status === 'sent' ? campaign.stats : null)
  const rates = (campaign: Campaign) => {
    const stats = settled(campaign)
    return stats
      ? t('table.ratesLine', { clicked: formatPercent(clickRate(stats), locale), opened: formatPercent(openRate(stats), locale) })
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
                <StatusPill status={campaign.status} />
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
              <StatusPill status={campaign.status} />
              <span className="text-xs text-[color:var(--tx3)]">{statusSentence(campaign, t, locale)}</span>
            </div>
          ),
        },
        {
          header: t('table.to'),
          hideWhenNarrow: true,
          key: 'to',
          render: (campaign) => {
            const list = lists.find((row) => row.id === campaign.listId)
            const count = campaign.stats?.recipients ?? list?.count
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
          render: (campaign) => { const stats = settled(campaign); return stats ? formatPercent(openRate(stats), locale) : '—' },
        },
        {
          align: 'right',
          header: t('table.clicked'),
          hideWhenNarrow: true,
          key: 'clicked',
          render: (campaign) => { const stats = settled(campaign); return stats ? formatPercent(clickRate(stats), locale) : '—' },
        },
        {
          align: 'right',
          header: t('table.left'),
          hideWhenNarrow: true,
          key: 'left',
          render: (campaign) => {
            const stats = settled(campaign)
            return stats ? formatCount(stats.unsubscribed.all + stats.unsubscribed.list, locale) : '—'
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
      onRowClick={(campaign) => onOpen(campaign.id)}
      rowActionLabel={(campaign) => t('table.open', { name: campaign.name })}
      rowKey={(campaign) => campaign.id}
      rows={campaigns}
    />
  )
}
