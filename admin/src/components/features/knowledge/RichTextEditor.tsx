import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { EditorContent, useEditor } from '@tiptap/react'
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

/** Tiptap's Markdown parser has lists and code blocks; render task markers as clear list glyphs. */
export const knowledgeMarkdownInput = (markdown: string): string => markdown.replace(
  /^(\s*[-*+]\s+)\[([ xX])\](\s+)/gm,
  (_match, bullet: string, checked: string, after: string) => `${bullet}${checked.trim() ? '☑' : '☐'}${after}`,
)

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
      return editor.commands.setContent(knowledgeMarkdownInput(markdown), { contentType: 'markdown', emitUpdate: true })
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
