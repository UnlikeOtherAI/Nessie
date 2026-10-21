import { useTranslation } from 'react-i18next'
import { useKnowledgePage } from '../../../facades/knowledge/hooks'
import { QueryState } from '../../shared/QueryState'
import { useKnowledge } from './KnowledgeProvider'
import { PageEditor } from './PageEditor'

/** Shared editor consumer for the Documents workspace and its standalone window. */
export const KnowledgeEditorPane = ({ hideNavigation = false, onBack, screen = false, spaceName }: {
  hideNavigation?: boolean
  onBack?: () => void
  screen?: boolean
  spaceName: string
}) => {
  const { t } = useTranslation('knowledgeContent')
  const { closeEditor, editor, pages, savePage, savePending, selectedSpaceId } = useKnowledge()
  const pageQuery = useKnowledgePage(editor?.mode === 'edit' ? editor.page.id : undefined)
  if (!editor) return null
  return (
    <div className="h-full w-full">
      {editor.mode === 'edit' ? (
        <QueryState
          className="flex h-full items-center justify-center py-0"
          errorLabel={t('pageLoadError')}
          loadingLabel={t('loading')}
          // The open editor refetches its page after every save; a failed
          // background read must not replace the editor holding the words.
          query={{
            ...pageQuery,
            isError: pageQuery.isError && !pageQuery.data,
            isLoading: pageQuery.isLoading || pageQuery.isPlaceholderData,
          }}
        >
          {() => (
            <PageEditor
              autosave
              hideNavigation={hideNavigation}
              key={editor.page.id}
              mode="edit"
              onBack={onBack}
              onCancel={closeEditor}
              onSubmit={savePage}
              page={pageQuery.data?.id === editor.page.id ? pageQuery.data : null}
              pages={pages}
              pending={savePending}
              screen={screen}
              spaceName={spaceName}
            />
          )}
        </QueryState>
      ) : (
        <PageEditor
          hideNavigation={hideNavigation}
          initialTitle={editor.initialTitle}
          mode="create"
          onBack={onBack}
          onCancel={closeEditor}
          onSubmit={savePage}
          pages={pages}
          parentPageId={editor.parentPageId}
          pending={savePending}
          screen={screen}
          spaceId={selectedSpaceId}
          spaceName={spaceName}
        />
      )}
    </div>
  )
}
