import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { useTranslation } from 'react-i18next'
import type { SmsBusiness } from '../../../facades/sms/contracts'
import { countryFeatures, countrySearchText } from '../../../facades/sms/country-choices'
import { smsCountryName } from '../../../facades/sms/display'
import { useCountryChoices } from '../../../facades/sms/useCountryChoices'
import { Popover } from '../../overlays/Popover'
import { Icon } from '../../primitives/icons'
import { Switch } from '../../primitives/Switch'
import { Input } from '../../shared/FormControls'
import { FormField } from '../../shared/FormField'
import { CountryFlag } from '../../shared/CountryFlag'
import { NumberCountryOption } from './NumberCountryOption'
import './country-picker.css'

const pageSize = 6

type CountryProps = {
  countries: { country: string }[]; country: string; applicant?: SmsBusiness; onChoose: (country: string) => void
}

export const useNumberCountries = ({ countries, country, applicant }: CountryProps) => {
  const { t, i18n } = useTranslation('sms')
  const locale = i18n.resolvedLanguage
  const [all, setAll] = useState(false)
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState<string | null>(null)
  const [wanted, setWanted] = useState(pageSize)
  const [readCount, setReadCount] = useState(pageSize)
  const term = countrySearchText(query ?? '', locale)
  const named = useMemo(() => countries.map(({ country: code }) => ({ code, name: smsCountryName(code, locale) })),
    [countries, locale])
  const firstChoice = term ? term.toUpperCase() : country
  const matches = named.filter(({ code, name }) => !term || code.toLowerCase().startsWith(term)
    || countrySearchText(name, locale).includes(term))
    .sort((left, right) => Number(right.code === firstChoice) - Number(left.code === firstChoice))
  const candidates = open ? matches.slice(0, readCount) : []
  const summaries = useCountryChoices(candidates.map(({ code }) => code))
  const rows = candidates.flatMap((entry, index) => {
    const summary = summaries[index]
    const features = summary?.data && !summary.isError ? countryFeatures(summary.data, applicant, all) : []
    if (!all && !features.length) return []
    const detail = summary?.isError || summary?.data?.incomplete ? t('countryPicker.unconfirmed')
      : summary?.isPending ? t('countryPicker.checking') : !features.length ? t('noInventory') : undefined
    return [{ ...entry, features, detail }]
  })
  const checking = summaries.some((summary) => summary.isPending)
  const more = candidates.length < matches.length
  const fill = open && !checking && more && rows.length < wanted
  // A full first batch of ineligible countries must not hide matches further down the alphabet.
  useEffect(() => {
    if (fill) setReadCount((count) => count + Math.min(pageSize, wanted - rows.length))
  }, [fill, rows.length, wanted, readCount])
  return {
    t, locale, all, setAll, open, setOpen, query, setQuery, wanted, setWanted, readCount, setReadCount, term, named,
    matches, candidates, summaries, rows, checking, more, fill, firstChoice,
  }
}

export const NumberCountryPicker = (props: CountryProps) => {
  const { country, onChoose } = props
  const id = useId()
  const listId = id + '-list'
  const anchor = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const [highlight, setHighlight] = useState('')
  const [keyboard, setKeyboard] = useState(false)
  const { t, locale, all, setAll, open, setOpen, query, setQuery,
    setWanted, setReadCount, summaries, rows, checking, more, fill } = useNumberCountries(props)
  const active = rows.find((row) => row.code === highlight) ?? rows[0]
  const activeId = active && listId + '-' + active.code
  useEffect(() => {
    if (open && keyboard && activeId) document.getElementById(activeId)?.scrollIntoView({ block: 'nearest' })
  }, [open, keyboard, activeId])

  const resetPage = () => { setReadCount(pageSize); setWanted(pageSize) }
  const openList = () => {
    if (open) return
    resetPage(); setHighlight(country); setOpen(true); input.current?.select()
  }
  const close = () => { setOpen(false); setQuery(null); setKeyboard(false) }
  const choose = (next: string) => {
    if (next !== country) onChoose(next)
    close(); input.current?.focus()
  }
  const loadMore = () => {
    setWanted((count) => count + pageSize)
    setReadCount((count) => count + pageSize)
  }
  const failed = summaries.filter((summary) => summary.isError)
  const unconfirmed = failed.length > 0 || summaries.some((summary) => summary.data?.incomplete)
  const retry = () => { for (const result of failed) void result.refetch() }
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return
    if (country && query === null && !event.ctrlKey && !event.metaKey && !event.altKey
      && (event.key.length === 1 || event.key === 'Backspace' || event.key === 'Delete')) input.current?.select()
    if (event.key === 'Escape' && open) { event.stopPropagation(); event.preventDefault(); close(); return }
    if (event.key === 'Tab') { close(); return }
    if (!['ArrowDown', 'ArrowUp', 'Enter'].includes(event.key)) return
    event.preventDefault()
    setKeyboard(true)
    if (!open) { openList(); return }
    if (event.key === 'Enter') {
      if (active) choose(active.code)
      else if (failed.length) retry()
      return
    }
    const index = rows.findIndex((row) => row.code === active?.code)
    if (event.key === 'ArrowDown' && index === rows.length - 1 && more && !checking) { loadMore(); return }
    const next = rows[Math.max(0, Math.min(rows.length - 1, index + (event.key === 'ArrowDown' ? 1 : -1)))]
    if (next) setHighlight(next.code)
  }
  const selectedName = country ? smsCountryName(country, locale) : ''
  const selectedFlag = Boolean(country && query === null)
  return <div className="grid gap-2" ref={anchor}>
    <Switch checked={all} label={t('countryPicker.showAll')} onChange={(next) => {
      setAll(next); resetPage(); setHighlight(country)
    }} rowContent={<span className="text-sm text-[color:var(--tx)]">{t('countryPicker.showAll')}</span>} />
    <FormField label={t('numberCountry')}>
      <div className="relative">
        {selectedFlag && <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center">
          <CountryFlag country={country} />
        </span>}
        <Input aria-activedescendant={open ? activeId : undefined} aria-autocomplete="list"
          aria-controls={open ? listId : undefined} aria-expanded={open} autoComplete="off" ref={input}
          className={'sms-country-input' + (selectedFlag ? ' with-flag' : '')} onClick={openList}
          onChange={(event) => {
            const typed = event.target.value
            // Some input methods append to the displayed choice even after select(). Keep what the person typed.
            setQuery(query === null && selectedName && typed !== selectedName ? typed.replace(selectedName, '') : typed)
            setOpen(true); resetPage(); setHighlight(''); setKeyboard(false)
          }} onFocus={(event) => event.currentTarget.select()} onKeyDown={onKeyDown}
          placeholder={t('countryPicker.search')} role="combobox" value={query ?? selectedName} />
        <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-[color:var(--tx3)]">
          <Icon name="chevronDown" size="sm" />
        </span>
      </div>
    </FormField>
    <Popover anchorRef={anchor} returnFocusRef={input} label={t('countryPicker.search')}
      className="flex flex-col overflow-hidden rounded-lg border border-[color:var(--sep)] bg-[color:var(--panel)] shadow-lg"
      matchAnchorWidth onClose={close} open={open}>
      <div aria-label={t('numberCountry')} className="min-h-0 max-h-72 overflow-y-auto overscroll-contain"
        id={listId} role="listbox">
        {rows.map((row) => <NumberCountryOption key={row.code} active={row.code === active?.code} keyboard={keyboard}
          id={listId + '-' + row.code} country={row.code} name={row.name} selected={row.code === country}
          features={row.features} detail={row.detail} onChoose={() => choose(row.code)} />)}
      </div>
      {!all && (checking || fill) && <p role="status" className="px-3 py-2 text-xs text-[color:var(--tx2)]">
        {t('countryPicker.checking')}
      </p>}
      {!checking && !more && !rows.length && !failed.length && <p role="status"
        className="px-3 py-2 text-sm">{t(unconfirmed ? 'countryPicker.unconfirmed' : 'countryPicker.empty')}</p>}
      {failed.length > 0 && <div className="flex items-center justify-between gap-2 px-3 py-1 text-xs">
        <span role="status">{t('countryPicker.unconfirmed')}</span>
        <button className="admin-button admin-button-compact" onClick={retry} type="button">{t('common:retry')}</button>
      </div>}
      {more && !fill && (all || !checking) && <button className="min-h-11 px-3 text-start text-sm text-[color:var(--lnk)]"
        onClick={loadMore} type="button">{t('countryPicker.more')}</button>}
    </Popover>
  </div>
}
