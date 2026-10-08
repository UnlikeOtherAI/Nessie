import MarkdownIt from 'markdown-it'

// The existing CommonMark parser also resolves full, collapsed and shortcut
// image references, escaped destinations and entities. No URL is fetched.
const markdown = new MarkdownIt({ html: true, linkify: false })
type Token = ReturnType<MarkdownIt['parse']>[number]

export const inspectPublicationMarkdown = (body: string): {
  images: string[]; links: string[]; hasHtml: boolean
} => {
  const images: string[] = []
  const links: string[] = []
  let hasHtml = false
  const visit = (tokens: Token[]) => {
    for (const token of tokens) {
      if (token.type === 'image') images.push(token.attrGet('src') ?? '')
      if (token.type === 'link_open') links.push(token.attrGet('href') ?? '')
      if (token.type === 'html_block' || token.type === 'html_inline') hasHtml = true
      if (token.children) visit(token.children)
    }
  }
  visit(markdown.parse(body, {}))
  return { images, links, hasHtml }
}
