import { isKnowledgeConflictError, type KnowledgeProvider, type PublishPageInput } from '@nessie/knowledge'

// Auto-publication is a separate transaction. The draft is already durable,
// even if a move or a newer version wins before the publication lock.
export const publishSavedDocument = async (
  provider: KnowledgeProvider,
  input: PublishPageInput,
): Promise<{ published: boolean; warning?: string }> => {
  try {
    if (await provider.publishPage(input)) return { published: true }
  } catch (error) {
    if (!isKnowledgeConflictError(error)) {
      return {
        published: false,
        warning: 'The draft was saved. Publication could not be confirmed. Check the current version before retrying.',
      }
    }
  }
  return {
    published: false,
    warning: 'The draft was saved but not published. Check access and review the current version before publishing.',
  }
}
