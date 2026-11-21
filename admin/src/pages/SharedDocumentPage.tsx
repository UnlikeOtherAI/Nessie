import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { useParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { DOCUMENT_PUBLIC_LINK_PATHS, type SharedDocumentView } from '@nessie/schemas'
import { IdentityTile } from '../components/primitives/IdentityTile'
import { SkeletonBlock } from '../components/primitives/Skeleton'
import { ImagePdfPreview } from '../components/shared/ImagePdfPreview'
import { MessageMarkdown } from '../components/shared/MessageMarkdown'
import { MediaPlayer } from '../components/shared/StreamingMediaPreview'
import {
  readSharedDocumentResponse, sharedDocumentAddress, sharedDocumentContentPath,
  useSharedDocumentContent, useSharedDocumentView,
} from '../facades/knowledge/shared-document'
import { useTenantHost } from '../facades/team/tenant-host'
import { formatBytes } from '../lib/format-bytes'
import { teamDirectoryImageUrl } from '../lib/team-avatar'
import { saveBrowserDownloadBlob } from '../lib/uploads'

const SharedLoading = () => {
  const { t } = useTranslation('knowledgeContent')
  return <div aria-label={t('publicLinks.loading')} className="grid gap-4 py-4" role="status">
    <SkeletonBlock className="h-9 w-2/3" />
    <SkeletonBlock className="h-4 w-full" />
    <SkeletonBlock className="h-4 w-4/5" />
  </div>
}

const renderSharedLink = ({ href, children }: { href?: string; children: ReactNode }) => {
  if (!href || !/^https?:\/\//i.test(href) || !URL.canParse(href)) return children
  const destination = new URL(href)
  if (/\/(?:knowledge-base|documents|shared)(?:\/|$)/i.test(destination.pathname)) return children
  return <a href={destination.href} rel="noreferrer" target="_blank">{children}</a>
}

const SharedBody = ({ token, viewer, title, fail }: {
  token: string; viewer: 'markdown' | 'pdf' | 'image'; title: string; fail: () => void
}) => {
  const content = useSharedDocumentContent(token, viewer)
  const [source, setSource] = useState<{ blob: Blob; url: string } | null>(null)
  useEffect(() => {
    if (content.isError) fail()
  }, [content.isError, fail])
  useEffect(() => {
    if (!(content.data instanceof Blob)) return
    const blob = content.data
    const url = URL.createObjectURL(blob)
    setSource({ blob, url })
    return () => URL.revokeObjectURL(url)
  }, [content.data])
  if (typeof content.data === 'string') {
    const attachmentPrefix = DOCUMENT_PUBLIC_LINK_PATHS.attachment(encodeURIComponent(token), '')
    return <article className="w-full min-w-0 break-words">
      <MessageMarkdown renderDiagrams={false} resolveAttachmentImages={false} skipHtml
        renderInlineText={text => text} renderLink={renderSharedLink}
        renderImage={({ src, alt }) => src?.startsWith(attachmentPrefix)
          && /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(src.slice(attachmentPrefix.length))
          ? <img alt={alt ?? ''} className="my-3 h-auto max-w-full rounded" loading="lazy"
              onError={fail} referrerPolicy="no-referrer" src={sharedDocumentAddress(src)} />
          : alt}>
        {content.data}
      </MessageMarkdown>
    </article>
  }
  return source && source.blob === content.data
    ? <ImagePdfPreview kind={viewer === 'image' ? 'image' : 'pdf'} onError={fail} publicRead title={title} url={source.url} />
    : <SharedLoading />
}

const SharedDownload = ({ token, view, fail }: { token: string; view: SharedDocumentView; fail: () => void }) => {
  const { t } = useTranslation('knowledgeContent')
  const [pending, setPending] = useState(false)
  const lifetime = useRef<AbortController | null>(null)
  useEffect(() => () => lifetime.current?.abort(), [])
  const download = async () => {
    const request = new AbortController()
    lifetime.current = request
    setPending(true)
    try {
      const response = await readSharedDocumentResponse(sharedDocumentContentPath(token), request.signal)
      const blob = await response.blob()
      if (!request.signal.aborted) saveBrowserDownloadBlob(blob, view.title)
    } catch {
      if (!request.signal.aborted) fail()
    } finally {
      if (!request.signal.aborted) setPending(false)
    }
  }
  return <div className="flex flex-wrap items-center justify-between gap-4">
    {view.sizeBytes !== null ? <p className="text-sm text-[color:var(--tx2)]">{formatBytes(Number(view.sizeBytes))}</p> : null}
    <button className="admin-button admin-button-primary min-h-11!" disabled={pending} onClick={download} type="button">
      {t(pending ? 'publicLinks.downloading' : 'publicLinks.download')}
    </button>
  </div>
}

const SharedDocument = ({ token }: { token: string }) => {
  const { t } = useTranslation('knowledgeContent')
  const host = useTenantHost().data
  const organisation = host?.kind ? host.organisation : null
  const query = useSharedDocumentView(token)
  const [failed, setFailed] = useState(false)
  const fail = useCallback(() => setFailed(true), [])
  const unavailable = failed || query.isError
  const view = query.data
  const iconUrl = teamDirectoryImageUrl(organisation?.iconUrl ?? undefined)
  const title = unavailable ? t('publicLinks.unavailable') : view?.title ?? t('publicLinks.loading')
  useEffect(() => { document.title = title }, [title])
  const wide = !unavailable && view && ['pdf', 'image', 'video'].includes(view.viewer)
  return (
    <main className="h-dvh overflow-y-auto bg-[color:var(--main)] text-[color:var(--tx)]">
      <meta name="robots" content="noindex" />
      <meta name="referrer" content="no-referrer" />
      <div className={`mx-auto w-full px-[var(--page-gutter)] py-8 sm:py-12 ${wide ? 'max-w-5xl' : 'max-w-2xl'}`}>
        {organisation ? <header className="mb-6 flex items-center gap-3">
          {iconUrl ? <IdentityTile fit="contain" imageUrl={iconUrl} label={organisation.name}
            fallback={{ kind: 'initials', text: organisation.name.slice(0, 1) }} size={44} /> : null}
          <span className="text-base font-semibold">{organisation.name}</span>
        </header> : null}
        {unavailable ? <>
          <h1 className="text-2xl font-semibold">{t('publicLinks.unavailable')}</h1>
          <p className="mt-2 text-[color:var(--tx2)]">{t('publicLinks.askSender')}</p>
        </> : view ? <>
          <h1 className="mb-6 break-words border-b border-[color:var(--sep)] pb-4 text-2xl font-semibold sm:text-4xl">{view.title}</h1>
          {view.viewer === 'download' ? <SharedDownload fail={fail} token={token} view={view} />
            : view.viewer === 'audio' || view.viewer === 'video' ? (
              <MediaPlayer filename={view.title} kind={view.viewer} onError={fail}
                source={sharedDocumentAddress(sharedDocumentContentPath(token))} />
            ) : <SharedBody fail={fail} title={view.title} token={token} viewer={view.viewer} />}
        </> : <SharedLoading />}
      </div>
    </main>
  )
}

export const SharedDocumentPage = () => {
  const { token = '' } = useParams()
  return <SharedDocument key={token} token={token} />
}
