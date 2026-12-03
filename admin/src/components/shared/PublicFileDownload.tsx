import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { downloadSharedFile, requestDownloadCode, sharedDocumentIsMissing } from '../../facades/knowledge/shared-document'
import { saveBrowserDownloadBlob } from '../../lib/uploads'

export const PublicFileDownload = ({ token, verifyEmail, title }: {
  token: string; verifyEmail: boolean; title: string
}) => {
  const { t } = useTranslation('knowledgeContent')
  const [code, setCode] = useState('')
  const [pending, setPending] = useState(false)
  const [notice, setNotice] = useState('')
  const [gone, setGone] = useState(false)
  const act = async (sendCode: boolean) => {
    setPending(true)
    setNotice('')
    try {
      if (sendCode) {
        await requestDownloadCode(token)
        setNotice(t('downloads.checkInbox'))
      } else {
        const file = await downloadSharedFile(token, code.trim())
        saveBrowserDownloadBlob(file.blob, file.filename ?? title)
        setNotice(t('downloads.started'))
      }
    } catch (error) {
      if (sharedDocumentIsMissing(error)) {
        setGone(true)
        setNotice(t('publicLinks.unavailable'))
      } else {
        setNotice(t(sendCode ? 'downloads.mailFailed' : verifyEmail ? 'downloads.codeFailed' : 'publicLinks.temporaryFailure'))
      }
    } finally { setPending(false) }
  }
  return <div className="grid gap-4 rounded-lg border border-[color:var(--sep)] bg-[color:var(--panel)] p-5">
    {verifyEmail && <>
      <p>{t('downloads.verify')}</p>
      <button className="admin-button admin-button-secondary min-h-11 justify-self-start" disabled={pending || gone}
        type="button" onClick={() => void act(true)}>{t('downloads.sendCode')}</button>
      <label className="grid gap-1 text-sm">{t('downloads.code')}
        <input className="admin-input min-h-11" value={code} autoComplete="one-time-code" maxLength={32}
          autoCapitalize="none" spellCheck={false} onChange={e => setCode(e.target.value)} />
      </label>
    </>}
    <button className="admin-button admin-button-primary min-h-11 justify-self-start" type="button"
      disabled={pending || gone || (verifyEmail && !code.trim())} onClick={() => void act(false)}>{t('publicLinks.download')}</button>
    <p aria-live="polite" className="empty:hidden text-sm">{notice}</p>
  </div>
}
