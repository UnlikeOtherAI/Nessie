/** Stored rich text has an HTML block root; imported/agent-authored text can be Markdown. */
export const isKnowledgeHtml = (body: string): boolean =>
  /^\s*<(?:p|div|h[1-6]|ul|ol|blockquote|pre|table|section)(?:\s|>)/i.test(body)
