import './email-composer.css'
import { Suspense, useId, useState, type ReactNode } from 'react'
import { parseEmailDocumentAddress, parseEmailPictureSource } from '@nessie/schemas'
import { lazyDoorway } from '../../../hooks/lazy-doorway'
import { SkeletonBlock } from '../../primitives/Skeleton'
import { MarkdownDocumentCard } from '../markdown-editor/MarkdownDocumentCard'
import { MarkdownPicture } from '../markdown-editor/MarkdownPicture'
import { EmailMediaReviewContext } from '../markdown-editor/email-media-review-context'
import { MessageMarkdown } from '../MessageMarkdown'
import { EmailAddressChipsInput } from './EmailAddressChipsInput'
import { EmailMediaInsert } from './EmailMediaInsert'
import { EmailMediaNotice } from './EmailMediaNotice'
import type { EmailComposerMedia } from './email-composer-media'
import type { EmailMediaReview } from './use-email-media-check'

const MarkdownEditor = lazyDoorway(() =>
  import('../markdown-editor/MarkdownEditor').then((m) => m.MarkdownEditor))

export type { EmailComposerMedia } from './email-composer-media'

const readPicture = ({ src, alt }: { src?: string; alt?: string }) =>
  src && parseEmailPictureSource(src) ? <MarkdownPicture alt={alt} src={src} /> : undefined
/**
 * One line of the letter's head: From, To, Cc, Bcc or the subject. With
 * `onChange` it is a field; without, it is the value as text, so a frozen
 * approval never shows a box that looks editable and is not.
 */
export type EmailComposerField = {
  key: string
  label: string
  value: string
  onChange?: (value: string) => void
  /** A second, quieter line under a read-only value: the address under a name. */
  detail?: string
  error?: string
  /** A control the row holds instead of its text field — the sender picker. */
  control?: ReactNode
  inputType?: 'email' | 'text' | 'chips'
  inputMode?: 'email'
  maxLength?: number
  placeholder?: string
  required?: boolean
}

export type EmailComposerBody = {
  value: string
  /** Absent: the body is read, not edited. */
  onChange?: (value: string) => void
  onSubmitShortcut?: () => void
  /** The body's accessible name. */
  label: string
  /**
   * `rich` writes Markdown with the formatting toolbar, and the server sends it
   * as formatted email. `plain` is a text field, for a mailbox whose drafts
   * carry plain text only (Gmail).
   */
  format?: 'rich' | 'plain'
  placeholder?: string
  maxLength?: number
  error?: string
  /** Help under the body: what the merge fields are, how much of the limit is used. */
  help?: string
  /**
   * Puts the editor's Markdown into the caller's spelling before it is
   * stored — outreach merge fields, which Markdown escapes. The editor keeps
   * its own spelling meanwhile, so the caret never moves.
   */
  normalize?: (markdown: string) => string
}

/**
 * The one email surface (docs/standards/email-composer.md): the address rows,
 * the subject, the body and the company signature it will leave with, in one
 * frame, wherever an email is written or reviewed — the Outbox, Mail, a
 * Clients email, an outreach batch, a chat card. The body never starts
 * shorter than a real email and grows with it.
 */
export const EmailComposer = ({
  attachments, body, cc, disabled = false, fields, media, mediaReview, sharedMedia, signature, summarizeSharing, testId,
}: {
  /** Files going with the email, drawn inside the frame under the signature. */
  attachments?: ReactNode
  body: EmailComposerBody
  /** An optional Cc row, revealed directly below To. */
  cc?: EmailComposerField
  disabled?: boolean
  fields: readonly EmailComposerField[]
  /** Enables Picture, Video and Document in an editable rich body. */
  media?: EmailComposerMedia
  /** The server's media review, shared with the surface's Send controls. */
  mediaReview?: EmailMediaReview
  /** Shows the recipient's access line on cards in an answered message. */
  sharedMedia?: boolean
  /** The signature block (`ComposerSignature`), drawn under the body as it will be sent. */
  signature?: ReactNode
  summarizeSharing?: boolean
  testId?: string
}) => {
  const id = useId()
  const [showCc, setShowCc] = useState(false)
  const ccVisible = showCc || Boolean(cc?.value)
  const editable = Boolean(body.onChange)
  const format = body.format ?? 'rich'
  return (
    <div className="email-composer" data-settled={editable ? undefined : 'true'} data-testid={testId}>
      {fields.map((field) => field.key === 'to' && cc ? (
        <div key={field.key}>
          <ComposerRow disabled={disabled} field={field} id={`${id}-to`}
            labelAction={cc.onChange && !ccVisible ? (
              <button aria-controls={`${id}-cc-row`} aria-expanded={false}
                className="email-composer-cc-button" disabled={disabled}
                onClick={() => {
                  setShowCc(true)
                  requestAnimationFrame(() => document.getElementById(`${id}-cc`)?.focus())
                }}
                type="button">{cc.label}</button>
            ) : undefined} />
          <div aria-hidden={!ccVisible} className="email-composer-cc" data-open={ccVisible}
            id={`${id}-cc-row`} inert={!ccVisible}>
            <div>
              <ComposerRow disabled={disabled} field={cc} id={`${id}-cc`} />
            </div>
          </div>
        </div>
      ) : <ComposerRow disabled={disabled} field={field} id={`${id}-${field.key}`} key={field.key} />)}
      <EmailMediaReviewContext.Provider value={mediaReview}>
      <div className="email-composer-body">
        {!editable ? (
          <div className="email-composer-read" aria-label={body.label} role="document">
            {format === 'rich' && body.value.trim() ? (
              <div className="kb-prose">
                <MessageMarkdown renderImage={readPicture} renderInlineText={(text) => text}
                  renderStandaloneLink={({ href, text }) => parseEmailDocumentAddress(href)
                    ? <MarkdownDocumentCard href={href} shared={sharedMedia} title={text} /> : undefined}>
                  {body.value}
                </MessageMarkdown>
              </div>
            ) : <p className="whitespace-pre-wrap">{body.value}</p>}
          </div>
        ) : format === 'rich' ? (
          <RichBody body={body} disabled={disabled} media={media} />
        ) : (
          <textarea
            aria-label={body.label}
            className="email-composer-plain"
            disabled={disabled}
            maxLength={body.maxLength}
            onChange={(event) => body.onChange?.(event.target.value)}
            onKeyDown={(event) => {
              if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
                event.preventDefault()
                body.onSubmitShortcut?.()
              }
            }}
            placeholder={body.placeholder}
            value={body.value}
          />
        )}
        {body.error ? <span className="email-composer-error px-3 pb-2" role="alert">{body.error}</span> : null}
        {body.help && editable ? <span className="block px-3 pb-2 text-xs text-[color:var(--tx3)]">{body.help}</span> : null}
      </div>
      </EmailMediaReviewContext.Provider>
      {signature ? <div className="email-composer-signature">{signature}</div> : null}
      {attachments ? <div className="email-composer-attachments">{attachments}</div> : null}
      {mediaReview ? <div className="px-3 py-2 empty:hidden">
        <EmailMediaNotice review={mediaReview} summarizeSharing={summarizeSharing} />
      </div> : null}
    </div>
  )
}

const RichBody = ({ body, disabled, media }: {
  body: EmailComposerBody; disabled: boolean; media?: EmailComposerMedia
}) => {
  const normalize = body.normalize
  // What the editor last wrote, in its own spelling; shown while the stored value is still its normalized form.
  const [written, setWritten] = useState(body.value)
  const value = normalize && normalize(written) === body.value ? written : body.value
  return (
    <Suspense fallback={<SkeletonBlock className="m-3 h-40 w-auto rounded-md" />}>
      <MarkdownEditor
        ariaLabel={body.label}
        disabled={disabled}
        documentCards={Boolean(media)}
        onChange={(markdown) => {
          setWritten(markdown)
          body.onChange?.(normalize ? normalize(markdown) : markdown)
        }}
        onSubmitShortcut={body.onSubmitShortcut}
        onUploadImage={media?.uploadPicture}
        pictureControls={Boolean(media)}
        placeholder={body.placeholder}
        renderInsertControls={media ? (editor) => <EmailMediaInsert editor={editor} media={media} /> : undefined}
        value={value}
      />
    </Suspense>
  )
}

const ComposerRow = ({ disabled, field, id, labelAction }: {
  disabled: boolean; field: EmailComposerField; id: string; labelAction?: ReactNode
}) => {
  const subject = field.key === 'subject'
  return (
    <div className={`email-composer-row${subject ? ' email-composer-subject' : ''}`
      + (labelAction ? ' email-composer-row-with-action' : '')}
      data-invalid={field.error ? 'true' : undefined}>
      <label className="email-composer-label" htmlFor={field.onChange && !field.control ? id : undefined}>
        {field.label}{field.required && field.onChange ? <span aria-hidden="true"> *</span> : null}
      </label>
      {field.control ? <div className="min-w-0 flex-1">{field.control}</div> : field.onChange && field.inputType === 'chips' ? (
        <EmailAddressChipsInput
          disabled={disabled}
          error={field.error}
          id={id}
          onChange={field.onChange}
          placeholder={field.placeholder}
          required={field.required}
          value={field.value}
        />
      ) : field.onChange ? (
        <span className="flex min-w-0 flex-1 flex-col">
          <input
            aria-describedby={field.error ? `${id}-error` : undefined}
            aria-invalid={field.error ? true : undefined}
            className="email-composer-input"
            disabled={disabled}
            id={id}
            inputMode={field.inputMode}
            maxLength={field.maxLength}
            onChange={(event) => field.onChange?.(event.target.value)}
            placeholder={field.placeholder}
            // Required is said, never enforced by the browser: each form validates when it is sent.
            aria-required={field.required || undefined}
            type={field.inputType ?? 'text'}
            value={field.value}
          />
          {field.error ? <span className="email-composer-error" id={`${id}-error`} role="alert">{field.error}</span> : null}
        </span>
      ) : (
        <span className="email-composer-value">
          {field.value}
          {field.detail ? <span className="email-composer-value-detail">{field.detail}</span> : null}
        </span>
      )}
      {labelAction}
    </div>
  )
}
