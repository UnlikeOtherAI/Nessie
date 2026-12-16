import { useState } from 'react'
import type { CompiledDevModelPrompt } from '@nessie/schemas/dev-model-preferences'
import { useTranslation } from 'react-i18next'

import { Icon } from '../../../primitives/icons'

const TABLE_HEADER_LINES = '| Priority | Model | Work type | Effort | Notes |\n| --- | --- | --- | --- | --- |\n'

export const PromptPreviewSection = ({
  compiled,
  onAnnounce,
}: {
  compiled: CompiledDevModelPrompt
  onAnnounce: (message: string) => void
}) => {
  const { t } = useTranslation('dev')
  const [copied, setCopied] = useState(false)

  const handleCopy = async () => {
    const text = compiled.prompt
    if (!text) return
    try {
      await navigator.clipboard.writeText(text)
    } catch {
      const textarea = document.createElement('textarea')
      textarea.value = text
      document.body.append(textarea)
      textarea.select()
      document.execCommand('copy')
      textarea.remove()
    }
    setCopied(true)
    onAnnounce(t('modelPreferences.preview.copied'))
    window.setTimeout(() => setCopied(false), 1600)
  }

  const hasFenced = compiled.rows.some((r) => r.modelFenced || r.workTypeFenced || r.notesFenced)
  const renderCell = (value: string, fenced: boolean) =>
    fenced ? (
      <mark className="rounded bg-[color:var(--accent-soft)] px-0.5 text-[color:var(--tx)]">{value}</mark>
    ) : (
      value
    )

  return (
    <section className="grid gap-2" data-testid="dev-model-prefs-preview">
      <div className="flex min-h-9 flex-wrap items-center gap-x-3 gap-y-1">
        <h2 className="text-[15px] font-semibold text-[color:var(--tx)]">{t('modelPreferences.preview.title')}</h2>
        <span className="text-[13px] text-[color:var(--tx3)]">{t('modelPreferences.preview.subtitle')}</span>
        <div className="ml-auto">
          <button
            className="inline-flex h-11 md:h-8 items-center gap-1.5 rounded-lg border border-[color:var(--sep)] bg-[color:var(--panel)] px-2.5 text-sm font-semibold text-[color:var(--tx)] hover:border-[color:var(--border-strong)] disabled:opacity-45"
            data-testid="dev-model-prefs-copy"
            disabled={!compiled.prompt}
            onClick={() => { void handleCopy() }}
            type="button"
          >
            <Icon name={copied ? 'check' : 'copy'} size="xs" />
            <span>{copied ? t('modelPreferences.preview.copied') : t('modelPreferences.preview.copy')}</span>
          </button>
        </div>
      </div>

      {compiled.rows.length === 0 ? (
        <p className="rounded-[14px] border border-[color:var(--sep)] bg-[color:var(--main-hover)] p-4 text-sm text-[color:var(--tx3)]">
          {t('modelPreferences.preview.empty')}
        </p>
      ) : (
        <pre
          aria-label={t('modelPreferences.preview.ariaLabel')}
          className="m-0 overflow-x-auto rounded-[14px] border border-[color:var(--sep)] bg-[color:var(--main-hover)] px-4 py-3.5 font-mono text-xs leading-[1.7] text-[color:var(--tx2)]"
          tabIndex={0}
        >
          <span className="block max-w-[110ch] whitespace-pre-wrap">{compiled.intro.join('\n\n')}{'\n\n'}</span>
          {TABLE_HEADER_LINES}
          {compiled.rows.map((row, index) => (
            <span key={row.rowId}>
              {'| '}
              {row.priority}
              {' | '}
              {renderCell(row.modelCell, row.modelFenced)}
              {' | '}
              {renderCell(row.workTypeCell, row.workTypeFenced)}
              {' | '}
              {row.effortCell}
              {' | '}
              {renderCell(row.notesCell, row.notesFenced)}
              {' |'}
              {index < compiled.rows.length - 1 ? '\n' : ''}
            </span>
          ))}
        </pre>
      )}

      {hasFenced ? (
        <p className="max-w-[88ch] text-[13px] text-[color:var(--tx3)]">{t('modelPreferences.preview.fencedNote')}</p>
      ) : null}
    </section>
  )
}
