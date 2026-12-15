import './kb-prose.css'
import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { EditorContent, useEditor } from '@tiptap/react'
import type { Editor, JSONContent } from '@tiptap/core'
import { Markdown } from '@tiptap/markdown'
import Placeholder from '@tiptap/extension-placeholder'
import StarterKit from '@tiptap/starter-kit'
import { useSiteAgentEditable } from '../../../hooks/useSiteAgentEditable'
import { KnowledgeImage } from './knowledge-image'
import { knowledgeTableKit } from './knowledge-table'
import { RichTextToolbar, ToolbarButton } from '../../shared/markdown-editor/RichTextToolbar'
import { Wikilink } from './wikilink/wikilink-node'
import { WidgetEmbedEditing } from './widget-embed/WidgetEmbedView'
import { WikilinkSuggestion } from './wikilink/wikilink-suggestion'
import { WikilinkSuggestionMenu } from './wikilink/WikilinkSuggestionMenu'

type MarkdownToken = {
  type?: string; raw?: string; checked?: boolean | null; task?: boolean
  tokens?: MarkdownToken[]; items?: MarkdownToken[]
}
type SourceRange = { start: number; end: number }
type SourceRewrite = { start: number; end: number; replacement: string }

const htmlTokenRanges = (
  tokens: MarkdownToken[],
  source: string,
  parentStart = 0,
  parentEnd = source.length,
): SourceRange[] => {
  const ranges: SourceRange[] = []
  let cursor = parentStart
  for (const token of tokens) {
    const raw = token.raw ?? ''
    const start = raw ? source.indexOf(raw, cursor) : -1
    if (start < 0 || start + raw.length > parentEnd) continue
    if (token.type === 'html') ranges.push({ start, end: start + raw.length })
    else if (token.items || token.tokens) {
      ranges.push(...htmlTokenRanges(token.items ?? token.tokens ?? [], source, start, start + raw.length))
    }
    cursor = start + raw.length
  }
  return ranges
}

const taskCheckboxRewrites = (tokens: MarkdownToken[], source: string): SourceRewrite[] => {
  const rewrites: SourceRewrite[] = []
  const visit = (items: MarkdownToken[], parentStart: number, parentEnd: number) => {
    let cursor = parentStart
    for (const token of items) {
      const raw = token.raw ?? ''
      const start = raw ? source.indexOf(raw, cursor) : -1
      if (start < 0 || start + raw.length > parentEnd) continue
      if (token.type === 'list' && token.items) {
        let itemCursor = start
        for (const item of token.items) {
          const itemRaw = item.raw ?? ''
          const itemStart = itemRaw ? source.indexOf(itemRaw, itemCursor) : -1
          if (itemStart < 0 || itemStart + itemRaw.length > start + raw.length) continue
          if (item.task) {
            const checkbox = item.tokens?.find(child => child.type === 'checkbox')
            const checkboxRaw = checkbox?.raw ?? ''
            const checkboxStart = checkboxRaw ? source.indexOf(checkboxRaw, itemStart) : -1
            const checkboxEnd = checkboxStart + checkboxRaw.length
            if (checkboxStart >= itemStart && checkboxEnd <= itemStart + itemRaw.length) {
              const whitespace = checkboxRaw.match(/^\[[ xX]\]([ \t]*)$/)?.[1] ?? ''
              rewrites.push({ start: checkboxStart, end: checkboxEnd,
                replacement: `${item.checked ? '☑' : '☐'}${whitespace}` })
            }
          }
          if (item.tokens) visit(item.tokens, itemStart, itemStart + itemRaw.length)
          itemCursor = itemStart + itemRaw.length
        }
      } else if (token.type !== 'html' && token.tokens) {
        visit(token.tokens, start, start + raw.length)
      }
      cursor = start + raw.length
    }
  }
  visit(tokens, 0, source.length)
  return rewrites
}

/** Escape HTML-token source and replace task markers using Marked's actual tokens. */
const prepareKnowledgeMarkdown = (manager: NonNullable<Editor['markdown']>, markdown: string): string => {
  const tokens = manager.instance.lexer(markdown) as MarkdownToken[]
  const rewrites: SourceRewrite[] = [
    ...htmlTokenRanges(tokens, markdown).map(({ start, end }) => ({
      start, end, replacement: markdown.slice(start, end).replace(/[<>]/g, '\\$&'),
    })),
    ...taskCheckboxRewrites(tokens, markdown),
  ].sort((left, right) => left.start - right.start)
  let cursor = 0
  let result = ''
  for (const rewrite of rewrites) {
    if (rewrite.start < cursor) continue
    result += markdown.slice(cursor, rewrite.start) + rewrite.replacement
    cursor = rewrite.end
  }
  return result + markdown.slice(cursor)
}

/** Parse Markdown after token-scoped safety and task-state handling, without altering code tokens. */
export const knowledgeMarkdownDocument = (editor: Editor, markdown: string): JSONContent => {
  const manager = editor.markdown
  if (!manager) throw new Error('Markdown extension is required for document fills')
  return manager.parse(prepareKnowledgeMarkdown(manager, markdown))
}

type RichTextEditorProps = {
  /** Leaving the body: an autosaving editor sends what was typed at once. */
  onBlur?: () => void
  onChange: (html: string) => void
  placeholder?: string
  /**
   * The formatting a household writes with: bold, italic, headings, lists,
   * quotes and links, without code, code blocks or `[[` links to other pages.
   * A page link already in the text still shows.
   */
  plain?: boolean
  value: string
}

export const RichTextEditor = ({ onBlur, onChange, placeholder, plain = false, value }: RichTextEditorProps) => {
  const { t } = useTranslation('knowledgeContent')
  const editor = useEditor({
    content: value,
    editorProps: {
      attributes: { class: 'kb-prose focus:outline-none', role: 'textbox', 'aria-label': t('documentBody') },
    },
    extensions: [
      StarterKit.configure({ link: { openOnClick: false, autolink: true } }),
      knowledgeTableKit,
      KnowledgeImage,
      Markdown,
      Placeholder.configure({ placeholder: placeholder ?? 'Write something…' }),
      Wikilink,
      ...(plain ? [] : [WikilinkSuggestion]),
      // A chip while editing: a live chart fights the cursor.
      WidgetEmbedEditing,
    ],
    immediatelyRender: false,
    onBlur: () => onBlur?.(),
    onUpdate: ({ editor: instance }) => onChange(instance.getHTML()),
  })
  useSiteAgentEditable(editor && !editor.isDestroyed ? editor.view.dom : null, {
    format: 'markdown',
    fill: (markdown, { signal }) => {
      if (!editor || editor.isDestroyed || !editor.isEditable || signal?.aborted) return false
      return editor.commands.setContent(knowledgeMarkdownDocument(editor, markdown), { emitUpdate: true })
    },
  })

  // Reset content when the editor is pointed at a different page.
  useEffect(() => {
    if (!editor) return
    if (value !== editor.getHTML()) {
      editor.commands.setContent(value, { emitUpdate: false })
    }
  }, [editor, value])

  return (
    <div className="kb-editor flex min-h-0 flex-1 flex-col">
      {editor ? (
        <RichTextToolbar
          code={!plain}
          editor={editor}
          headingLevels={[1, 2]}
          trailing={plain ? undefined : (
            <ToolbarButton
              label="[[ ]]"
              onClick={() => editor.chain().focus().insertContent('[[').run()}
              title={t('linkDocument')}
            />
          )}
        />
      ) : null}
      <EditorContent className="min-h-0 flex-1 py-4" editor={editor} />
      {editor && !plain ? <WikilinkSuggestionMenu editor={editor} /> : null}
    </div>
  )
}
