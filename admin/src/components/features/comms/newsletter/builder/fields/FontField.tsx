import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { FieldLabel, type CustomFieldRender } from '@puckeditor/core'
import {
  NEWSLETTER_FONT_CATEGORIES,
  findNewsletterFont,
  matchesNewsletterFontSearch,
  newsletterFontFallbackName,
  newsletterFontStack,
  newsletterFonts,
  type NewsletterFont,
  type NewsletterFontCategory,
} from '@nessie/schemas'

import { TabBar } from '../../../../../primitives/TabBar'
import { Dialog } from '../../../../../shared/Dialog'
import { EmptyState } from '../../../../../shared/EmptyState'
import { Input } from '../../../../../shared/FormControls'

/** How many families the list shows at once; the search narrows the rest. */
const SHOWN = 60

const FILTERS = ['all', ...NEWSLETTER_FONT_CATEGORIES] as const
type Filter = (typeof FILTERS)[number]

/**
 * A family's own name drawn in the family: Google is asked for just the
 * letters of the name, a few hundred bytes, so sixty samples cost less than
 * one whole font.
 */
const useSampleFont = (family: string): void => {
  useEffect(() => {
    const id = `nl-font-sample-${family.replaceAll(' ', '-')}`
    if (document.getElementById(id)) return
    const link = document.createElement('link')
    link.id = id
    link.rel = 'stylesheet'
    link.href = `https://fonts.googleapis.com/css2?family=${encodeURIComponent(family).replaceAll('%20', '+')}`
      + `&text=${encodeURIComponent(family)}&display=swap`
    document.head.appendChild(link)
  }, [family])
}

const FontRow = ({ font, onPick, selected }: { font: NewsletterFont; onPick: () => void; selected: boolean }) => {
  const { t } = useTranslation('commsNewsletter')
  useSampleFont(font.family)
  return (
    <li>
      <button
        aria-pressed={selected}
        className={`flex w-full items-baseline justify-between gap-3 rounded-md px-3 py-2 text-left ${
          selected ? 'bg-[color:var(--accent-soft)]' : 'hover:bg-[color:var(--overlay-weak)]'}`}
        onClick={onPick}
        type="button"
      >
        <span className="min-w-0 truncate text-lg" style={{ fontFamily: newsletterFontStack(font.family) }}>
          {font.family}
        </span>
        <span className="shrink-0 text-xs text-[color:var(--tx3)]">{t(`builder.style.fontCategory.${font.category}`)}</span>
      </button>
    </li>
  )
}

const FontPicker = ({ onClose, onPick, value }: {
  onClose: () => void
  onPick: (family: string) => void
  value: string
}) => {
  const { t } = useTranslation('commsNewsletter')
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<Filter>('all')
  const matches = useMemo(() => newsletterFonts().filter((font) =>
    (filter === 'all' || font.category === filter) && matchesNewsletterFontSearch(font, query)), [filter, query])
  return (
    <Dialog description={t('builder.fonts.lead', { count: newsletterFonts().length })} onClose={onClose} open size="md"
      title={t('builder.fonts.title')}>
      <div className="grid gap-3 pt-3">
        <Input aria-label={t('builder.fonts.search')} autoFocus onChange={(event) => setQuery(event.target.value)}
          placeholder={t('builder.fonts.search')} value={query} />
        <TabBar
          ariaLabel={t('builder.fonts.kind')}
          items={FILTERS.map((entry) => ({
            label: entry === 'all' ? t('builder.fonts.all') : t(`builder.style.fontCategory.${entry as NewsletterFontCategory}`),
            value: entry,
          }))}
          onChange={setFilter}
          role="radiogroup"
          size="sm"
          value={filter}
        />
        {matches.length === 0 ? <EmptyState>{t('builder.fonts.none', { query })}</EmptyState> : (
          <>
            <ul className="grid max-h-[50vh] gap-0.5 overflow-y-auto">
              {matches.slice(0, SHOWN).map((font) => (
                <FontRow font={font} key={font.family} onPick={() => onPick(font.family)}
                  selected={font.family === value} />
              ))}
            </ul>
            {matches.length > SHOWN ? (
              <p className="text-xs text-[color:var(--tx3)]">
                {t('builder.fonts.more', { count: matches.length - SHOWN })}
              </p>
            ) : null}
          </>
        )}
      </div>
    </Dialog>
  )
}

/**
 * The email's font: any family Google Fonts serves, picked by how it looks.
 * Under it, the one thing a person needs to know before choosing — where the
 * font shows, and what the other mail apps show instead.
 */
export const FontField: CustomFieldRender<string> = ({ field, onChange, value }) => {
  const { t } = useTranslation('commsNewsletter')
  const [open, setOpen] = useState(false)
  const known = findNewsletterFont(value)
  return (
    <FieldLabel el="div" label={field.label ?? ''}>
      <div className="grid gap-1.5">
        <button
          className="admin-input flex w-full items-center justify-between gap-2 text-left"
          onClick={() => setOpen(true)}
          type="button"
        >
          <span className="truncate" style={{ fontFamily: newsletterFontStack(value) }}>{known ? value : t('builder.fonts.choose')}</span>
          <span aria-hidden="true" className="text-[color:var(--tx3)]">▾</span>
        </button>
        <p className="text-xs leading-snug text-[color:var(--tx3)]">
          {t('builder.style.fontFallback', { fallback: newsletterFontFallbackName(value) })}
        </p>
      </div>
      {open ? (
        <FontPicker onClose={() => setOpen(false)} onPick={(family) => { onChange(family); setOpen(false) }}
          value={value} />
      ) : null}
    </FieldLabel>
  )
}
