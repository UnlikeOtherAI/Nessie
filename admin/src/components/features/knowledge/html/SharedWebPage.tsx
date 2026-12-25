import { useCallback, useMemo, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { DOCUMENT_PUBLIC_LINK_PATHS } from '@nessie/schemas'
import { readSharedDocumentResponse } from '../../../../facades/knowledge/shared-document'
import { SharedDocumentLoading } from '../../../shared/SharedDocumentState'
import { sharedPageFiles } from '../html-file-assets'
import { SealedPageFrame } from './SealedPageFrame'
import { usePageNote } from './usePageNote'

/** Opens where a link on the page leads, beside it: the page is a preview somebody is in the middle of. */
const openLink = (href: string): void => {
  if (/^(?:mailto|tel):/i.test(href)) return window.location.assign(href)
  if (/^https?:\/\//i.test(href) && URL.canParse(href)) window.open(href, '_blank', 'noopener,noreferrer')
}

/** A web page that anybody with its link can open: the page itself, under one line that says whose it is. */
export const SharedWebPage = ({ from, source, title, token }: {
  from?: ReactNode
  source: string
  title: string
  token: string
}) => {
  const { t } = useTranslation('knowledgeContent')
  const [ready, setReady] = useState(false)
  const [said, say] = usePageNote<'formHeld'>()
  const files = useMemo(() => sharedPageFiles((address) =>
    readSharedDocumentResponse(DOCUMENT_PUBLIC_LINK_PATHS.file(encodeURIComponent(token), address))), [token])
  const drawn = useCallback(() => setReady(true), [])
  return <div className="flex h-full min-h-0 flex-col">
    <div className="flex min-h-12 flex-none flex-wrap items-center gap-x-4 gap-y-1 border-b
      border-[color:var(--sep)] px-4 py-2">
      {from}
      <p className={`text-xs sm:ml-auto ${said ? 'font-semibold' : 'text-[color:var(--tx2)]'}`} role="status">
        {t(said ? `htmlWorkbench.${said}` : 'publicLinks.webPage.note')}
      </p>
    </div>
    <div className="relative min-h-0 flex-1">
      <SealedPageFrame files={files} onForm={() => say('formHeld')} onLink={openLink} onReady={drawn} ownBack
        source={source} testId="shared-web-page" title={title} />
      {ready ? null : <div className="absolute inset-0 bg-[color:var(--main)] p-8"><SharedDocumentLoading /></div>}
    </div>
  </div>
}
