import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import type { NewsletterPicturesFolder } from '@nessie/schemas'

import { useUploadFileNode, versionDownloadPath } from '../../../../../facades/knowledge/file-hooks'
import { useKnowledgePages } from '../../../../../facades/knowledge/hooks'
import { useAuthedObjectUrlFromPath } from '../../../../../hooks/useAuthedFile'
import { useAuthSession } from '../../../../../providers/AuthSessionProvider'

/**
 * The team's newsletter pictures: the image files in the one Documents folder
 * the team named in Newsletter › Settings. A Picture block holds a file's page
 * id; this turns ids into bytes the canvas and the previews can show, and puts
 * an upload into the same folder so it is there for the next email too
 * (docs/standards/newsletter.md → "Pictures").
 */

export type NewsletterPicture = {
  addedAt: string
  /** The Documents page id: what a Picture block stores. */
  id: string
  name: string
  /** Where the reader's own session fetches the current bytes. */
  path: string
}

/** The kinds a mail app shows; the sender refuses anything else when the email goes out. */
const SHOWABLE = ['image/png', 'image/jpeg', 'image/gif', 'image/webp']
export const PICTURE_ACCEPT = SHOWABLE.join(',')

export type NewsletterPictures = {
  /** Null until the team names a folder in Newsletter › Settings. */
  folder: NewsletterPicturesFolder | null
  loading: boolean
  pictures: readonly NewsletterPicture[]
  /** Puts a file in the folder; answers the new picture's id. */
  upload: (file: File) => Promise<string>
  uploading: boolean
  /** A picture's bytes as an address the page can show, or null while they load or when it is gone. */
  urlFor: (pictureId: string) => string | null
}

const PicturesContext = createContext<NewsletterPictures | null>(null)

export const useNewsletterPictures = (): NewsletterPictures => {
  const value = useContext(PicturesContext)
  if (!value) throw new Error('Newsletter pictures are read inside the builder.')
  return value
}

/** Fetches one picture's bytes with the reader's session and reports where the page can show them. */
const PictureBytes = ({ onUrl, picture }: {
  onUrl: (pictureId: string, url: string | null) => void
  picture: NewsletterPicture
}) => {
  const { token } = useAuthSession()
  const url = useAuthedObjectUrlFromPath(picture.path, token)
  useEffect(() => {
    onUrl(picture.id, url)
    return () => onUrl(picture.id, null)
  }, [onUrl, picture.id, url])
  return null
}

export const NewsletterPicturesProvider = ({ children, folder, wanted }: {
  children: ReactNode
  folder: NewsletterPicturesFolder | null
  /** The pictures whose bytes are needed now: the ones the open email shows, and the ones a picker has on screen. */
  wanted: readonly string[]
}) => {
  const pages = useKnowledgePages(folder?.spaceId)
  const uploadNode = useUploadFileNode(folder?.spaceId, folder?.pageId)
  const [urls, setUrls] = useState<Readonly<Record<string, string>>>({})

  const pictures = useMemo<NewsletterPicture[]>(() => (pages.data ?? [])
    .flatMap((page) => {
      const version = page.latestVersion
      if (page.kind !== 'file' || page.parentPageId !== folder?.pageId || !version) return []
      if (!page.mime || !SHOWABLE.includes(page.mime)) return []
      const path = versionDownloadPath(page.id, version.id, version.draftRevision)
      return [{ addedAt: page.createdAt, id: page.id, name: page.title, path }]
    })
    .sort((a, b) => b.addedAt.localeCompare(a.addedAt)), [folder?.pageId, pages.data])

  const onUrl = useCallback((pictureId: string, url: string | null) => {
    setUrls((current) => {
      if ((current[pictureId] ?? null) === url) return current
      const next = { ...current }
      if (url) next[pictureId] = url
      else delete next[pictureId]
      return next
    })
  }, [])

  const urlFor = useCallback((pictureId: string) => urls[pictureId] ?? null, [urls])
  const { mutateAsync: uploadFile } = uploadNode
  const upload = useCallback(async (file: File) => (await uploadFile({ file })).id, [uploadFile])

  const value = useMemo<NewsletterPictures>(() => ({
    folder, loading: pages.isLoading, pictures, upload, uploading: uploadNode.isPending, urlFor,
  }), [folder, pages.isLoading, pictures, upload, uploadNode.isPending, urlFor])

  const needed = pictures.filter((picture) => wanted.includes(picture.id))
  return (
    <PicturesContext.Provider value={value}>
      {needed.map((picture) => <PictureBytes key={picture.path} onUrl={onUrl} picture={picture} />)}
      {children}
    </PicturesContext.Provider>
  )
}
