import { useState, type KeyboardEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { EMAIL_MEDIA_LIMITS } from '@nessie/schemas'
import { Input } from '../FormControls'
import { pictureLink } from './markdown-media'

export const PictureControls = ({ alt, href, play, canPlay, onAlt, onLink, onPlay, onRemove }: {
  alt: string
  href: string
  play: boolean
  canPlay: boolean
  onAlt: (value: string) => void
  onLink: (value: string | null) => void
  onPlay: () => void
  onRemove: () => void
}) => {
  const { t } = useTranslation('common')
  const [field, setField] = useState<'link' | 'description' | null>(null)
  const [value, setValue] = useState('')
  const trimmed = value.trim()
  const link = field === 'link' && trimmed ? pictureLink(trimmed) : undefined
  const invalid = field === 'link' && Boolean(trimmed) && !link
  const apply = () => {
    if (invalid) return
    if (field === 'link') onLink(link ?? null)
    if (field === 'description') onAlt(trimmed)
    setField(null)
  }
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'Enter' && event.key !== 'Escape') return
    event.preventDefault()
    event.stopPropagation()
    if (event.key === 'Enter') apply()
    else setField(null)
  }
  const buttonClass = 'admin-button admin-button-secondary admin-button-compact min-h-11!'
  return (
    <span className="my-1 flex w-fit max-w-full flex-col gap-1" contentEditable={false}>
      <span aria-label={t('markdownEditor.pictureActions')} className="flex flex-wrap gap-1"
        onMouseDown={(event) => event.preventDefault()} role="toolbar">
        <button className={buttonClass} onClick={() => { setValue(href); setField('link') }} type="button">
          {t('formatting.link')}
        </button>
        {canPlay ? <button aria-pressed={play} className={buttonClass} onClick={onPlay} type="button">
          {t('markdownEditor.playButton')}
        </button> : null}
        <button className={buttonClass} onClick={() => { setValue(alt); setField('description') }} type="button">
          {t('markdownEditor.description')}
        </button>
        <button className={buttonClass} onClick={onRemove} type="button">{t('markdownEditor.removePicture')}</button>
      </span>
      {field ? (
        <span className="flex flex-wrap items-center gap-1">
          <Input aria-invalid={invalid || undefined}
            aria-label={field === 'link' ? t('formatting.linkUrl') : t('markdownEditor.description')}
            autoFocus maxLength={field === 'link' ? EMAIL_MEDIA_LIMITS.linkCharacters : EMAIL_MEDIA_LIMITS.descriptionCharacters}
            onChange={(event) => setValue(event.target.value)} onKeyDown={onKeyDown} value={value} />
          <button className={buttonClass} disabled={invalid} onClick={apply} type="button">{t('save')}</button>
          {invalid ? <span role="alert" className="text-xs text-[color:var(--danger)]">
            {t('markdownEditor.invalidPictureLink')}
          </span> : null}
        </span>
      ) : null}
    </span>
  )
}
