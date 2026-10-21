import { useId, useRef, useState, type DragEvent } from 'react'
import { useTranslation } from 'react-i18next'

import { Icon } from '../../../primitives/icons'

const formatSize = (bytes: number, locale: string): string | null => {
  if (bytes < 1024) return null
  const units = bytes >= 1024 * 1024 ? ['megabyte', bytes / 1024 / 1024] as const : ['kilobyte', bytes / 1024] as const
  return new Intl.NumberFormat(locale, { maximumFractionDigits: 1, style: 'unit', unit: units[0] }).format(units[1])
}

/**
 * One file in: a box a file can be dropped on, with the real file control
 * behind its one link, so the keyboard and the pointer reach the same thing.
 * Once a file is chosen the box says which one and offers another; it never
 * shows an empty control beside a chosen file.
 */
export const FileDropField = ({ accept, disabled = false, file, formats, label, onChange }: {
  accept: string
  disabled?: boolean
  file: File | null
  /** What the box accepts, in the reader's words: "CSV, XLSX, XLS or ODS". */
  formats: string
  label: string
  onChange: (file: File | null) => void
}) => {
  const { t, i18n } = useTranslation('commsCrm')
  const id = useId()
  const input = useRef<HTMLInputElement | null>(null)
  const [over, setOver] = useState(false)
  const drop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault()
    setOver(false)
    if (disabled) return
    const dropped = event.dataTransfer.files[0]
    if (dropped) onChange(dropped)
  }
  const frame = [
    'grid gap-1 rounded-[var(--surface-radius)] border border-dashed px-4 py-5 text-center text-sm',
    over ? 'border-[color:var(--accent)] bg-[color:var(--accent-soft)]' : 'border-[color:var(--border-strong)]',
    disabled ? 'opacity-60' : '',
  ].join(' ')
  return (
    <div
      className={frame}
      onDragLeave={() => setOver(false)}
      onDragOver={(event) => { event.preventDefault(); if (!disabled) setOver(true) }}
      onDrop={drop}
    >
      <input
        accept={accept}
        aria-label={label}
        className="sr-only"
        disabled={disabled}
        id={id}
        onChange={(event) => onChange(event.target.files?.[0] ?? null)}
        ref={input}
        type="file"
      />
      {file ? (
        <>
          <span className="flex items-center justify-center gap-2 font-medium text-[color:var(--tx)]">
            <Icon className="text-[color:var(--tx3)]" name="fileSpreadsheet" size="sm" />
            <span className="min-w-0 truncate">{file.name}</span>
            <span className="shrink-0 font-normal text-[color:var(--tx3)]">
              {formatSize(file.size, i18n.language) ?? t('add.file.tiny')}
            </span>
          </span>
          <button
            className="justify-self-center text-[color:var(--lnk)] hover:underline"
            disabled={disabled}
            onClick={() => input.current?.click()}
            type="button"
          >
            {t('add.file.another')}
          </button>
        </>
      ) : (
        <>
          <span className="justify-self-center text-[color:var(--tx3)]"><Icon name="cloudUpload" /></span>
          {/* A phone has nothing to drop from, so there the box is one button. */}
          <span className="sm:hidden">
            <button
              className="admin-button admin-button-secondary"
              disabled={disabled}
              onClick={() => input.current?.click()}
              type="button"
            >
              {t('add.file.chooseMobile')}
            </button>
          </span>
          <span className="hidden text-[color:var(--tx2)] sm:inline">
            {t('add.file.drop')}{' '}
            <button
              className="font-medium text-[color:var(--lnk)] hover:underline"
              disabled={disabled}
              onClick={() => input.current?.click()}
              type="button"
            >
              {t('add.file.choose')}
            </button>
          </span>
          <span className="text-xs text-[color:var(--tx3)]">{formats}</span>
        </>
      )}
    </div>
  )
}
