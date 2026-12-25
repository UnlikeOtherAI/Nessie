import { useTranslation } from 'react-i18next'
import { Sheet } from '../../../overlays/Sheet'
import { Icon } from '../../../primitives/icons'
import { CommentsSection } from './CommentsSection'

/** The comments beside a file that fills its pane, where nothing can stand below it. */
export const CommentsSheet = ({ canResolve, onClose, open, pageId, projectId }: {
  canResolve: boolean
  onClose: () => void
  open: boolean
  pageId: string
  projectId?: string
}) => {
  const { t } = useTranslation('knowledgeContent')
  return (
    <Sheet onClose={onClose} open={open} side="right" size="md" title={t('comments')}>
      <div className="relative flex h-full min-h-0 flex-col bg-[color:var(--main)]" data-testid="comments-sheet">
        <button aria-label={t('close')} className="absolute right-2 top-2 z-10 inline-flex h-11 w-11 items-center
          justify-center rounded-[var(--radius-sm)] text-[color:var(--tx2)] hover:bg-[color:var(--overlay-weak)]"
        onClick={onClose} type="button">
          <Icon name="x" size="sm" />
        </button>
        <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-6 pt-5">
          <CommentsSection canResolve={canResolve} pageId={pageId} projectId={projectId} />
        </div>
      </div>
    </Sheet>
  )
}
