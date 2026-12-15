import { useTranslation } from 'react-i18next'
import {
  NEWSLETTER_STOCK_INDUSTRIES,
  newsletterStockId,
  newsletterStockPath,
  type NewsletterBrand,
  type NewsletterStockIndustry,
} from '@nessie/schemas'
import { hasOwnPictures, type DesignPictures } from '@nessie/newsletter-designs'

import { Icon } from '../../../../primitives/icons'

const small = (industry: NewsletterStockIndustry): string => newsletterStockPath(newsletterStockId(industry, 'hero-1'), true)
/** Four trades at once: what "each design's own" looks like. */
const MIXED: readonly NewsletterStockIndustry[] = ['travel', 'food', 'technology', 'fashion']

const Tile = ({ children, label, onSelect, selected }: {
  children: React.ReactNode
  label: string
  onSelect: () => void
  selected: boolean
}) => (
  <button aria-checked={selected} className="grid w-[5.5rem] shrink-0 justify-items-center gap-1 text-center"
    onClick={onSelect} role="radio" type="button">
    <span className="block h-14 w-[5.5rem] overflow-hidden rounded-md bg-[color:var(--overlay-weak)]"
      style={{ boxShadow: selected ? '0 0 0 2px var(--main), 0 0 0 4px var(--accent)' : undefined }}>
      {children}
    </span>
    <span className={`w-full truncate text-xs ${selected ? 'font-semibold text-[color:var(--tx)]' : 'text-[color:var(--tx2)]'}`}>
      {label}
    </span>
  </button>
)

/**
 * Whose pictures the designs are shown with, chosen by looking: a tile a
 * trade, each with one of that trade's own pictures, so a person picks the
 * one nearest theirs and sees every design change with it.
 */
export const IndustryStrip = ({ brand, onChange, value }: {
  brand: NewsletterBrand
  onChange: (next: DesignPictures) => void
  value: DesignPictures
}) => {
  const { t } = useTranslation('commsNewsletter')
  return (
    <div aria-label={t('designs.pictures')} className="flex gap-3 overflow-x-auto px-1 pb-2 pt-3 sm:px-4" role="radiogroup">
      <Tile label={t('designs.picturesEach')} onSelect={() => onChange('each')} selected={value === 'each'}>
        <span className="grid h-full grid-cols-2 grid-rows-2">
          {MIXED.map((industry) => <img alt="" className="h-full w-full object-cover" key={industry} src={small(industry)} />)}
        </span>
      </Tile>
      {hasOwnPictures(brand) ? (
        <Tile label={t('designs.picturesOwn')} onSelect={() => onChange('own')} selected={value === 'own'}>
          <span className="flex h-full items-center justify-center text-[color:var(--tx2)]"><Icon name="image" size="md" /></span>
        </Tile>
      ) : null}
      {NEWSLETTER_STOCK_INDUSTRIES.map((industry) => (
        <Tile key={industry} label={t(`designs.industries.${industry}`)} onSelect={() => onChange(industry)}
          selected={value === industry}>
          <img alt="" className="h-full w-full object-cover" loading="lazy" src={small(industry)} />
        </Tile>
      ))}
    </div>
  )
}
