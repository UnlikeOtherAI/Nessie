import { useEffect, useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'

import type { HumanBrowserInput } from '../../../../facades/browser-cloud/hooks'
import { Icon } from '../../../primitives/icons'

type FloatingBrowserToolbarProps = {
  canDrive: boolean
  pageUrl: string | null
  send: (input: HumanBrowserInput) => void
}

/** The page's address as a person reads it: the site, then the rest, quieter. */
const splitAddress = (url: string | null): { host: string; rest: string; secure: boolean } | null => {
  if (!url) return null
  try {
    const parsed = new URL(url)
    const rest = `${parsed.pathname === '/' ? '' : parsed.pathname}${parsed.search}`
    return { host: parsed.host, rest, secure: parsed.protocol === 'https:' }
  } catch {
    return { host: url, rest: '', secure: false }
  }
}

/**
 * Back, Forward, Reload and the address, as one row of browser chrome.
 *
 * Watching, the address is the page's own and the buttons rest. Driving, the
 * address becomes a field: an HTTPS address and Return go there, anything
 * else is refused where it was typed. Leaving the field without going
 * anywhere puts the page's own address back.
 */
export const FloatingBrowserToolbar = ({ canDrive, pageUrl, send }: FloatingBrowserToolbarProps) => {
  const { t } = useTranslation('browserCloud')
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState('')
  const [invalid, setInvalid] = useState(false)
  const field = useRef<HTMLInputElement | null>(null)
  const address = splitAddress(pageUrl)

  useEffect(() => {
    if (!canDrive) setEditing(false)
  }, [canDrive])
  useEffect(() => {
    if (editing) field.current?.select()
  }, [editing])

  const submit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault()
    const candidate = draft.trim()
    let valid = false
    try { valid = new URL(candidate).protocol === 'https:' } catch { /* not an address */ }
    setInvalid(!valid)
    if (!valid) return
    send({ type: 'navigate', url: candidate })
    setEditing(false)
  }

  return (
    <div className="fb-toolbar">
      <div className="fb-nav">
        <button aria-label={t('navigation.back')} className="fb-icon-button" disabled={!canDrive}
          onClick={() => send({ type: 'back' })} title={t('navigation.back')} type="button">
          <Icon name="arrowLeft" size="md" />
        </button>
        <button aria-label={t('navigation.forward')} className="fb-icon-button" disabled={!canDrive}
          onClick={() => send({ type: 'forward' })} title={t('navigation.forward')} type="button">
          <Icon name="arrowRight" size="md" />
        </button>
        <button aria-label={t('navigation.reload')} className="fb-icon-button" disabled={!canDrive}
          onClick={() => send({ type: 'reload' })} title={t('navigation.reload')} type="button">
          <Icon name="refresh" size="sm" />
        </button>
      </div>
      {editing ? (
        <form className="fb-address" data-invalid={invalid ? 'true' : 'false'} noValidate onSubmit={submit}
          onBlur={event => {
            if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setEditing(false)
          }}>
          <label className="sr-only" htmlFor="floating-browser-address">{t('navigation.address')}</label>
          <input
            aria-invalid={invalid || undefined}
            className="fb-address-input"
            id="floating-browser-address"
            inputMode="url"
            onChange={(event) => {
              setDraft(event.target.value)
              setInvalid(false)
            }}
            onKeyDown={(event) => {
              if (event.key === 'Escape') setEditing(false)
            }}
            placeholder="https://"
            ref={field}
            spellCheck={false}
            type="text"
            value={draft}
          />
          <button className="fb-icon-button" aria-label={t('navigation.go')} title={t('navigation.go')}
            disabled={!canDrive} onMouseDown={event => event.preventDefault()} type="submit">
            <Icon name="arrowRight" size="md" />
          </button>
          {invalid ? <span className="sr-only" role="alert">{t('navigation.invalidAddress')}</span> : null}
        </form>
      ) : (
        <button
          aria-label={t('navigation.address')}
          className="fb-address"
          disabled={!canDrive}
          onClick={() => {
            setDraft(pageUrl ?? '')
            setInvalid(false)
            setEditing(true)
          }}
          title={pageUrl ?? undefined}
          type="button"
        >
          {address?.secure ? <Icon name="lock" size="xs" /> : <Icon name="circleInfo" size="xs" />}
          <span className="fb-address-text">
            <span className="fb-address-host">{address?.host ?? t('navigation.newTab')}</span>
            {address?.rest ? <span className="fb-address-rest">{address.rest}</span> : null}
          </span>
        </button>
      )}
    </div>
  )
}
