import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { OutreachChannel } from '@nessie/schemas'

import { ContextMenu } from '../../../overlays/ContextMenu'
import { Icon } from '../../../primitives/icons'
import { DataTable } from '../../../shared/DataTable'
import { languageName } from '../LanguagePicker'
import { ApprovalChip } from './ApprovalChip'
import { canSubmit, type VariantCell } from './template-model'

export type VariantAction = { kind: 'edit' | 'submit' | 'translate'; cell: VariantCell }

const Wording = ({ cell }: { cell: VariantCell }) => {
  const { t } = useTranslation('outreachTemplates')
  return <div className="grid min-w-0 gap-1">
    {cell.current.subject ? <span className="truncate font-medium">{cell.current.subject}</span> : null}
    <span className="line-clamp-2 whitespace-pre-wrap break-words text-[color:var(--tx2)]">{cell.current.body}</span>
    {cell.current.approvalState === 'rejected' && cell.current.rejectionReason ? (
      <span className="text-xs text-[color:var(--danger-text)]">
        {t('grid.rejected', { reason: cell.current.rejectionReason })}
      </span>
    ) : null}
    {cell.sending ? <span className="text-xs text-[color:var(--tx3)]">{t('grid.stillSending')}</span> : null}
  </div>
}

const RowMenu = ({ cell, canWrite, onAction, sourceLanguage }: {
  cell: VariantCell
  canWrite: boolean
  sourceLanguage: string
  onAction: (action: VariantAction) => void
}) => {
  const { i18n, t } = useTranslation('outreachTemplates')
  const button = useRef<HTMLButtonElement | null>(null)
  const [open, setOpen] = useState(false)
  const label = t('grid.actionsFor', { language: languageName(cell.language, i18n.language) })
  if (!canWrite) return null
  return (
    // The menu renders in a portal, and React carries its clicks up to the row: they stop here, or a
    // choice would also open the row's wording.
    <span onClick={(event) => event.stopPropagation()}>
      <button aria-haspopup="menu" aria-label={label}
        className="inline-flex h-8 w-8 items-center justify-center rounded text-[color:var(--tx3)] hover:bg-[color:var(--main-hover)] hover:text-[color:var(--tx)]"
        onClick={(event) => { event.stopPropagation(); setOpen(true) }} ref={button} type="button">
        <Icon name="ellipsis" size="sm" />
      </button>
      <ContextMenu
        anchor={open ? { kind: 'element', ref: button } : null}
        items={[
          { id: 'edit', iconName: 'pencil', kind: 'item', label: t('grid.edit'),
            onSelect: () => onAction({ cell, kind: 'edit' }) },
          // Translate starts from the template's own language, so it is offered on that row.
          ...(cell.language === sourceLanguage ? [{ id: 'translate', iconName: 'sparkles' as const,
            kind: 'item' as const, label: t('grid.translate'), onSelect: () => onAction({ cell, kind: 'translate' }) }] : []),
          ...(canSubmit(cell.current) ? [{ id: 'submit', iconName: 'shieldCheck' as const, kind: 'item' as const,
            label: t('grid.submit'), onSelect: () => onAction({ cell, kind: 'submit' }) }] : []),
        ]}
        label={label}
        onClose={() => setOpen(false)}
        returnFocusRef={button}
      />
    </span>
  )
}

/**
 * One channel's wording, a language per row: the words as they are now, and
 * for WhatsApp where Meta stands on them and which approved words still go
 * out while a newer wording waits. A row opens its wording.
 */
export const VariantTable = ({ canWrite, cells, channel, onAction, sourceLanguage }: {
  canWrite: boolean
  /** The template's own language: its wording is what Translate starts from. */
  sourceLanguage: string
  cells: VariantCell[]
  channel: OutreachChannel
  onAction: (action: VariantAction) => void
}) => {
  const { i18n, t } = useTranslation('outreachTemplates')
  return (
    <DataTable
      columns={[
        { header: t('grid.language'), key: 'language', render: (cell: VariantCell) => (
          <div className="grid gap-1">
            <span className="font-medium">{languageName(cell.language, i18n.language)}</span>
            {channel === 'whatsapp' ? <span><ApprovalChip variant={cell.current} /></span> : null}
            <div className="@3xl:hidden"><Wording cell={cell} /></div>
          </div>
        ) },
        { header: t('grid.wording'), hideWhenNarrow: true, key: 'wording',
          render: (cell: VariantCell) => <Wording cell={cell} /> },
        { compact: true, header: t('grid.actions'), headerSrOnly: true, key: 'actions', width: '1px',
          render: (cell: VariantCell) => <RowMenu canWrite={canWrite} cell={cell} onAction={onAction}
            sourceLanguage={sourceLanguage} /> },
      ]}
      expandable={false}
      label={t('grid.label', { channel: t(`channels.${channel}`) })}
      layout="fixed"
      onRowClick={(cell) => onAction({ cell, kind: 'edit' })}
      rowActionLabel={(cell) => t('grid.open', { language: languageName(cell.language, i18n.language) })}
      rowKey={(cell) => cell.current.id}
      rows={cells}
    />
  )
}
