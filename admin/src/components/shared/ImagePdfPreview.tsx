import { PdfPreview } from './PdfPreview'

/** Draw bytes from a supplied URL. The caller owns obtaining and retiring it. */
export const ImagePdfPreview = ({ kind, url, title, onError, onReady, publicRead = false }: {
  kind: 'image' | 'pdf'; url: string; title: string; onError?: () => void; onReady?: () => void; publicRead?: boolean
}) => kind === 'pdf' ? (
  <div className="h-[calc(100dvh-7rem)] w-full sm:h-[calc(100dvh-9rem)]">
    <PdfPreview title={title} url={url} onReady={onReady} publicRead={publicRead} />
  </div>
) : (
  <img alt={title} className="max-h-[calc(100dvh-9rem)] max-w-full object-contain" onError={onError} onLoad={onReady} src={url} />
)
