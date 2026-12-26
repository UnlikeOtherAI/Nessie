import { useRef, useState, type ChangeEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { FamLink } from '@nessie/family-ui'

import { CircleImageCropper } from '../../components/shared/CircleImageCropper'
import { useMyAvatar } from '../../facades/auth/avatar'
import { userDisplayLabel } from '../../lib/user-display-label'
import { familyViewer, presentationOf } from '../../navigation/family-sections'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { FamilyCard } from '../shell'
import { FamilyPicture } from '../shell/FamilyPicture'
import { FAMILY_PORTRAITS, portraitAsPng, portraitThumbnailUrl, type FamilyPortrait } from './portraits'

/**
 * The person's own picture as the family sees it, their name, and the ways to
 * change the picture: one of the family's portraits or a photo. Both are saved
 * through the one profile-picture path (`useMyAvatar`), as Settings › Profile
 * saves a photo. The name belongs to the sign-in account and is shown, not
 * edited, here as there. A child finds the pictures open; a grown-up opens them
 * when they want another one.
 */
export const PictureCard = () => {
  const { t } = useTranslation('family-me')
  const { me } = useAuthSession()
  const avatar = useMyAvatar()
  const inputRef = useRef<HTMLInputElement | null>(null)
  const [photo, setPhoto] = useState<File | null>(null)
  const [chosen, setChosen] = useState<FamilyPortrait | null>(null)
  const [failed, setFailed] = useState(false)
  const [choosing, setChoosing] = useState(false)
  const chooserRef = useRef<HTMLButtonElement | null>(null)
  if (!me) return null
  const grownUp = presentationOf(familyViewer(me)) === 'grown-up'

  /** A saved picture is on the disc above; the choices fold away and focus stays beside it. */
  const saved = () => {
    if (!grownUp) return
    chooserRef.current?.focus()
    setChoosing(false)
  }

  const choosePortrait = async (portrait: FamilyPortrait) => {
    setFailed(false)
    setChosen(portrait)
    try {
      await avatar.save(await portraitAsPng(portrait))
      saved()
    } catch {
      setChosen(null)
      setFailed(true)
    }
  }

  const pickPhoto = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (file) setPhoto(file)
  }

  const savePhoto = async (image: Blob) => {
    setFailed(false)
    try {
      await avatar.save(image)
      setChosen(null)
      setPhoto(null)
      saved()
    } catch (error) {
      setFailed(true)
      throw error
    }
  }

  return (
    <>
      <FamilyCard className="fme-identity">
        <FamilyPicture size="hero" />
        <p className="fme-identity-name">{userDisplayLabel(me.user.displayName)}</p>
        <p className="fme-identity-note">{t('picture.seenByFamily')}</p>
        {grownUp ? (
          <FamLink aria-expanded={choosing} onClick={() => setChoosing((open) => !open)} ref={chooserRef}>
            {t('picture.title')}
          </FamLink>
        ) : null}
      </FamilyCard>
      {grownUp && !choosing ? null : <FamilyCard className="fme-pictures" title={grownUp ? undefined : t('picture.title')}>
        <div className="fme-picture-grid">
          {FAMILY_PORTRAITS.map((portrait, index) => (
            <button
              aria-label={t('picture.portrait', { number: index + 1 })}
              aria-pressed={chosen === portrait}
              className="fme-picture-tile"
              disabled={avatar.busy}
              key={portrait}
              onClick={() => void choosePortrait(portrait)}
              type="button"
            >
              <img alt="" height={56} loading="lazy" src={portraitThumbnailUrl(portrait)} width={56} />
            </button>
          ))}
          <button
            className="fme-picture-tile fme-picture-photo"
            disabled={avatar.busy}
            onClick={() => inputRef.current?.click()}
            type="button"
          >
            <svg aria-hidden="true" className="fme-picture-photo-icon" fill="none" stroke="currentColor"
              strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" viewBox="0 0 24 24">
              <path d="M4 8h3l2-3h6l2 3h3a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1z" />
              <circle cx="12" cy="14" r="3.5" />
            </svg>
            <span>{t('picture.photo')}</span>
          </button>
          <input accept="image/*" className="hidden" onChange={pickPhoto} ref={inputRef} type="file" />
        </div>
        {avatar.busy ? <p className="fme-note" role="status">{t('picture.saving')}</p> : null}
        {failed ? <p className="fme-error" role="alert">{t('picture.saveFailed')}</p> : null}
      </FamilyCard>}
      {photo ? (
        <CircleImageCropper
          busy={avatar.busy}
          description={t('picture.cropDescription')}
          file={photo}
          onCancel={() => setPhoto(null)}
          onSave={savePhoto}
          saveLabel={t('picture.usePhoto')}
          shape="rounded"
          title={t('picture.cropTitle')}
        />
      ) : null}
    </>
  )
}
