import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { useParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import {
  DOCUMENT_PUBLIC_LINK_PATHS, evaluateOrganizationTheme, organizationThemeCss, type SharedDocumentView,
} from '@nessie/schemas'
import { PublicFileDownload } from '../components/shared/PublicFileDownload'
import { IdentityTile } from '../components/primitives/IdentityTile'
import { ImagePdfPreview } from '../components/shared/ImagePdfPreview'
import { MessageMarkdown } from '../components/shared/MessageMarkdown'
import { SharedDocumentFailure, SharedDocumentLoading } from '../components/shared/SharedDocumentState'
import { MediaPlayer } from '../components/shared/StreamingMediaPreview'
import {
  readSharedDocumentResponse, sharedDocumentAddress, sharedDocumentContentPath, sharedDocumentIsMissing,
  useSharedDocumentContent, useSharedDocumentView,
} from '../facades/knowledge/shared-document'
import { useTenantHost } from '../facades/team/tenant-host'
import { fileExtension } from '../components/shared/file-icons'
import { formatBytes } from '../lib/format-bytes'
import { writeOrganizationStyle } from '../lib/organization-theme-style'
import { teamDirectoryImageUrl } from '../lib/team-avatar'
import { DEFAULT_THEME } from '../providers/theme-resolution'

const SharedWebPage = lazy(() => import('../components/features/knowledge/html/SharedWebPage')
  .then((module) => ({ default: module.SharedWebPage })))

const renderSharedLink = ({ href, children }: { href?: string; children: ReactNode }) => {
  if (!href || !/^https?:\/\//i.test(href) || !URL.canParse(href)) return children
  const destination = new URL(href)
  if (/\/(?:knowledge-base|documents|shared)(?:\/|$)/i.test(destination.pathname)) return children
  return <a href={destination.href} rel="noreferrer" target="_blank">{children}</a>
}

const SharedPicture = ({ url, description, inline = false }: {
  url: string; description: string; inline?: boolean
}) => {
  const { t } = useTranslation('knowledgeContent')
  const [failed, setFailed] = useState(false)
  if (failed) return <span className="my-3 grid gap-1 rounded-md bg-[var(--panel)] p-4 text-[color:var(--tx2)]">
    <span className="font-medium">{t('publicLinks.pictureNotShown')}</span>
    {description && <span>{description}</span>}
  </span>
  const onError = () => setFailed(true)
  return inline
    ? <img alt={description} className="my-3 h-auto max-w-full rounded" loading="lazy"
      onError={onError} referrerPolicy="no-referrer" src={url} />
    : <ImagePdfPreview kind="image" title={description} url={url} onError={onError} publicRead />
}

const SharedMarkdown = ({ token, text }: { token: string; text: string }) => {
  const attachmentPrefix = DOCUMENT_PUBLIC_LINK_PATHS.attachment(token, '')
  return <article className="shared-document-text w-full min-w-0 break-words">
    <MessageMarkdown renderDiagrams={false} resolveAttachmentImages={false} skipHtml
      renderInlineText={value => value} renderLink={renderSharedLink}
      renderImage={({ src, alt }) => src?.startsWith(attachmentPrefix)
        && /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(src.slice(attachmentPrefix.length))
        ? <SharedPicture key={src} url={sharedDocumentAddress(src)} description={alt ?? ''} inline />
        : alt ?? null}>
      {text}
    </MessageMarkdown>
  </article>
}

const SharedFilePreview = ({ blob, title, kind }: { blob: Blob; title: string; kind: 'image' | 'pdf' }) => {
  const [source, setSource] = useState<{ blob: Blob; url: string } | null>(null)
  useEffect(() => {
    const url = URL.createObjectURL(blob)
    setSource({ blob, url })
    return () => URL.revokeObjectURL(url)
  }, [blob])
  if (!source || source.blob !== blob) return <SharedDocumentLoading />
  return kind === 'pdf'
    ? <ImagePdfPreview key={source.url} kind="pdf" publicRead title={title} url={source.url} />
    : <SharedPicture key={source.url} url={source.url} description={title} />
}

const SharedDownload = ({ path, view }: { path: string; view: SharedDocumentView }) => {
  const { t } = useTranslation('knowledgeContent')
  const extension = fileExtension(view.title)
  const kind = extension && /^[a-z0-9]{1,10}$/i.test(extension)
    ? t('publicLinks.fileWithExtension', { extension: extension.toUpperCase() }) : t('publicLinks.file')
  const size = view.sizeBytes === null ? null : formatBytes(Number(view.sizeBytes))
  return <div className="flex flex-wrap items-center justify-between gap-4">
    <p className="text-[color:var(--tx2)]">
      {size ? t('publicLinks.fileDescription', { kind, size }) : kind}
    </p>
    <a className="admin-button admin-button-primary min-h-11" href={sharedDocumentAddress(path)}>
      {t('publicLinks.download')}
    </a>
  </div>
}

const SharedMedia = ({ kind, path, title, fail }: {
  kind: 'audio' | 'video'; path: string; title: string; fail: (error: unknown) => void
}) => {
  const probe = useRef<AbortController | null>(null)
  useEffect(() => () => probe.current?.abort(), [])
  const failed = async () => {
    if (probe.current) return
    const controller = new AbortController()
    probe.current = controller
    try {
      // A media element does not expose its HTTP status. Check one byte to
      // distinguish a revoked document from a failed fetch or decoder.
      const response = await readSharedDocumentResponse(path, controller.signal, 'bytes=0-0')
      await response.body?.cancel()
      if (!controller.signal.aborted) fail(new Error('Shared media could not be played'))
    } catch (error) {
      if (!controller.signal.aborted) fail(error)
    }
  }
  return <MediaPlayer anonymous filename={title} kind={kind} source={sharedDocumentAddress(path)} onError={failed} />
}

const SharedDocument = ({ token }: { token: string }) => {
  const { t } = useTranslation('knowledgeContent')
  const host = useTenantHost()
  const query = useSharedDocumentView(token)
  const view = query.data
  const viewer = view?.viewer
  const content = useSharedDocumentContent(token, viewer === 'markdown' || viewer === 'html' || viewer === 'pdf'
    || viewer === 'image' ? viewer : null)
  const [mediaFailure, setMediaFailure] = useState<{ error: unknown } | null>(null)
  const error = query.error ?? host.error ?? content.error ?? mediaFailure?.error
  const missing = sharedDocumentIsMissing(query.error) || sharedDocumentIsMissing(content.error)
    || sharedDocumentIsMissing(mediaFailure?.error)
  const retry = () => {
    if (query.isError) void query.refetch()
    if (host.isError) void host.refetch()
    if (content.isError) void content.refetch()
    if (mediaFailure) {
      setMediaFailure(null)
      void query.refetch()
    }
  }
  const webPage = viewer === 'html' && typeof content.data === 'string' ? content.data : null
  const waiting = !view || host.isLoading || (viewer === 'html' && webPage === null)
  const org = !waiting && !error && host.data?.kind ? host.data.organisation : null
  const name = org ? org.name : view?.organizationName
  const logoPath = DOCUMENT_PUBLIC_LINK_PATHS.logo(token)
  const logo = org ? teamDirectoryImageUrl(org.iconUrl ?? undefined)
    : view?.organizationLogoUrl === logoPath ? sharedDocumentAddress(logoPath) : null
  const palette = org?.theme
  useLayoutEffect(() => {
    const root = document.documentElement
    const css = palette ? organizationThemeCss(evaluateOrganizationTheme(palette)) : null
    writeOrganizationStyle(css)
    root.dataset.theme = css ? 'organization' : DEFAULT_THEME
    root.dataset.appearance = 'ready'
  }, [palette])
  const title = missing ? t('publicLinks.unavailable') : error ? t('publicLinks.temporaryFailure')
    : view?.downloadAccess === 'email' ? t('downloads.privateFile')
    : viewer === 'html' ? view!.title.replace(/\.html?$/i, '') : view?.title ?? t('publicLinks.loading')
  useEffect(() => { document.title = title }, [title])
  const wide = !error && (viewer === 'pdf' || viewer === 'image' || viewer === 'video')
  const path = sharedDocumentContentPath(token)
  const from = (size: 28 | 44) => name ? <>
    {logo ? <IdentityTile fit="contain" imageUrl={logo} label={name}
      fallback={{ kind: 'initials', text: name.slice(0, 1) }} size={size} /> : null}
    <span className={size === 44 ? 'text-base font-semibold' : 'text-sm font-semibold'}>{name}</span>
  </> : null
  return <main className="h-dvh overflow-y-auto bg-[color:var(--main)] text-[color:var(--tx)]">
    <meta name="robots" content="noindex" />
    <meta name="referrer" content="no-referrer" />
    {error ? <SharedDocumentFailure retry={missing ? undefined : retry} />
      : !waiting && webPage !== null ? <Suspense fallback={<SharedDocumentLoading />}>
        <SharedWebPage from={from(28)} source={webPage} title={title} token={token} />
      </Suspense>
      : <div className={`mx-auto w-full px-[var(--page-gutter)] ${wide ? 'max-w-5xl' : 'max-w-2xl'}`}>
        {waiting ? <div className="py-8 sm:py-12"><SharedDocumentLoading /></div>
          : <div className="py-8 sm:py-12">
            {name ? <header className="mb-6 flex items-center gap-3">{from(44)}</header> : null}
            <h1 className="mb-6 break-words border-b border-[color:var(--sep)] pb-4 text-2xl font-semibold sm:text-4xl">
              {title}
            </h1>
            {view.downloadAccess ? <PublicFileDownload token={token} title={title} verifyEmail={view.downloadAccess === 'email'} />
              : viewer === 'download' ? <SharedDownload path={path} view={view} />
              : viewer === 'audio' || viewer === 'video'
                ? <SharedMedia kind={viewer} path={path} title={view.title}
                    fail={error => setMediaFailure({ error })} />
                : viewer === 'markdown' && typeof content.data === 'string' ? <SharedMarkdown token={token} text={content.data} />
                  : content.data instanceof Blob && (viewer === 'pdf' || viewer === 'image')
                    ? <SharedFilePreview blob={content.data} kind={viewer} title={view.title} />
                    : <SharedDocumentLoading />}
          </div>}
      </div>}
  </main>
}

export const SharedDocumentPage = () => {
  const { token = '' } = useParams()
  return <SharedDocument key={token} token={token} />
}
