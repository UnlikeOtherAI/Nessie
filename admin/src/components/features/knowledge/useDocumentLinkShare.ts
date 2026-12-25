import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { pageLink } from '../../../lib/document-link'
import { DocumentLinkShareError, shareDocumentLink } from '../../../lib/share-document-link'
import type { PageHeaderButtonAction } from '../../shared/ResponsivePageHeader'
import type { KnowledgePageKind } from '../../../facades/knowledge/hooks'

export type ShareableDocument = {
  id: string; spaceId: string; title: string; kind?: KnowledgePageKind; sharedByLink?: boolean
}

export const useDocumentLinkShare = (document?: ShareableDocument): {
  action?: PageHeaderButtonAction; message: string | null
} => {
  const { t } = useTranslation('knowledgeContent')
  const [pending, setPending] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const key = document ? `${document.spaceId}:${document.id}` : ''
  const current = useRef(key)
  const request = useRef<AbortController | null>(null)
  current.current = key
  useEffect(() => {
    current.current = key
    setMessage(null)
    setPending(false)
    return () => { current.current = ''; request.current?.abort() }
  }, [key])
  return {
    message,
    action: document ? {
      id: 'share-document-link', icon: 'lock', label: t('publicLinks.internalLink'), title: t('shareLinkHint'),
      priority: 90, disabled: pending,
      onSelect: () => {
        const target = document
        const stillCurrent = (): boolean => current.current === key
        const controller = new AbortController()
        request.current = controller
        setPending(true)
        setMessage(null)
        void shareDocumentLink(target.title, pageLink(target.spaceId, target.id, false), controller.signal)
          .then(result => { if (stillCurrent() && result === 'copied') setMessage(t('shareLinkCopied')) })
          .catch(error => {
            if (controller.signal.aborted) return
            if (stillCurrent()) setMessage(t(error instanceof DocumentLinkShareError && error.code === 'unsupported'
              ? 'shareLinkUpdateApp' : 'shareLinkFailed'))
          })
          .finally(() => { if (stillCurrent()) setPending(false) })
      },
    } : undefined,
  }
}
