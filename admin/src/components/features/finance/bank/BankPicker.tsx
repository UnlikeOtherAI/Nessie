import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronRight, ChevronLeft, Landmark, Search } from 'lucide-react'
import { useBankDirectory } from '../../../../facades/finance-cash/bank-connections'
import { CountryFlag } from '../../../shared/CountryFlag'
import { Dialog } from '../../../shared/Dialog'

const row = 'flex min-h-12 w-full items-center gap-3 rounded-lg px-2 py-2 text-start hover:bg-[var(--bg2)] focus-visible:outline'
const small = 'admin-button admin-button-secondary min-h-11'

function BankLogo({ url }: { url: string | null }) {
  const [failed, setFailed] = useState(false)
  return <span aria-hidden="true" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[var(--bg2)]">
    {url && !failed ? <img alt="" src={url} loading="lazy" referrerPolicy="no-referrer" className="h-7 w-7 object-contain"
      onError={() => setFailed(true)} /> : <Landmark size={20} />}
  </span>
}

export function useBankPicker() {
  const { t, i18n } = useTranslation('finance')
  const [country, setCountry] = useState('')
  const [input, setInput] = useState('')
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(1)
  const inputRef = useRef<HTMLInputElement>(null)
  const term = input.trim()
  useEffect(() => {
    const timer = window.setTimeout(() => { setSearch(term); setPage(1) }, 220)
    return () => window.clearTimeout(timer)
  }, [term])
  const all = country === '*'
  const browsing = Boolean(country || search)
  const query = useBankDirectory({ country: all ? undefined : country || undefined, search: search || undefined,
    page: browsing ? page : undefined })
  const data = query.canUse() && term === search ? query.data : undefined
  const regions = new Intl.DisplayNames([i18n.language], { type: 'region' })
  const name = (code: string) => regions.of(code) ?? code
  const norm = (value: string) => value.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase(i18n.language)
  const countries = !country && page === 1 ? (data?.countries ?? []).filter(c => norm(name(c)).includes(norm(search))
    || c.toLowerCase().includes(search.toLowerCase()))
    .sort((a, b) => name(a).localeCompare(name(b), i18n.language)) : []
  const chooseCountry = (code: string) => {
    setCountry(code); setInput(''); setSearch(''); setPage(1); inputRef.current?.focus()
  }
  const title = !country || all ? t('bankSettings.add') : name(country)
  return { t, input, setInput, inputRef, country, chooseCountry, countries, browsing, name, title,
    query, page, setPage, data }
}

export function BankPicker({ busy, error, onSelect, onClose }: {
  busy: boolean; error: boolean; onSelect: (id: string) => void; onClose: () => void
}) {
  const { t, input, setInput, inputRef, country, chooseCountry, countries, browsing, name, title,
    query, page, setPage, data } = useBankPicker()
  return <Dialog open size="lg" title={title} onClose={onClose} dismissDisabled={busy} initialFocusRef={inputRef}>
    <div className="grid gap-3 p-4" data-nessie-private>
      <label className="flex min-w-0 items-center gap-2 rounded-lg border border-[var(--line)] px-3">
        <Search aria-hidden="true" size={18} />
        <input ref={inputRef} type="search" className="min-h-11 min-w-0 flex-1 bg-transparent" maxLength={100}
          aria-label={t('bankSettings.search')} placeholder={t('bankSettings.search')} value={input}
          onChange={event => setInput(event.target.value)} />
      </label>
      {country && <button type="button" className="flex min-h-11 items-center gap-2 justify-self-start" onClick={() => chooseCountry('')}>
        <ChevronLeft aria-hidden="true" size={16} />{t('bankSettings.countries')}</button>}
      {error && <p role="alert">{t('bankSettings.retry')}</p>}
      {query.isError ? <p role="alert">{t('cash.unavailable')} <button type="button" className={small}
        onClick={query.refetch}>{t('cash.retry')}</button></p> : !data ? <p role="status">{t('cash.loading')}</p> : <>
        {countries.length > 0 && <ul aria-label={t('bankSettings.countries')}>{countries.map(c => <li key={c}>
          <button type="button" className={row} onClick={() => chooseCountry(c)}><span className="w-9 text-center">
            <CountryFlag country={c} /></span><span className="flex-1">{name(c)}</span><ChevronRight aria-hidden="true" size={16} /></button>
        </li>)}</ul>}
        {!browsing && data.countries.length > 0 && <button type="button" className={row} onClick={() => chooseCountry('*')}>
          <Landmark aria-hidden="true" size={20} /><span className="flex-1">{t('bankSettings.allBanks')}</span>
          <ChevronRight aria-hidden="true" size={16} /></button>}
        {data.banks.length > 0 && <ul aria-label={t('bankSettings.allBanks')}>{data.banks.map(bank => <li key={bank.id}>
          <button type="button" disabled={busy} className={row} onClick={() => { if (query.canUse()) onSelect(bank.id) }}>
            <BankLogo url={bank.logo} /><span className="flex min-w-0 flex-1 flex-col break-words"><span>{bank.name}</span>
              {(bank.country || bank.test) && <small>{[bank.country && name(bank.country), bank.test && t('bankSettings.testBank')].filter(Boolean).join(' · ')}</small>}
            </span><ChevronRight aria-hidden="true" size={16} />
          </button></li>)}</ul>}
        {!countries.length && !data.banks.length && <p role="status">{t('common:noMatches')}</p>}
        {(page > 1 || data.hasMore) && <div className="flex justify-between gap-2">
          <button type="button" className={small} disabled={page === 1} onClick={() => setPage(page - 1)}>{t('common:pagination.previous')}</button>
          <button type="button" className={small} disabled={!data.hasMore} onClick={() => setPage(page + 1)}>{t('common:pagination.next')}</button>
        </div>}
      </>}
    </div>
  </Dialog>
}
