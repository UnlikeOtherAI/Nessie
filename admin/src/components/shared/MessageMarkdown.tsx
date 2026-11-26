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

const renderTextChildren = (
  children: ReactNode,
  renderInlineText: MessageMarkdownProps['renderInlineText'],
): ReactNode =>
  React.Children.map(children, (child) =>
    typeof child === 'string' ? <MarkdownInlineText text={child} render={renderInlineText} /> : child,
  )

function MarkdownInlineText({ text, render }: { text: string; render: MessageMarkdownProps['renderInlineText'] }) {
  const inLink = useContext(MarkdownLinkContext)
  return inLink ? text : render(text)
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
  const { t } = useTranslation('channels')
  const components = useMemo<Components>(
    () => ({
      img: ({ node: _node, ...props }) => {
        const override = renderImage?.({ src: props.src, alt: props.alt })
        if (override !== undefined) return override
        if (resolveAttachmentImages && isInlineAttachmentSrc(props.src)) {
          return <AuthedAttachmentImage alt={props.alt} src={props.src} />
        }
        return allowRemoteImages ? <img {...props} /> : <ImagePlaceholder alt={props.alt} />
      },
      a: ({ children: linkChildren, node: _node, ...props }) => (
        <MarkdownLinkContext.Provider value>
          {renderLink
            ? renderLink({ href: props.href, children: linkChildren })
            : <MessageLink href={props.href} title={props.title}>{linkChildren}</MessageLink>}
        </MarkdownLinkContext.Provider>
      ),
      code: MarkdownCode,
      del: ({ children: delChildren, node: _node, ...props }) => (
        <del {...props}>{renderTextChildren(delChildren, renderInlineText)}</del>
      ),
      em: ({ children: emChildren, node: _node, ...props }) => (
        <em {...props}>{renderTextChildren(emChildren, renderInlineText)}</em>
      ),
      h1: ({ children: headingChildren, node: _node, ...props }) => (
        <h1 {...props}>{renderTextChildren(headingChildren, renderInlineText)}</h1>
      ),
      h2: ({ children: headingChildren, node: _node, ...props }) => (
        <h2 {...props}>{renderTextChildren(headingChildren, renderInlineText)}</h2>
      ),
      h3: ({ children: headingChildren, node: _node, ...props }) => (
        <h3 {...props}>{renderTextChildren(headingChildren, renderInlineText)}</h3>
      ),
      h4: ({ children: headingChildren, node: _node, ...props }) => (
        <h4 {...props}>{renderTextChildren(headingChildren, renderInlineText)}</h4>
      ),
      h5: ({ children: headingChildren, node: _node, ...props }) => (
        <h5 {...props}>{renderTextChildren(headingChildren, renderInlineText)}</h5>
      ),
      h6: ({ children: headingChildren, node: _node, ...props }) => (
        <h6 {...props}>{renderTextChildren(headingChildren, renderInlineText)}</h6>
      ),
      li: ({ children: itemChildren, node: _node, ...props }) => (
        <li {...props}>{renderTextChildren(itemChildren, renderInlineText)}</li>
      ),
      p: ({ children: paragraphChildren, node, ...props }) => {
        const only = node?.children.length === 1 ? node.children[0] : undefined
        if (renderStandaloneLink && only?.type === 'element' && only.tagName === 'a'
          && typeof only.properties.href === 'string' && only.children.every((child) => child.type === 'text')) {
          const text = only.children.map((child) => child.value).join('')
          const result = renderStandaloneLink({ href: only.properties.href, text })
          if (result !== undefined) return result
        }
        return <p {...props}>{renderTextChildren(paragraphChildren, renderInlineText)}</p>
      },
      pre: MessageCodeBlock,
      strong: ({ children: strongChildren, node: _node, ...props }) => (
        <strong {...props}>
          {renderTextChildren(strongChildren, renderInlineText)}
        </strong>
      ),
      table: ({ children: tableChildren, node: _node, ...props }) => (
        <ExpandableTable expandable label={t('child.markdown.messageTable')}>
          <table {...props}>{tableChildren}</table>
        </ExpandableTable>
      ),
      td: ({ children: cellChildren, node: _node, ...props }) => (
        <td {...props}>{renderTextChildren(cellChildren, renderInlineText)}</td>
      ),
      th: ({ children: cellChildren, node: _node, ...props }) => (
        <th {...props}>{renderTextChildren(cellChildren, renderInlineText)}</th>
      ),
    }),
    [allowRemoteImages, renderImage, renderInlineText, renderLink, renderStandaloneLink, resolveAttachmentImages, t],
  )

  return (
    <div className="admin-message-markdown">
      <MarkdownDiagramsContext.Provider value={renderDiagrams}>
      <MarkdownStreamingContext.Provider value={streaming}>
        <Markdown components={components} remarkPlugins={[remarkGfm]} skipHtml={skipHtml}>
          {normalizeMessageMarkdown(children)}
        </Markdown>
      </MarkdownStreamingContext.Provider>
      </MarkdownDiagramsContext.Provider>
    </div>
  )
}
