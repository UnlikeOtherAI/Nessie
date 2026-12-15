import { useTranscriptRowState } from '../../primitives/transcript-row-state'
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import type { ConnectedMailMessage, EmailMessageRecord } from '@nessie/schemas'
import { emailTextParts } from './email-text-links'
import { EmailHtmlFrame } from './EmailHtmlFrame'

/**
 * One email's body.
 *
 * The HTML arrives already sanitized — that happens once at ingest, in
 * `@nessie/agent-mail`, so every reader gets the safe form and no future
 * surface has to remember to sanitize. What is left for the client is the
 * *remote content* decision: a remote image in an email is a tracking pixel by
 * default, telling the sender the message was opened, by whom and when. Ingest
 * parks those URLs on `data-blocked-src`, and nothing fetches them until the
 * person reading asks — per message, never as a standing setting.
 */
type RenderableMailMessage = EmailMessageRecord | ConnectedMailMessage

const bodyOf = (message: RenderableMailMessage): { html: string | null; text: string } => {
  if ('bodyFormat' in message) {
    return { html: message.bodyFormat === 'html' ? message.body : null, text: message.bodyFormat === 'text' ? message.body : '' }
  }
  return { html: message.htmlBody, text: message.textBody }
}

export const EmailMessageBody = ({ alwaysLoadImages = false, message, preview = false }: {
  alwaysLoadImages?: boolean
  message: RenderableMailMessage
  preview?: boolean
}) => {
  const { t } = useTranslation('mailConnections')
  const body = bodyOf(message)
  const imageIdentity = `${message.id}:${body.html ?? ''}`
  const [loadedImageIdentity, setLoadedImageIdentity] = useTranscriptRowState<string | null>('mail:loaded-images', null)
  const [darkContrast, setDarkContrast] = useTranscriptRowState<boolean>('mail:dark-contrast', false)
  const ownMessage = alwaysLoadImages
    || ('direction' in message && message.direction === 'outbound')
    || ('providerSent' in message && message.providerSent === true)
  const imagesLoaded = ownMessage || loadedImageIdentity === imageIdentity
  const previewText = useMemo(() => {
    if (!preview) return body.text
    let text = body.text
    if (body.html) {
      const document = new DOMParser().parseFromString(body.html, 'text/html')
      document.querySelectorAll('style').forEach((element) => element.remove())
      document.querySelectorAll('br, p, div, li, tr, h1, h2, h3, blockquote').forEach((element) => element.append('\n'))
      text = document.body.textContent ?? ''
    }
    return text.replace(/\r\n?/g, '\n').replace(/\n(?:[^\S\n]*\n)+/g, '\n\n').trim()
  }, [body.html, body.text, preview])

  const hasBlockedImages = useMemo(
    () => Boolean(body.html?.includes('data-blocked-src=')),
    [body.html],
  )

  const html = useMemo(() => {
    if (!body.html) return null
    if (!imagesLoaded) return body.html
    // The reveal is a rename, not a re-parse: the sanitizer already decided
    // which URLs were allowed to exist at all.
    return body.html.replaceAll('data-blocked-src=', 'src=')
  }, [body.html, imagesLoaded])

  if (preview) return <p className="email-body-preview">{previewText}</p>

  if (!html) {
    return (
      <div className="email-body email-body-text" dir="auto">
        {emailTextParts(body.text).map((part, index) => part.href ? (
          <a href={part.href} key={index} rel="noopener noreferrer nofollow" target="_blank">{part.text}</a>
        ) : part.text)}
      </div>
    )
  }

  return (
    <div>
      {hasBlockedImages && !imagesLoaded ? (
        <div className="email-remote-images">
          <span>{t('mail.remoteImagesBlocked')}</span>
          <button
            className="admin-button admin-button-secondary admin-button-compact"
            onClick={() => setLoadedImageIdentity(imageIdentity)}
            type="button"
          >
            {t('mail.loadImages')}
          </button>
        </div>
      ) : null}
      <div className="mb-1.5 flex justify-end">
        <button
          className="text-xs text-[color:var(--tx3)] hover:text-[color:var(--tx)]"
          onClick={() => setDarkContrast(!darkContrast)}
          type="button"
        >
          {darkContrast ? t('mail.lightPaper') : t('mail.darkContrast')}
        </button>
      </div>
      <EmailHtmlFrame
        darkContrast={darkContrast}
        html={html}
        imagesLoaded={imagesLoaded}
        title={message.subject || t('compose.conversation')}
      />
    </div>
  )
}
