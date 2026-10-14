import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { FieldLabel, type CustomFieldRender } from '@puckeditor/core'

import { PicturePicker } from '../PicturePicker'
import { useNewsletterPictures } from '../pictures'

/**
 * A Picture block's picture: the one chosen, by name, and the way to choose
 * another from the team's folder in Documents.
 */
export const PictureField: CustomFieldRender<string | null> = ({ field, onChange, value }) => {
  const { t } = useTranslation('commsNewsletter')
  const { loading, pictures, urlFor } = useNewsletterPictures()
  const [open, setOpen] = useState(false)
  const chosen = value ? pictures.find((picture) => picture.id === value) ?? null : null
  const url = value ? urlFor(value) : null
  return (
    <FieldLabel el="div" label={field.label ?? ''}>
      <div className="grid gap-2">
        {url ? <img alt="" className="max-h-28 w-full rounded object-cover" src={url} /> : null}
        {chosen ? <span className="truncate text-xs text-[color:var(--tx2)]">{chosen.name}</span> : null}
        {value && !chosen && !loading
          ? <span className="text-xs text-[color:var(--danger-text)]">{t('builder.pictures.gone')}</span> : null}
        <button className="admin-button admin-button-secondary admin-button-compact justify-self-start"
          onClick={() => setOpen(true)} type="button">
          {value ? t('builder.settings.changePicture') : t('builder.settings.choosePicture')}
        </button>
      </div>
      {open ? (
        <PicturePicker onClose={() => setOpen(false)} onPick={(id) => { onChange(id); setOpen(false) }} value={value} />
      ) : null}
    </FieldLabel>
  )
}
