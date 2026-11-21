import { PdfPreview } from './PdfPreview'

/** Draw bytes from a supplied URL. The caller owns obtaining and retiring it. */
export const ImagePdfPreview = ({ kind, url, title, onError, publicRead = false }: {
  kind: 'image' | 'pdf'; url: string; title: string; onError?: () => void; publicRead?: boolean
}) => kind === 'pdf' ? (
  <div className="h-[calc(100dvh-7rem)] w-full sm:h-[calc(100dvh-9rem)]">
    <PdfPreview title={title} url={url} onError={publicRead ? onError : undefined} publicRead={publicRead} />
  </div>
) : (
  <img alt={title} className="max-h-[calc(100dvh-9rem)] max-w-full object-contain" onError={onError} src={url} />
)
