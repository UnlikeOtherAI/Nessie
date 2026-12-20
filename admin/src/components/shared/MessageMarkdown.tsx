import React, { createContext, useContext, useMemo, type ComponentProps, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import Markdown, { type Components, type ExtraProps } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { normalizeMessageMarkdown } from '../../lib/message-markdown'
import { AuthedAttachmentImage, isInlineAttachmentSrc } from './AuthedAttachmentImage'
import { ExpandableTable } from './ExpandableTable'
import { MarkdownCode, MarkdownCodeBlock } from './MarkdownCode'
import { MessageLink } from './MessageLink'
import { ProposedTeamDiagram } from './TeamDiagram'

const MarkdownStreamingContext = createContext(false)
const MarkdownDiagramsContext = createContext(true)
const MarkdownLinkContext = createContext(false)

// Stable component identity keeps the last complete diagram while streaming
// changes the code text or switches the message's pending state.
const MessageCodeBlock = ({ children, node, ...props }: ComponentProps<'pre'> & ExtraProps) => {
  const streaming = useContext(MarkdownStreamingContext)
  const diagrams = useContext(MarkdownDiagramsContext)
  const code = node?.children[0]
  if (diagrams && code?.type === 'element' && code.tagName === 'code'
    && Array.isArray(code.properties.className) && code.properties.className.includes('language-mermaid')) {
    const source = code.children.filter((child) => child.type === 'text').map((child) => child.value).join('')
    return <ProposedTeamDiagram pending={streaming} source={source} />
  }
  return <MarkdownCodeBlock {...props}>{children}</MarkdownCodeBlock>
}

interface MessageMarkdownProps {
  /** A document scope may resolve links to other documents in its own tree. */
  renderLink?: (link: { href?: string; children: ReactNode }) => ReactNode
  /** A contained preview can resolve only its own reviewed image inventory. */
  renderImage?: (image: { src?: string; alt?: string }) => ReactNode
  /** Render a paragraph that consists of one link with a plain-text label. */
  renderStandaloneLink?: (link: { href: string; text: string }) => ReactNode
  /**
   * Only a caller with known human-authored content may opt in. Model-authored
   * and unknown prose renders remote images as inert placeholders, so reading
   * a message never grants the model permission to contact another origin.
   */
  allowRemoteImages?: boolean
  children: string
  streaming?: boolean
  /**
   * Resolve `![alt](/api/attachments/<id>)` — the inline-image form a ticket
   * description and its comments use — through the authed blob fetch, since a
   * bare `<img src>` cannot carry the bearer token. Every other image renders
   * according to the remote-image policy. On by default so authorized attached
   * images remain usable even when external image requests are refused.
   */
  resolveAttachmentImages?: boolean
  /** A site chat has no authority to create diagrams in a Nessie team. */
  renderDiagrams?: boolean
  skipHtml?: boolean
  renderInlineText: (text: string) => ReactNode
}

/**
 * What a caller decides about rendering, read by the tag components below.
 * The components themselves never change identity, so a parent re-render (a
 * field blurring, a save landing) re-renders a link or a heading in place
 * instead of remounting it — a remount between mouse down and mouse up
 * swallows the click on a link.
 */
type MarkdownRender = Pick<MessageMarkdownProps, 'renderImage' | 'renderInlineText' | 'renderLink'
  | 'renderStandaloneLink'> & { allowRemoteImages: boolean; resolveAttachmentImages: boolean }
const MarkdownRenderContext = createContext<MarkdownRender>({
  allowRemoteImages: false, resolveAttachmentImages: true, renderInlineText: (text) => text,
})

const renderTextChildren = (children: ReactNode): ReactNode =>
  React.Children.map(children, (child) =>
    typeof child === 'string' ? <MarkdownInlineText text={child} /> : child,
  )

function MarkdownInlineText({ text }: { text: string }) {
  const inLink = useContext(MarkdownLinkContext)
  const { renderInlineText } = useContext(MarkdownRenderContext)
  return inLink ? text : renderInlineText(text)
}

// Channel content is stored as Markdown for both humans and agents. Text nodes
// still pass through the channel mention renderer, while literal code stays
// untouched so an @name or #channel inside a snippet is never made interactive.
const ImagePlaceholder = ({ alt }: { alt?: string }) => {
  const { t } = useTranslation('channels')
  return (
    <span
      className={[
        'my-1 inline-flex max-w-full items-center gap-1.5 rounded border border-dashed',
        'border-[color:var(--sep)] px-2 py-1 text-xs text-[color:var(--tx3)]',
      ].join(' ')}
      data-testid="blocked-remote-image"
    >
      <span aria-hidden="true">🖼</span>
      <span className="min-w-0 truncate">
        {alt?.trim() || t('child.markdown.image')} {t('child.markdown.notLoaded')}
      </span>
    </span>
  )
}

const MarkdownImage = ({ node: _node, ...props }: ComponentProps<'img'> & ExtraProps) => {
  const { allowRemoteImages, renderImage, resolveAttachmentImages } = useContext(MarkdownRenderContext)
  const override = renderImage?.({ src: props.src, alt: props.alt })
  if (override !== undefined) return override
  if (resolveAttachmentImages && isInlineAttachmentSrc(props.src)) {
    return <AuthedAttachmentImage alt={props.alt} src={props.src} />
  }
  return allowRemoteImages ? <img decoding="async" loading="lazy" {...props} /> : <ImagePlaceholder alt={props.alt} />
}

const MarkdownAnchor = ({ children, node: _node, ...props }: ComponentProps<'a'> & ExtraProps) => {
  const { renderLink } = useContext(MarkdownRenderContext)
  return (
    <MarkdownLinkContext.Provider value>
      {renderLink
        ? renderLink({ href: props.href, children })
        : <MessageLink href={props.href} title={props.title}>{children}</MessageLink>}
    </MarkdownLinkContext.Provider>
  )
}

const MarkdownParagraph = ({ children, node, ...props }: ComponentProps<'p'> & ExtraProps) => {
  const { renderStandaloneLink } = useContext(MarkdownRenderContext)
  const only = node?.children.length === 1 ? node.children[0] : undefined
  if (renderStandaloneLink && only?.type === 'element' && only.tagName === 'a'
    && typeof only.properties.href === 'string' && only.children.every((child) => child.type === 'text')) {
    const text = only.children.map((child) => child.value).join('')
    const result = renderStandaloneLink({ href: only.properties.href, text })
    if (result !== undefined) return result
  }
  return <p {...props}>{renderTextChildren(children)}</p>
}

const MarkdownTable = ({ children, node: _node, ...props }: ComponentProps<'table'> & ExtraProps) => {
  const { t } = useTranslation('channels')
  return (
    <ExpandableTable expandable label={t('child.markdown.messageTable')}>
      <table {...props}>{children}</table>
    </ExpandableTable>
  )
}

/** Text-bearing tags pass their text through the caller's inline renderer. */
const textTag = (tag: 'del' | 'em' | 'h1' | 'h2' | 'h3' | 'h4' | 'h5' | 'h6' | 'li' | 'strong' | 'td' | 'th') => {
  const TextTag = ({ children, node: _node, ...props }: { children?: ReactNode; node?: unknown }) =>
    React.createElement(tag, props, renderTextChildren(children))
  TextTag.displayName = `Markdown.${tag}`
  return TextTag
}

const MARKDOWN_COMPONENTS: Components = {
  a: MarkdownAnchor,
  code: MarkdownCode,
  del: textTag('del'),
  em: textTag('em'),
  h1: textTag('h1'),
  h2: textTag('h2'),
  h3: textTag('h3'),
  h4: textTag('h4'),
  h5: textTag('h5'),
  h6: textTag('h6'),
  img: MarkdownImage,
  li: textTag('li'),
  p: MarkdownParagraph,
  pre: MessageCodeBlock,
  strong: textTag('strong'),
  table: MarkdownTable,
  td: textTag('td'),
  th: textTag('th'),
}

export const MessageMarkdown = ({
  allowRemoteImages = false,
  children,
  resolveAttachmentImages = true,
  renderDiagrams = true,
  renderImage,
  renderLink,
  renderStandaloneLink,
  renderInlineText,
  skipHtml = false,
  streaming = false,
}: MessageMarkdownProps) => {
  const render = useMemo<MarkdownRender>(() => ({
    allowRemoteImages, renderImage, renderInlineText, renderLink, renderStandaloneLink, resolveAttachmentImages,
  }), [allowRemoteImages, renderImage, renderInlineText, renderLink, renderStandaloneLink, resolveAttachmentImages])

  return (
    <div className="admin-message-markdown">
      <MarkdownDiagramsContext.Provider value={renderDiagrams}>
      <MarkdownStreamingContext.Provider value={streaming}>
      <MarkdownRenderContext.Provider value={render}>
        <Markdown components={MARKDOWN_COMPONENTS} remarkPlugins={[remarkGfm]} skipHtml={skipHtml}>
          {normalizeMessageMarkdown(children)}
        </Markdown>
      </MarkdownRenderContext.Provider>
      </MarkdownStreamingContext.Provider>
      </MarkdownDiagramsContext.Provider>
    </div>
  )
}
