import { useMemo, useState } from 'react'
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
  type NewsletterSocialLink,
  type NewsletterSocialNetwork,
  type NewsletterStockIndustry,
  type NewsletterStockSlot,
} from '@nessie/schemas'

import { useUpdateNewsletterSettings } from '../../../../../facades/comms-newsletter/hooks'
import { Icon } from '../../../../primitives/icons'
import { FormError } from '../../../../shared/FormActions'
import { Input, Select } from '../../../../shared/FormControls'
import { SettingsGroup, SettingsRow } from '../../../../shared/SettingsRows'
import { NewsletterPicturesProvider, useNewsletterPictures } from '../builder/pictures'
import { PicturePicker } from '../builder/PicturePicker'
import { useNewsletterRefusal } from '../newsletter-errors'
import { SavedSelect } from '../SavedFields'

const NONE = ''
const isAddress = (url: string): boolean => /^(https?:\/\/|mailto:)\S+$/i.test(url.trim())

/** The team's pages elsewhere: a network and its address a row, saved when a row is finished. */
const SocialLinks = ({ stored }: { stored: readonly NewsletterSocialLink[] }) => {
  const { t } = useTranslation('commsNewsletter')
  const refusal = useNewsletterRefusal()
  const update = useUpdateNewsletterSettings()
  const [rows, setRows] = useState<NewsletterSocialLink[]>(() => stored.map((link) => ({ ...link })))
  const [error, setError] = useState('')
  const name = (network: NewsletterSocialNetwork): string =>
    (network === 'website' || network === 'email' ? t(`designs.brand.networks.${network}`) : NEWSLETTER_SOCIAL_NAMES[network])
  // Only finished rows are kept: a row still being typed is no page yet.
  const save = (next: NewsletterSocialLink[]) => {
    setError('')
    const socialLinks = next.filter((row) => isAddress(row.url)).map((row) => ({ ...row, url: row.url.trim() }))
    update.mutateAsync({ brand: { socialLinks } })
      .catch((failure: unknown) => setError(refusal(failure, t('designs.brand.failed'))))
  }
  const change = (index: number, patch: Partial<NewsletterSocialLink>, commit: boolean) => {
    const next = rows.map((row, at) => (at === index ? { ...row, ...patch } : row))
    setRows(next)
    if (commit) save(next)
  }
  const unused = NEWSLETTER_SOCIAL_NETWORKS.find((network) => !rows.some((row) => row.network === network)) ?? 'website'
  return (
    <div className="grid w-full gap-2">
      {rows.map((row, index) => (
        <div className="flex flex-wrap items-center gap-2" key={index}>
          <div className="w-40 shrink-0">
            <Select aria-label={t('designs.brand.network')}
              onChange={(event) => change(index, { network: event.target.value as NewsletterSocialNetwork }, true)}
              value={row.network}>
              {NEWSLETTER_SOCIAL_NETWORKS.map((network) => (
                <option key={network} value={network}>{name(network)}</option>
              ))}
            </Select>
          </div>
          <div className="min-w-[12rem] flex-1">
            <Input aria-label={t('designs.brand.address', { name: name(row.network) })}
              onBlur={() => save(rows)} onChange={(event) => change(index, { url: event.target.value }, false)}
              placeholder={t(row.network === 'email' ? 'designs.brand.emailPlaceholder' : 'designs.brand.pagePlaceholder')}
              value={row.url} />
          </div>
          <button aria-label={t('designs.brand.removePage', { name: name(row.network) })}
            className="inline-flex h-9 w-9 items-center justify-center rounded text-[color:var(--tx3)] hover:bg-[color:var(--main-hover)] hover:text-[color:var(--danger-text)]"
            onClick={() => { const next = rows.filter((_row, at) => at !== index); setRows(next); save(next) }} type="button">
            <Icon name="x" size="sm" />
          </button>
        </div>
      ))}
      {rows.length < NEWSLETTER_EMAIL_LIMITS.socialLinks ? (
        <button className="admin-button admin-button-secondary admin-button-compact justify-self-start"
          onClick={() => setRows([...rows, { network: unused, url: '' }])} type="button">
          <Icon name="plus" size="sm" />{t('designs.brand.addPage')}
        </button>
      ) : null}
      <FormError>{error}</FormError>
    </div>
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

/** The team's own picture for each place a design has; a place left empty shows Nessie's for the team's trade. */
const OwnPictures = ({ brand }: { brand: NewsletterBrand }) => {
  const { t } = useTranslation('commsNewsletter')
  const refusal = useNewsletterRefusal()
  const update = useUpdateNewsletterSettings()
  const pictures = useNewsletterPictures()
  const placeName = usePlaceName()
  const [picking, setPicking] = useState<NewsletterStockSlot | null>(null)
  const [error, setError] = useState('')
  const industry: NewsletterStockIndustry = brand.industry ?? 'travel'
  const write = (ownPictures: NewsletterBrand['ownPictures']) => {
    setError('')
    update.mutateAsync({ brand: { ownPictures } })
      .catch((failure: unknown) => setError(refusal(failure, t('designs.brand.failed'))))
  }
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
                    onClick={() => write(Object.fromEntries(
                      Object.entries(brand.ownPictures).filter(([key]) => key !== slot)))}
                    type="button">{t('designs.brand.clearPicture')}</button>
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
            if (pictureId) write({ ...brand.ownPictures, [picking]: pictureId })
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
  return (
    <SettingsGroup description={t('designs.brand.help')} title={t('designs.brand.title')}>
      <SettingsRow description={t('designs.brand.tradeHelp')} title={t('designs.brand.trade')}>
        <SavedSelect label={t('designs.brand.trade')}
          onSave={(value) => update.mutateAsync({
            brand: { industry: value ? value as NewsletterStockIndustry : null },
          })}
          size="compact" value={brand.industry ?? NONE}>
          <option value={NONE}>{t('designs.brand.tradeNone')}</option>
          {NEWSLETTER_STOCK_INDUSTRIES.map((industry) => (
            <option key={industry} value={industry}>{t(`designs.industries.${industry}`)}</option>
          ))}
        </SavedSelect>
      </SettingsRow>
      <SettingsRow description={t('designs.brand.pagesHelp')} layout="stacked" title={t('designs.brand.pages')}>
        <SocialLinks stored={brand.socialLinks} />
      </SettingsRow>
      <SettingsRow description={picturesFolder ? t('designs.brand.picturesHelp') : t('designs.brand.picturesNoFolder')}
        layout="stacked" title={t('designs.brand.pictures')}>
        {picturesFolder ? (
          <NewsletterPicturesProvider folder={picturesFolder} wanted={own}>
            <OwnPictures brand={brand} />
          </NewsletterPicturesProvider>
        ) : null}
      </SettingsRow>
    </SettingsGroup>
  )
}
