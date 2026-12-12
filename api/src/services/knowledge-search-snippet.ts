import { htmlToPlainText } from '@nessie/knowledge'

const SNIPPET_MAX_LENGTH = 280

/** Published-only readers may quote only published page content. */
export const publishedKnowledgeSnippet = (body: string | null | undefined): string =>
  htmlToPlainText(body ?? '').slice(0, SNIPPET_MAX_LENGTH)
