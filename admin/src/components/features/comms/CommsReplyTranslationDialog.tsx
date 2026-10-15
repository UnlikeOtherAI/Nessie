import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { CommsReplyTranslationSource, CommsTranslationResult } from '@nessie/schemas'

import { useTranslateReply } from '../../../facades/comms/translation'
import { FormActions, FormError } from '../../shared/FormActions'
import { Select, Textarea } from '../../shared/FormControls'
import { Dialog } from '../../shared/Dialog'
import { languageName } from './LanguagePicker'

export const CommsReplyTranslationDialog = ({
  body,
  conversationId,
  languages,
  onClose,
  onSend,
  open,
  pending,
  preferredLanguage,
}: {
  body: string
  conversationId: string
  languages: string[]
  onClose: () => void
  onSend: (translated: { body: string; source: CommsReplyTranslationSource }) => void
  open: boolean
  pending: boolean
  preferredLanguage: string | null
}) => {
  const { t, i18n } = useTranslation('comms')
  const translate = useTranslateReply(conversationId)
  const [targetLanguage, setTargetLanguage] = useState(preferredLanguage ?? languages[0] ?? '')
  const [translatedBody, setTranslatedBody] = useState('')
  const [result, setResult] = useState<CommsTranslationResult | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    if (!open) return
    setTargetLanguage(preferredLanguage ?? languages[0] ?? '')
    setTranslatedBody('')
    setResult(null)
    setError('')
  }, [body, languages, open, preferredLanguage])
  const prepare = async () => {
    if (!body.trim() || !targetLanguage) return
    setError('')
    try {
      const result = await translate.mutateAsync({ body, targetLanguage })
      setTranslatedBody(result.body)
      setResult(result)
    } catch {
      setError(t('translation.translateFailed'))
    }
  }
  return (
    <Dialog dismissDisabled={pending || translate.isPending} onClose={onClose} open={open}
      size="lg" title={t('translation.reviewReplyTitle')}>
      <div className="grid gap-4">
        <p className="text-sm text-[color:var(--tx2)]">{t('translation.reviewReplyDescription')}</p>
        <label className="grid gap-2 text-sm font-medium text-[color:var(--tx)]">
          {t('translation.translateInto')}
          <Select disabled={translate.isPending || Boolean(translatedBody)}
            onChange={(event) => setTargetLanguage(event.target.value)} value={targetLanguage}>
            {languages.map((language) => (
              <option key={language} value={language}>{languageName(language, i18n.language)}</option>
            ))}
          </Select>
        </label>
        <div className="grid gap-1">
          <span className="text-sm font-medium text-[color:var(--tx)]">{t('translation.yourOriginal')}</span>
          <p className="whitespace-pre-wrap rounded-lg bg-[color:var(--overlay)] p-3 text-sm text-[color:var(--tx2)]">
            {body}
          </p>
        </div>
        {translatedBody ? (
          <label className="grid gap-2 text-sm font-medium text-[color:var(--tx)]">
            {t('translation.translatedReply')}
            <Textarea onChange={(event) => setTranslatedBody(event.target.value)} rows={8} value={translatedBody} />
          </label>
        ) : null}
        <FormError>{error}</FormError>
        <FormActions>
          <button className="admin-button admin-button-secondary" onClick={onClose} type="button">
            {t('translation.cancel')}
          </button>
          {!translatedBody ? (
            <button className="admin-button admin-button-primary" disabled={!targetLanguage || translate.isPending}
              onClick={() => void prepare()} type="button">
              {translate.isPending ? t('translation.translating') : t('translation.translateReply')}
            </button>
          ) : (
            <button className="admin-button admin-button-primary" disabled={!translatedBody.trim() || pending || !result}
              onClick={() => result && onSend({
                body: translatedBody,
                source: {
                  body,
                  sourceLanguage: result.sourceLanguage,
                  targetLanguage: result.targetLanguage,
                },
              })} type="button">
              {pending ? t('translation.sending') : t('translation.sendTranslated')}
            </button>
          )}
        </FormActions>
      </div>
    </Dialog>
  )
}
