import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  NEWSLETTER_STOCK_INDUSTRIES,
  NEWSLETTER_STOCK_SLOT_IDS,
  newsletterStockId,
  newsletterStockPath,
  parseNewsletterStockId,
  type NewsletterStockIndustry,
} from '@nessie/schemas'

import { TabBar } from '../../../../primitives/TabBar'

/**
 * Nessie's own pictures, an industry at a time: the same sixteen places in
 * each set (scenes, banners, stories, close-ups, an upright one, people), so
 * a person picks the industry that is theirs and then the picture.
 */
export const StockPictures = ({ onPick, value }: { onPick: (stockId: string) => void; value: string | undefined }) => {
  const { t } = useTranslation('commsNewsletter')
  const [industry, setIndustry] = useState<NewsletterStockIndustry>(
    () => parseNewsletterStockId(value ?? '')?.industry ?? 'business')
  return (
    <div className="grid gap-3">
      <TabBar
        ariaLabel={t('builder.pictures.industry')}
        items={NEWSLETTER_STOCK_INDUSTRIES.map((entry) => ({ label: t(`builder.pictures.industries.${entry}`), value: entry }))}
        onChange={setIndustry}
        role="radiogroup"
        size="sm"
        value={industry}
      />
      <ul className="grid max-h-[50vh] grid-cols-2 gap-3 overflow-y-auto sm:grid-cols-4">
        {NEWSLETTER_STOCK_SLOT_IDS.map((slot) => {
          const id = newsletterStockId(industry, slot)
          const selected = id === value
          return (
            <li key={id}>
              <button
                aria-label={t('builder.pictures.stockPicture', {
                  industry: t(`builder.pictures.industries.${industry}`), slot: t(`builder.pictures.slots.${slot}`),
                })}
                aria-pressed={selected}
                className={`grid w-full gap-1 rounded-md p-1 text-left ${
                  selected ? 'bg-[color:var(--accent-soft)]' : 'hover:bg-[color:var(--overlay-weak)]'}`}
                onClick={() => onPick(id)}
                type="button"
              >
                <span className="flex h-24 items-center justify-center overflow-hidden rounded bg-[color:var(--overlay-weak)]">
                  <img alt="" className="h-full w-full object-cover" loading="lazy" src={newsletterStockPath(id)} />
                </span>
                <span className="truncate text-xs text-[color:var(--tx2)]">{t(`builder.pictures.slots.${slot}`)}</span>
              </button>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
