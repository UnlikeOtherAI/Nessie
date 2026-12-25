import { forwardRef, useMemo } from 'react'
import { teamPageFiles } from '../html-file-assets'
import { HtmlPageFrame, type HtmlPageFrameProps, type HtmlPreviewHandle } from './HtmlPageFrame'
import { SealedPageFrame } from './SealedPageFrame'

// `full` is the width of the pane the page is shown in, whatever that is.
export const HTML_PREVIEW_WIDTHS = ['full', 'tablet', 'phone'] as const
export type HtmlPreviewWidth = (typeof HTML_PREVIEW_WIDTHS)[number]

type StageProps = HtmlPageFrameProps & {
  interactive: boolean
  /** A form on the interactive page was filled in and would have been sent. */
  onForm?: () => void
  width: HtmlPreviewWidth
}

/**
 * The page as a person will see it, on a neutral stage at the chosen width.
 * Scripts stay off unless the preview is interactive; then the file runs
 * alone in a sealed frame that can reach neither Nessie nor the network.
 */
export const HtmlPreviewStage = forwardRef<HtmlPreviewHandle, StageProps>(
  ({ interactive, onForm, width, ...frame }, ref) => (
    <div className="html-preview-stage" data-width={width}>
      <div className="html-preview-frame" data-editing={frame.held && !interactive ? '' : undefined}>
        {interactive
          ? <TeamPage {...frame} onForm={onForm} />
          : <HtmlPageFrame ref={ref} {...frame} />}
      </div>
    </div>
  ),
)
HtmlPreviewStage.displayName = 'HtmlPreviewStage'

function TeamPage({ onForm, onLink, page, pages, source, title, token }: HtmlPageFrameProps & Pick<StageProps, 'onForm'>) {
  const files = useMemo(() => teamPageFiles(page, pages, token), [page, pages, token])
  return <SealedPageFrame files={files} onForm={onForm} onLink={onLink} source={source}
    testId="interactive-html-preview" title={title} />
}
