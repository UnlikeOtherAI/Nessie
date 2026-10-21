import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { EditorContent, useEditor } from '@tiptap/react'
import { Extension, type Editor, type JSONContent } from '@tiptap/core'
import { Markdown } from '@tiptap/markdown'
import Placeholder from '@tiptap/extension-placeholder'
import StarterKit from '@tiptap/starter-kit'
import { useSiteAgentEditable } from '../../../hooks/useSiteAgentEditable'
import { knowledgeTableKit } from './knowledge-table'
import { RichTextToolbar, ToolbarButton } from '../../shared/markdown-editor/RichTextToolbar'
import { Wikilink } from './wikilink/wikilink-node'
import { WidgetEmbedEditing } from './widget-embed/WidgetEmbedView'
import { WikilinkSuggestion } from './wikilink/wikilink-suggestion'
import { WikilinkSuggestionMenu } from './wikilink/WikilinkSuggestionMenu'

const LiteralMarkdownHtml = Extension.create({
  name: 'knowledgeLiteralMarkdownHtml',
  markdownTokenName: 'html',
  parseMarkdown: (token) => {
    const text = typeof token.raw === 'string' ? token.raw : typeof token.text === 'string' ? token.text : ''
    return token.block === true
      ? { type: 'paragraph', content: [{ type: 'text', text }] }
      : { type: 'text', text }
  },
})

/** Convert checkbox syntax only in parsed list-item nodes, never in code or raw HTML tokens. */
export const knowledgeMarkdownDocument = (editor: Editor, markdown: string): JSONContent => {
  const transform = (node: JSONContent): JSONContent => {
    const content = node.content?.map(transform)
    if (node.type === 'listItem' && content) {
      const paragraphIndex = content.findIndex(child => child.type === 'paragraph' && child.content)
      const paragraph = paragraphIndex < 0 ? undefined : content[paragraphIndex]
      const textIndex = paragraph?.content?.findIndex(child =>
        child.type === 'text' && child.text?.startsWith('[')) ?? -1
      const text = textIndex < 0 ? undefined : paragraph?.content?.[textIndex]
      const checkbox = text?.text?.match(/^\[([ xX])\]([ \t]+)/)
      if (paragraph && text?.text && checkbox) {
        const paragraphContent = [...(paragraph.content ?? [])]
        paragraphContent[textIndex] = {
          ...text,
          text: `${checkbox[1]?.trim() ? '☑' : '☐'}${checkbox[2]}${text.text.slice(checkbox[0].length)}`,
        }
        content[paragraphIndex] = { ...paragraph, content: paragraphContent }
      }
    }
    return { ...node, ...(content ? { content } : {}) }
  }
  return transform(editor.markdown.parse(markdown))
}

type RichTextEditorProps = {
  /** Leaving the body: an autosaving editor sends what was typed at once. */
  onBlur?: () => void
  onChange: (html: string) => void
  placeholder?: string
  value: string
}

export const RichTextEditor = ({ onBlur, onChange, placeholder, value }: RichTextEditorProps) => {
  const { t } = useTranslation('knowledgeContent')
  const editor = useEditor({
    content: value,
    editorProps: {
      attributes: { class: 'kb-prose focus:outline-none', role: 'textbox', 'aria-label': t('documentBody') },
    },
    extensions: [
      StarterKit.configure({ link: { openOnClick: false, autolink: true } }),
      knowledgeTableKit,
      Markdown,
      LiteralMarkdownHtml,
      Placeholder.configure({ placeholder: placeholder ?? 'Write something…' }),
      Wikilink,
      WikilinkSuggestion,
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
          editor={editor}
          headingLevels={[1, 2]}
          trailing={(
            <ToolbarButton
              label="[[ ]]"
              onClick={() => editor.chain().focus().insertContent('[[').run()}
              title={t('linkDocument')}
            />
          )}
        />
      ) : null}
      <EditorContent className="min-h-0 flex-1 py-4" editor={editor} />
      {editor ? <WikilinkSuggestionMenu editor={editor} /> : null}
    </div>
  )
}
