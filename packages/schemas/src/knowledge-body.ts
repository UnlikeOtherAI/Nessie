/**
 * Stored rich text has an HTML block root; imported and agent-written text can be Markdown.
 * The editor's image and divider are block roots too, so a document may start with either.
 * The iOS and Android readers carry the same pattern.
 */
export const isKnowledgeHtml = (body: string): boolean =>
  /^\s*<(?:p|div|h[1-6]|ul|ol|blockquote|pre|table|section|hr|br|img)(?:\s|\/?>)/i.test(body)
