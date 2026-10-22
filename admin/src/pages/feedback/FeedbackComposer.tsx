import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Dialog } from '../../components/shared/Dialog'
import { FormActions, FormError } from '../../components/shared/FormActions'
import { FormField } from '../../components/shared/FormField'
import { Input, Textarea } from '../../components/shared/FormControls'
import { EMPTY_FORM_ERRORS, toFormErrors, type FormErrors } from '../../facades/forms/form-errors'
import { useCreateFeedback } from '../../facades/feedback/hooks'
import { uploadAttachment } from '../../lib/uploads'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { useShakeFeedback } from '../../providers/ShakeFeedbackContext'

export const FeedbackComposer = ({ onClose, onSubmitted, open }: {
  onClose: () => void; onSubmitted: () => void; open: boolean
}) => {
  const { t } = useTranslation('feedback')
  const { t: commonT } = useTranslation('common')
  const { token } = useAuthSession()
  const createFeedback = useCreateFeedback()
  const { screenshot, setScreenshot } = useShakeFeedback()
  const inputRef = useRef<HTMLInputElement | null>(null)
  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')
  const [file, setFile] = useState<File | null>(null)
  const [previewUrl, setPreviewUrl] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [formErrors, setFormErrors] = useState<FormErrors>(EMPTY_FORM_ERRORS)

  const busy = submitting || createFeedback.isPending
  const canSubmit = !busy

  // A device shake delivers a screenshot via the native shell bridge; pick it up
  // as the attachment and clear it from the shared context.
  useEffect(() => {
    if (screenshot) {
      setFile(screenshot)
      setScreenshot(null)
    }
  }, [screenshot, setScreenshot])

  // Build an object URL so image attachments (screenshots, etc.) preview inline.
  useEffect(() => {
    if (!file || !file.type.startsWith('image/')) {
      setPreviewUrl(null)
      return
    }
    const url = URL.createObjectURL(file)
    setPreviewUrl(url)
    return () => URL.revokeObjectURL(url)
  }, [file])

  const handleFileChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const next = event.target.files?.[0] ?? null
    event.target.value = ''
    setFile(next)
  }

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!canSubmit) return
    const requiredErrors: Record<string, string> = {}
    if (!title.trim()) requiredErrors.title = commonT('required')
    if (!body.trim()) requiredErrors.body = commonT('required')
    if (Object.keys(requiredErrors).length > 0) {
      setFormErrors({ fieldErrors: requiredErrors, formError: undefined })
      return
    }
    setSubmitting(true)
    setFormErrors(EMPTY_FORM_ERRORS)
    try {
      let attachmentId: string | null = null
      if (file) {
        const attachment = await uploadAttachment(file, token)
        attachmentId = attachment.id
      }
      await createFeedback.mutateAsync({ title: title.trim(), body: body.trim(), attachmentId })
      setTitle('')
      setBody('')
      setFile(null)
      onSubmitted()
    } catch (submitError) {
      setFormErrors(toFormErrors(submitError))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Dialog dismissDisabled={busy} onClose={onClose} open={open} size="lg" title={t('compose.heading')}>
      <form noValidate onSubmit={handleSubmit}>
        <div className="mt-2 text-sm text-[color:var(--tx2)]">
          {t('compose.description')}
        </div>

        <FormField className="mt-4" error={formErrors.fieldErrors.title} label={t('compose.title')} required>
          <Input
            maxLength={200}
            onChange={(event) => {
              const value = event.target.value
              setTitle(value)
              if (value.trim()) setFormErrors((current) => ({ ...current, fieldErrors: { ...current.fieldErrors, title: '' } }))
            }}
            placeholder={t('compose.titlePlaceholder')}
            type="text"
            value={title}
          />
        </FormField>

        <FormField className="mt-3" error={formErrors.fieldErrors.body} label={t('compose.details')} required>
          <Textarea
            className="min-h-[120px]"
            maxLength={20000}
            onChange={(event) => {
              const value = event.target.value
              setBody(value)
              if (value.trim()) setFormErrors((current) => ({ ...current, fieldErrors: { ...current.fieldErrors, body: '' } }))
            }}
            placeholder={t('compose.detailsPlaceholder')}
            value={body}
          />
        </FormField>

        <div className="mt-3 flex flex-wrap items-center gap-3">
          <button
            className="admin-button admin-button-secondary"
            disabled={busy}
            onClick={() => inputRef.current?.click()}
            type="button"
          >
            {file ? t('compose.changeAttachment') : t('compose.attachFile')}
          </button>
          {file && (
            <div className="flex items-center gap-2">
              {previewUrl && (
                <img
                  alt={t('compose.attachmentPreview')}
                  className="h-14 w-14 rounded-md border border-[color:var(--sep)] object-cover"
                  src={previewUrl}
                />
              )}
              <span className="text-xs text-[color:var(--tx2)]">
                {previewUrl ? file.name : `📎 ${file.name}`}
                <button
                  className="ml-2 text-[color:var(--lnk)] hover:underline"
                  onClick={() => setFile(null)}
                  type="button"
                >
                  {t('compose.remove')}
                </button>
              </span>
            </div>
          )}
          <input className="hidden" onChange={handleFileChange} ref={inputRef} type="file" />
        </div>

        <FormError className="mt-3">{formErrors.formError}</FormError>

        <FormActions className="mt-4">
          <button className="admin-button admin-button-primary" disabled={!canSubmit} type="submit">
            {busy ? t('compose.sending') : t('compose.heading')}
          </button>
        </FormActions>
      </form>
    </Dialog>
  )
}
