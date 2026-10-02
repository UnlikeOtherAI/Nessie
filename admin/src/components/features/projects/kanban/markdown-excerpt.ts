/**
 * The description is Markdown now; a card reads it as words. Images drop out
 * (the dialog shows them), links keep their text, and block and emphasis
 * markers go — this is presentation of the stored text, nothing is inferred.
 */
export const markdownToPlainText = (markdown: string): string =>
  markdown
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^\s{0,3}(?:#{1,6}\s+|>\s?|[-*+]\s+|\d+[.)]\s+)/gm, '')
    .replace(/^\s*(?:```|~~~).*$/gm, '')
    .replace(/(\*\*|__|\*|_|`)(?=\S)([^\n]*?\S)\1/g, '$2')

