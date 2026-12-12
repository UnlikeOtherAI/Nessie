import { useMemo, type ReactNode } from 'react'
import { newsletterPictureIds, type NewsletterEmailDocument } from '@nessie/schemas'

import { useNewsletterSettings } from '../../../../facades/comms-newsletter/hooks'
import { NewsletterPicturesProvider, useNewsletterPictures } from './builder/pictures'

type PictureUrl = (pictureId: string) => string | null

const WithUrls = ({ children }: { children: (pictureUrl: PictureUrl) => ReactNode }) =>
  <>{children(useNewsletterPictures().urlFor)}</>

/**
 * A draft's pictures, for showing its email outside the builder. A draft
 * names its pictures by their Documents page; nothing has copied them
 * anywhere public yet, so the reader's own session fetches them — the same
 * way the builder does. An email with no picture asks Documents for nothing.
 */
export const DraftPictures = ({ children, content }: {
  children: (pictureUrl: PictureUrl | undefined) => ReactNode
  content: NewsletterEmailDocument
}) => {
  const settings = useNewsletterSettings()
  const wanted = useMemo(() => newsletterPictureIds(content), [content])
  if (wanted.length === 0) return <>{children(undefined)}</>
  return (
    <NewsletterPicturesProvider folder={settings.data?.picturesFolder ?? null} wanted={wanted}>
      <WithUrls>{children}</WithUrls>
    </NewsletterPicturesProvider>
  )
}
