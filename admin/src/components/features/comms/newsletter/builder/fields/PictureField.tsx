import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { FieldLabel, createUsePuck, setDeep, useGetPuck, type CustomFieldRender } from '@puckeditor/core'
import {
  isNewsletterStockId, newsletterStockPath, parseNewsletterStockId, type NewsletterPictureRef,
} from '@nessie/schemas'

import { ROOT_ZONE } from '../BuilderActionBar'
import { PicturePicker } from '../PicturePicker'
import { useNewsletterPictures } from '../pictures'

const usePuck = createUsePuck()

/** The value at a Puck field path (`pictures[1].stockId`), or undefined. */
const readAt = (node: unknown, path: string): unknown => path.split('.').reduce<unknown>((at, part) => {
  const [key = '', index] = part.replace(']', '').split('[')
  const next = (at as Record<string, unknown> | undefined)?.[key]
  return index === undefined ? next : (next as unknown[] | undefined)?.[Number(index)]
}, node)

/**
 * A block's picture: one of the team's, from its folder in Documents, or one
 * of Nessie's stock pictures. The stored block names it with two settings
 * (`pictureId`, `stockId`), so choosing one writes both at once and the other
 * is cleared; the same field serves a picture in a list (a gallery's, a
 * product's), whose path Puck gives as the field's name.
 */
export const PictureField: CustomFieldRender<string | null> = ({ field, name, readOnly, value }) => {
  const { t } = useTranslation('commsNewsletter')
  const getPuck = useGetPuck()
  const { loading, pictures, urlFor } = useNewsletterPictures()
  const [open, setOpen] = useState(false)
  const base = name.endsWith('pictureId') ? name.slice(0, -'pictureId'.length) : ''
  const stockId = usePuck((puck) => {
    const stored = readAt(puck.selectedItem?.props, `${base}stockId`)
    return typeof stored === 'string' ? stored : undefined
  })
  const stock = value ? null : parseNewsletterStockId(stockId ?? '')
  const chosen = value ? pictures.find((picture) => picture.id === value) ?? null : null
  const url = value ? urlFor(value) : stockId && isNewsletterStockId(stockId) ? newsletterStockPath(stockId) : null

  const choose = (picture: NewsletterPictureRef) => {
    const { dispatch, getSelectorForId, selectedItem } = getPuck()
    const at = selectedItem ? getSelectorForId(selectedItem.props.id) : undefined
    if (!selectedItem || !at) return
    const props = setDeep(setDeep(selectedItem.props, `${base}pictureId`, picture.pictureId), `${base}stockId`,
      picture.stockId)
    dispatch({
      data: { ...selectedItem, props }, destinationIndex: at.index, destinationZone: at.zone ?? ROOT_ZONE, type: 'replace',
    })
    setOpen(false)
  }

  return (
    <FieldLabel el="div" label={field.label ?? ''} readOnly={readOnly}>
      <div className="grid gap-2">
        {url ? <img alt="" className="max-h-28 w-full rounded object-cover" src={url} /> : null}
        {chosen ? <span className="truncate text-xs text-[color:var(--tx2)]">{chosen.name}</span> : null}
        {stock ? (
          <span className="truncate text-xs text-[color:var(--tx2)]">
            {t('builder.pictures.stockPicture', {
              industry: t(`builder.pictures.industries.${stock.industry}`), slot: t(`builder.pictures.slots.${stock.slot}`),
            })}
          </span>
        ) : null}
        {value && !chosen && !loading
          ? <span className="text-xs text-[color:var(--danger-text)]">{t('builder.pictures.gone')}</span> : null}
        <div className="flex flex-wrap items-center gap-3">
          <button className="admin-button admin-button-secondary admin-button-compact" disabled={readOnly}
            onClick={() => setOpen(true)} type="button">
            {value || stock ? t('builder.settings.changePicture') : t('builder.settings.choosePicture')}
          </button>
          {value || stock ? (
            <button className="text-xs text-[color:var(--lnk)] hover:underline" disabled={readOnly}
              onClick={() => choose({ pictureId: null, stockId: undefined })} type="button">
              {t('builder.pictures.none')}
            </button>
          ) : null}
        </div>
      </div>
      {open ? (
        <PicturePicker onClose={() => setOpen(false)} onPick={choose} value={{ pictureId: value, stockId }} />
      ) : null}
    </FieldLabel>
  )
}
