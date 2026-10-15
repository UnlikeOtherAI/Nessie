import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { CommsReplyTranslationSource, CommsTranslationResult } from '@nessie/schemas'

import { useTranslateReply } from '../../../facades/comms/translation'
import { FormActions, FormError } from '../../shared/FormActions'
import { Select, Textarea } from '../../shared/FormControls'
import { Dialog } from '../../shared/Dialog'
import { languageName, sharesBaseLanguage } from './LanguagePicker'

/**
 * The review a translated reply goes through before it is sent
 * (docs/standards/clients-translation.md): it opens already translating into
 * the client's language, the person reads or edits the result and presses
 * Send. A reply found to be in the client's language already needs no review
 * and is sent as written. The language is a choice only when the client is
 * known to speak more than one.
 */
export const CommsReplyTranslationDialog = ({
  body,
  conversationId,
  languages,
  onClose,
  onSend,
  onSendOriginal,
  open,
  pending,
  targetLanguage,
}: {
  body: string
  conversationId: string
  languages: string[]
  onClose: () => void
  onSend: (translated: { body: string; source: CommsReplyTranslationSource }) => void
  onSendOriginal: () => void
  open: boolean
  pending: boolean
  targetLanguage: string
}) => {
  const { t, i18n } = useTranslation('comms')
  const { isPending: translating, mutateAsync: translate } = useTranslateReply(conversationId)
  const [language, setLanguage] = useState(targetLanguage)
  const [translatedBody, setTranslatedBody] = useState('')
  const [result, setResult] = useState<CommsTranslationResult | null>(null)
  const [failed, setFailed] = useState(false)
  // The composer hands a fresh callback every render; the translation that is
  // already running must call the latest one without starting again.
  const sendOriginal = useRef(onSendOriginal)
  useEffect(() => { sendOriginal.current = onSendOriginal })

  const run = async (target: string) => {
    setFailed(false)
    setResult(null)
    setTranslatedBody('')
    try {
      const next = await translate({ body, targetLanguage: target })
      if (sharesBaseLanguage(next.sourceLanguage, next.targetLanguage)) {
        sendOriginal.current()
        return
      }
      setResult(next)
      setTranslatedBody(next.body)
    } catch {
      setFailed(true)
    }
  }
  const runRef = useRef(run)
  useEffect(() => { runRef.current = run })
  useEffect(() => {
    if (!open || !targetLanguage) return
    setLanguage(targetLanguage)
    void runRef.current(targetLanguage)
  }, [body, open, targetLanguage])

  const choices = languages.length > 1 ? languages : []
  return (
    <Dialog dismissDisabled={pending || translating} onClose={onClose} open={open}
      size="lg" title={t('translation.replyTitle')}>
      <div className="grid gap-4">
        {choices.length ? (
          <label className="grid gap-2 text-sm font-medium text-[color:var(--tx)]">
            {t('translation.translateInto')}
            <Select disabled={translating || pending}
              onChange={(event) => { setLanguage(event.target.value); void run(event.target.value) }}
              value={language}>
              {choices.map((choice) => (
                <option key={choice} value={choice}>{languageName(choice, i18n.language)}</option>
              ))}
            </Select>
          </label>
        ) : null}
        {translating ? (
          <p className="text-sm text-[color:var(--tx2)]" role="status">{t('translation.translating')}</p>
        ) : null}
        {failed ? (
          <div className="grid justify-items-start gap-2">
            <FormError>{t('translation.translateFailed')}</FormError>
            <button className="admin-button admin-button-secondary admin-button-compact"
              onClick={() => void run(language)} type="button">{t('translation.tryAgain')}</button>
          </div>
        ) : null}
        {result ? (
          <label className="grid gap-2 text-sm font-medium text-[color:var(--tx)]">
            {t('translation.inLanguage', { language: languageName(result.targetLanguage, i18n.language) })}
            <Textarea onChange={(event) => setTranslatedBody(event.target.value)} rows={8} value={translatedBody} />
          </label>
        ) : null}
        <div className="grid gap-1">
          <span className="text-xs font-medium text-[color:var(--tx3)]">{t('translation.yourOriginal')}</span>
          <p className="whitespace-pre-wrap text-sm text-[color:var(--tx2)]">{body}</p>
        </div>
        <FormActions>
          <button className="admin-button admin-button-secondary" disabled={pending} onClick={onClose} type="button">
            {t('translation.cancel')}
          </button>
          <button className="admin-button admin-button-primary"
            disabled={!result || !translatedBody.trim() || pending || translating}
            onClick={() => result && onSend({
              body: translatedBody,
              source: {
                body,
                sourceLanguage: result.sourceLanguage,
                targetLanguage: result.targetLanguage,
              },
            })} type="button">
            {pending ? t('translation.sending') : t('composer.send')}
          </button>
        </FormActions>
      </div>
    </Dialog>
  )
}
