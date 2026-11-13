import type { ComponentProps } from 'react'
import type { ExtraProps } from 'react-markdown'

/** Literal Markdown code shares one keyboard-scrollable viewport in messages and documents. */
export const MarkdownCodeBlock = ({ children, node: _node, ...props }: ComponentProps<'pre'> & ExtraProps) => (
  <pre {...props} className="admin-message-code-block" tabIndex={0}>{children}</pre>
)

export const MarkdownCode = ({ children, className, node: _node, ...props }: ComponentProps<'code'> & ExtraProps) => (
  <code {...props} className={[className, 'admin-message-code'].filter(Boolean).join(' ')}>{children}</code>
)
