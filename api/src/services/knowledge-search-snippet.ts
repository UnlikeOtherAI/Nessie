import { publishedKnowledgeText } from '@nessie/knowledge'

/** REST and paired tools use the same cap for both search modes. */
export const publishedKnowledgeSnippet = (page: Parameters<typeof publishedKnowledgeText>[0]): string =>
  publishedKnowledgeText(page).slice(0, 280)
