import { useId, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  NEWSLETTER_EMAIL_LIMITS,
  NEWSLETTER_SOCIAL_NAMES,
  NEWSLETTER_SOCIAL_NETWORKS,
  NEWSLETTER_STOCK_INDUSTRIES,
  NEWSLETTER_STOCK_SLOT_IDS,
  newsletterStockId,
  newsletterStockPath,
  type NewsletterBrand,
  type NewsletterPicturesFolder,
  type NewsletterSettingsUpdate,
  type NewsletterSocialLink,
  type NewsletterSocialNetwork,
  type NewsletterStockIndustry,
  type NewsletterStockSlot,
} from '@nessie/schemas'

import { useUpdateNewsletterSettings } from '../../../../../facades/comms-newsletter/hooks'
import { isCurrentTeamContent, readTeamContentContext } from '../../../../../lib/team-content-context'
import { Icon } from '../../../../primitives/icons'
import { FormError } from '../../../../shared/FormActions'
import { Input, Select } from '../../../../shared/FormControls'
import { fieldErrorAria, renderFieldError } from '../../../../shared/FormFieldError'
import { SettingsGroup, SettingsRow } from '../../../../shared/SettingsRows'
import { NewsletterPicturesProvider, useNewsletterPictures } from '../builder/pictures'
import { PicturePicker } from '../builder/PicturePicker'
import { useNewsletterRefusal } from '../newsletter-errors'
import { SavedSelect } from '../SavedFields'
import { createBrandSiteAgentCapabilities, isPageAddress } from './brand-site-agent'
import { socialPageWrites, type PageRow } from './social-page-writes'
import { usePageTools } from './usePageTools'

const NONE = ''
/** Typing into one of these is an unfinished edit a page tool must not write over. */
const TEXT_ENTRY = 'input:not([type="checkbox"]):not([type="radio"]), textarea, [contenteditable="true"]'

/** A settings write as a control makes it: true once saved, else the refusal said where the control says it. */
const useBrandWrite = () => {
  const { t } = useTranslation('commsNewsletter')
  const refusal = useNewsletterRefusal()
  const update = useUpdateNewsletterSettings()
  return (brand: NonNullable<NewsletterSettingsUpdate['brand']>, setError: (error: string) => void) => {
    setError('')
    return update.mutateAsync({ brand }).then(() => true, (failure: unknown) => {
      setError(refusal(failure, t('designs.brand.failed')))
      return false
    })
  }
}

/** The pages rows on screen and how they save, held where both the rows and the page tools reach them. */
const usePageRows = (stored: readonly NewsletterSocialLink[]) => {
  const write = useBrandWrite()
  const [rows, setRows] = useState<PageRow[]>(() => stored.map((link, id) => ({ id, link })))
  const nextId = useRef(stored.length)
  const [enqueue] = useState(() => socialPageWrites(rows))
  const [team] = useState(readTeamContentContext)
  const [replacing, setReplacing] = useState(false)
  const [error, setError] = useState('')
  const persist = async (socialLinks: NewsletterSocialLink[], row?: PageRow) =>
    isCurrentTeamContent(team) && write({ socialLinks }, row ? refusal => {
      if (refusal) setRows(current => current.map(item => item === row ? { ...item, refusal } : item))
    } : setError)
  const add = (network: NewsletterSocialNetwork) => {
    const id = nextId.current++
    setRows(current => [...current, { id, link: { network, url: '' } }])
  }
  const change = (row: PageRow, patch: Partial<NewsletterSocialLink>, commit: boolean) => {
    const link = { ...row.link, ...patch }
    const invalid = commit && !isPageAddress(link.url)
    if (commit && !invalid) link.url = link.url.trim()
    const next = { id: row.id, link, invalid }
    setRows(current => current.map(item => item.id === row.id ? next : item))
    if (commit && !invalid) void enqueue({ set: next }, links => persist(links, next))
  }
  const remove = async (row: PageRow) => {
    setRows(current => current.filter(item => item.id !== row.id))
    if (!await enqueue({ remove: row.id }, persist) && isCurrentTeamContent(team)) {
      setRows(current => [...current, row].sort((a, b) => a.id - b.id))
    }
  }
  const replace = async (links: NewsletterSocialLink[]) => {
    const next = links.map(link => ({ id: nextId.current++, link }))
    setReplacing(true)
    try {
      if (!await enqueue({ replace: next }, persist) || !isCurrentTeamContent(team)) return false
      setRows(next)
      return true
    } finally { setReplacing(false) }
  }
  return { add, change, error, remove, replace, replacing, rows }
}
type PageRows = ReturnType<typeof usePageRows>

/** The team's pages elsewhere: a network and its address a row, saved when a row is finished. */
const SocialLinks = ({ pages: { add, change, error, remove, replacing, rows } }: { pages: PageRows }) => {
  const { t } = useTranslation('commsNewsletter')
  const prefix = useId()
  const name = (network: NewsletterSocialNetwork): string =>
    (network === 'website' || network === 'email' ? t(`designs.brand.networks.${network}`) : NEWSLETTER_SOCIAL_NAMES[network])
  const unused = NEWSLETTER_SOCIAL_NETWORKS.find((network) => !rows.some((row) => row.link.network === network)) ?? 'website'
  return (
    <fieldset className="grid w-full min-w-0 gap-2" disabled={replacing}>
      {rows.map((row) => {
        const field = prefix + row.id
        const issue = row.invalid ? t('designs.brand.invalidAddress') : row.refusal
        const { network, url } = row.link
        return <div className="flex flex-wrap items-start gap-2" key={row.id}>
          <div className="w-40 shrink-0">
            <Select aria-label={t('designs.brand.network')}
              onChange={(event) => change(
                row, { network: event.target.value as NewsletterSocialNetwork }, Boolean(url) || !!row.invalid,
              )}
              value={network}>
              {NEWSLETTER_SOCIAL_NETWORKS.map((network) => (
                <option key={network} value={network}>{name(network)}</option>
              ))}
            </Select>
          </div>
          <div className="min-w-[12rem] flex-1">
            <Input aria-label={t('designs.brand.address', { name: name(network) })} {...fieldErrorAria(field, issue)}
              maxLength={NEWSLETTER_EMAIL_LIMITS.urlCharacters}
              onBlur={(event) => change(row, { url: event.target.value }, true)}
              onChange={(event) => change(row, { url: event.target.value }, false)}
              placeholder={network === 'email' ? 'mailto:hello@example.com' : 'https://'} value={url} />
            {renderFieldError(field, issue)}
          </div>
          <button aria-label={t('designs.brand.removePage', { name: name(network) })}
            className="inline-flex h-9 w-9 items-center justify-center rounded text-[color:var(--tx3)] hover:bg-[color:var(--main-hover)] hover:text-[color:var(--danger-text)]"
            onClick={() => { void remove(row) }} type="button">
            <Icon name="x" size="sm" />
          </button>
        </div>
      })}
      {rows.length < NEWSLETTER_EMAIL_LIMITS.socialLinks ? (
        <button className="admin-button admin-button-secondary admin-button-compact justify-self-start"
          onClick={() => add(unused)} type="button">
          <Icon name="plus" size="sm" />{t('designs.brand.addPage')}
        </button>
      ) : null}
      <FormError>{error}</FormError>
    </fieldset>
  )
}

/** The place's name: what kind of picture it is, and which of that kind. */
const usePlaceName = () => {
  const { t } = useTranslation('commsNewsletter')
  return (slot: NewsletterStockSlot): string => {
    const [kind = '', number = '1'] = slot.split('-')
    return t(`designs.brand.places.${kind}`, { number })
  }
}

/** The place the picker is open for, and the own-pictures write, held where the page tools reach them too. */
const useOwnPictures = (brand: NewsletterBrand) => {
  const write = useBrandWrite()
  const [picking, setPicking] = useState<NewsletterStockSlot | null>(null)
  const [error, setError] = useState('')
  const save = (ownPictures: NewsletterBrand['ownPictures']) => write({ ownPictures }, setError)
  const clear = (slot: NewsletterStockSlot) =>
    save(Object.fromEntries(Object.entries(brand.ownPictures).filter(([key]) => key !== slot)))
  return { clear, error, picking, save, setPicking }
}
type OwnPictureState = ReturnType<typeof useOwnPictures>

/** The team's own picture for each place a design has; a place left empty shows Nessie's for the team's trade. */
const OwnPictures = ({ brand, state: { clear, error, picking, save, setPicking } }: {
  brand: NewsletterBrand
  state: OwnPictureState
}) => {
  const { t } = useTranslation('commsNewsletter')
  const pictures = useNewsletterPictures()
  const placeName = usePlaceName()
  const industry: NewsletterStockIndustry = brand.industry ?? 'travel'
  return (
    <div className="grid w-full gap-3">
      <ul className="grid gap-3" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(7.5rem, 1fr))' }}>
        {NEWSLETTER_STOCK_SLOT_IDS.map((slot) => {
          const own = brand.ownPictures[slot]
          const url = own ? pictures.urlFor(own) : null
          return (
            <li className="grid gap-1" key={slot}>
              <button className="relative block h-24 overflow-hidden rounded-md border border-[color:var(--sep)] bg-[color:var(--overlay-weak)] hover:border-[color:var(--border-strong)]"
                onClick={() => setPicking(slot)} type="button">
                <img alt="" className={`h-full w-full object-cover ${own ? '' : 'opacity-40'}`} loading="lazy"
                  src={url ?? newsletterStockPath(newsletterStockId(industry, slot), true)} />
                <span className="sr-only">
                  {own ? t('designs.brand.changePicture', { place: placeName(slot) }) : t('designs.brand.choosePicture', { place: placeName(slot) })}
                </span>
              </button>
              <span className="flex items-center justify-between gap-1 text-xs text-[color:var(--tx2)]">
                <span className="truncate">{placeName(slot)}</span>
                {own ? (
                  <button className="shrink-0 text-[color:var(--tx3)] underline hover:text-[color:var(--danger-text)]"
                    onClick={() => { void clear(slot) }} type="button">{t('designs.brand.clearPicture')}</button>
                ) : null}
              </span>
            </li>
          )
        })}
      </ul>
      <FormError>{error}</FormError>
      {picking ? (
        <PicturePicker onClose={() => setPicking(null)}
          onPick={({ pictureId }) => {
            if (pictureId) void save({ ...brand.ownPictures, [picking]: pictureId })
            setPicking(null)
          }}
          teamOnly value={{ pictureId: brand.ownPictures[picking] ?? null }} />
      ) : null}
    </div>
  )
}

/**
 * What every design carries of the team (docs/standards/newsletter.md →
 * "Designs"): its trade, whose stock pictures a design is shown with; its
 * pages elsewhere, for a design's social icons; and its own pictures for the
 * places a design has. Each saves as it changes.
 */
export const BrandSettings = ({ brand, picturesFolder }: {
  brand: NewsletterBrand
  picturesFolder: NewsletterPicturesFolder | null
}) => {
  const { t } = useTranslation('commsNewsletter')
  const update = useUpdateNewsletterSettings()
  const own = useMemo(() => Object.values(brand.ownPictures), [brand.ownPictures])
  const pages = usePageRows(brand.socialLinks)
  const ownPictures = useOwnPictures(brand)
  const root = useRef<HTMLDivElement>(null)
  const saveTrade = (value: string) =>
    update.mutateAsync({ brand: { industry: value ? value as NewsletterStockIndustry : null } })

  // Page tools (docs/standards/newsletter-agent-parity.md → "Current-page Site agent")
  // write through the same state and saves.
  const view = {
    brand, pages: pages.rows.map(row => row.link), picking: ownPictures.picking, picturesFolder: !!picturesFolder,
  }
  usePageTools(root, { ownPictures, pages, saveTrade, view }, (read, fence) => {
    const settled = async (saved: boolean) => {
      await fence.commit(() => undefined)
      return saved
    }
    return createBrandSiteAgentCapabilities({
      available: fence.available,
      view: () => {
        const active = root.current?.ownerDocument.activeElement
        const { view, pages } = read()
        const editing = pages.replacing || pages.rows.some(row => row.invalid || row.refusal)
          || (!!active && !!root.current?.contains(active) && active.matches(TEXT_ENTRY))
        return { ...view, editing }
      },
      // A save refreshes the settings the panel is drawn from; the tool answers once that is on screen.
      trade: (industry) => read().saveTrade(industry ?? NONE).then(() => true, () => false).then(settled),
      pages: (links) => read().pages.replace(links).then(settled),
      clear: async (slot) => settled(await read().ownPictures.clear(slot)),
      pick: (slot) => fence.commit(() => read().ownPictures.setPicking(slot)),
    })
  })

  return (
    <div ref={root}>
      <SettingsGroup description={t('designs.brand.help')} title={t('designs.brand.title')}>
        <SettingsRow description={t('designs.brand.tradeHelp')} title={t('designs.brand.trade')}>
          <SavedSelect label={t('designs.brand.trade')} onSave={saveTrade} size="compact" value={brand.industry ?? NONE}>
            <option value={NONE}>{t('designs.brand.tradeNone')}</option>
            {NEWSLETTER_STOCK_INDUSTRIES.map((industry) => (
              <option key={industry} value={industry}>{t(`designs.industries.${industry}`)}</option>
            ))}
          </SavedSelect>
        </SettingsRow>
        <SettingsRow description={t('designs.brand.pagesHelp')} layout="stacked" title={t('designs.brand.pages')}>
          <SocialLinks pages={pages} />
        </SettingsRow>
        <SettingsRow description={picturesFolder ? t('designs.brand.picturesHelp') : t('designs.brand.picturesNoFolder')}
          layout="stacked" title={t('designs.brand.pictures')}>
          {picturesFolder ? (
            <NewsletterPicturesProvider folder={picturesFolder} wanted={own}>
              <OwnPictures brand={brand} state={ownPictures} />
            </NewsletterPicturesProvider>
          ) : null}
        </SettingsRow>
      </SettingsGroup>
    </div>
  )
}
