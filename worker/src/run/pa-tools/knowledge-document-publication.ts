import { KnowledgePublicationConflictError, type KnowledgeProvider, type PublishPageInput } from '@nessie/knowledge'

// The save has committed. Only a conflict carrying the publication pointer
// observed under the page lock can establish the outcome of a refused publish.
export const publishSavedDocument = async (
  provider: KnowledgeProvider,
  input: PublishPageInput,
): Promise<{ published?: boolean; warning?: string }> => {
  try {
    if (await provider.publishPage(input)) return { published: true }
  } catch (error) {
    if (error instanceof KnowledgePublicationConflictError) {
      if (error.expectedVersionPublished) {
        return { published: true, warning: 'The saved version is already published. Review the current page.' }
      }
      return {
        published: false,
        warning: 'The draft was saved but not published. Check access and review the current version before publishing.',
      }
    }
  }
  return {
    warning: 'The version was saved. Publication could not be confirmed. Check the current version before retrying.',
  }
}
