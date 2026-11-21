import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { EMAIL_MEDIA_LIMITS } from '@nessie/schemas'
import { Input } from '../FormControls'
import { Switch } from '../../primitives/Switch'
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
  const id = useId()
  const [field, setField] = useState<'link' | 'description' | null>(null)
  const [value, setValue] = useState('')
  const editRow = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    if (!field) return
    const frame = requestAnimationFrame(() => editRow.current?.scrollIntoView({ block: 'nearest' }))
    return () => cancelAnimationFrame(frame)
  }, [field])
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
          {href ? t('markdownEditor.changePictureLink') : t('markdownEditor.addPictureLink')}
        </button>
        <button className={buttonClass} onClick={() => { setValue(alt); setField('description') }} type="button">
          {t('markdownEditor.describePicture')}
        </button>
        <button className={buttonClass} onClick={onRemove} type="button">{t('markdownEditor.removePicture')}</button>
      </span>
      {canPlay ? <span className="flex min-h-11 flex-wrap items-center gap-2 text-sm">
        <Switch checked={play && Boolean(href)} describedBy={href ? undefined : id} disabled={!href}
          label={t('markdownEditor.playButton')} onChange={onPlay} />
        <span>{t('markdownEditor.playButton')}</span>
        {!href ? <span className="text-xs text-[color:var(--tx3)]" id={id}>{t('markdownEditor.addLinkFirst')}</span> : null}
      </span> : null}
      {field ? (
        <span className="flex min-w-0 flex-col gap-1 pb-1" ref={editRow}>
          <label className="text-xs text-[color:var(--tx2)]" htmlFor={`${id}-field`}>
            {field === 'link' ? t('markdownEditor.pictureLinkField') : t('markdownEditor.pictureDescriptionField')}
          </label>
          <span className="flex items-center gap-1">
            <Input aria-invalid={invalid || undefined} autoFocus className="min-w-0 flex-1" id={`${id}-field`}
              maxLength={field === 'link' ? EMAIL_MEDIA_LIMITS.linkCharacters : EMAIL_MEDIA_LIMITS.descriptionCharacters}
              onChange={(event) => setValue(event.target.value)} onKeyDown={onKeyDown} value={value} />
            <button className={buttonClass} disabled={invalid} onClick={apply} type="button">{t('save')}</button>
          </span>
          {invalid ? <span role="alert" className="text-xs text-[color:var(--danger)]">
            {t('markdownEditor.invalidPictureLink')}
          </span> : null}
        </span>
      ) : null}
    </span>
  )
}
