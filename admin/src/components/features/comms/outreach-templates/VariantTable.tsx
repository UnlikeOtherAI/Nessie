import { useTranslation } from 'react-i18next'
import type { OutreachChannel } from '@nessie/schemas'

import { Pill } from '../../../primitives/Pill'
import { ActionMenuButton } from '../../../shared/ActionMenuButton'
import { DataTable } from '../../../shared/DataTable'
import { languageName } from '../LanguagePicker'
import { APPROVAL_TONE, canSubmit, type VariantCell } from './template-model'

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

const RowMenu = ({ cell, canSubmitForApproval, canWrite, onAction, sourceLanguage }: {
  cell: VariantCell
  canSubmitForApproval: boolean
  canWrite: boolean
  sourceLanguage: string
  onAction: (action: VariantAction) => void
}) => {
  const { i18n, t } = useTranslation('outreachTemplates')
  const label = t('grid.actionsFor', { language: languageName(cell.language, i18n.language) })
  if (!canWrite) return null
  return (
    <span onClick={(event) => event.stopPropagation()}>
      <ActionMenuButton
        className="inline-flex h-8 w-8 items-center justify-center rounded text-[color:var(--tx3)] hover:bg-[color:var(--main-hover)] hover:text-[color:var(--tx)]"
        items={[
          { id: 'edit', iconName: 'pencil', kind: 'item', label: t('grid.edit'),
            onSelect: () => onAction({ cell, kind: 'edit' }) },
          ...(cell.language === sourceLanguage ? [{ id: 'translate', iconName: 'sparkles' as const,
            kind: 'item' as const, label: t('grid.translate'), onSelect: () => onAction({ cell, kind: 'translate' }) }] : []),
          ...(canSubmitForApproval && canSubmit(cell.current) ? [{ id: 'submit', iconName: 'shieldCheck' as const, kind: 'item' as const,
            label: t('grid.submit'), onSelect: () => onAction({ cell, kind: 'submit' }) }] : []),
        ]}
        label={label}
      />
    </span>
  )
}

/**
 * One channel's wording, a language per row: the words as they are now, and
 * for WhatsApp where Meta stands on them and which approved words still go
 * out while a newer wording waits. A row opens its wording.
 */
export const VariantTable = ({ canSubmitForApproval, canWrite, cells, channel, onAction, sourceLanguage }: {
  /** The team has a WhatsApp channel a wording can be submitted through. */
  canSubmitForApproval: boolean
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
            {channel === 'whatsapp' && cell.current.approvalState !== 'not_required' ? (
              <span>
                <Pill data-testid="approval-chip" height="control" radius="chip"
                  tone={APPROVAL_TONE[cell.current.approvalState]} uppercase={false}>
                  {t(`approval.${cell.current.approvalState}`)}
                </Pill>
              </span>
            ) : null}
            <div className="@3xl:hidden"><Wording cell={cell} /></div>
          </div>
        ) },
        { header: t('grid.wording'), hideWhenNarrow: true, key: 'wording',
          render: (cell: VariantCell) => <Wording cell={cell} /> },
        { compact: true, header: t('grid.actions'), headerSrOnly: true, key: 'actions', width: '1px',
          render: (cell: VariantCell) => <RowMenu canSubmitForApproval={canSubmitForApproval} canWrite={canWrite}
            cell={cell} onAction={onAction}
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
