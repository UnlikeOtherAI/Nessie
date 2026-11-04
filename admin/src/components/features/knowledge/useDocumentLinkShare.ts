import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { pageLink } from '../../../lib/document-link'
import { DocumentLinkShareError, shareDocumentLink } from '../../../lib/share-document-link'
import type { PageHeaderAction } from '../../shared/ResponsivePageHeader'

export type ShareableDocument = { id: string; spaceId: string; title: string }

export const useDocumentLinkShare = (document?: ShareableDocument): {
  action?: PageHeaderAction; message: string | null
} => {
  const { t } = useTranslation('knowledgeContent')
  const [pending, setPending] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const current = useRef(document)
  current.current = document
  useEffect(() => {
    current.current = document
    setMessage(null)
    setPending(false)
    return () => { current.current = undefined }
  }, [document])
  return {
    message,
    action: document ? {
      id: 'share-document-link', icon: 'share', label: t('shareLink'), priority: 90, disabled: pending,
      onSelect: () => {
        const target = document
        const stillCurrent = (): boolean => current.current?.id === target.id
          && current.current?.spaceId === target.spaceId
        setPending(true)
        setMessage(null)
        void shareDocumentLink(target.title, pageLink(target.spaceId, target.id, false))
          .then(result => { if (stillCurrent() && result === 'copied') setMessage(t('shareLinkCopied')) })
          .catch(error => {
            if (stillCurrent()) setMessage(t(error instanceof DocumentLinkShareError && error.code === 'unsupported'
              ? 'shareLinkUpdateApp' : 'shareLinkFailed'))
          })
          .finally(() => { if (stillCurrent()) setPending(false) })
      },
    } : undefined,
  }
}
