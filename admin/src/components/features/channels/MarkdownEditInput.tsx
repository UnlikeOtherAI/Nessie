import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import {
  decorateMarkdownEditor,
  extractEditorText,
  insertMarkdownEditorText,
  setMarkdownEditorText,
} from '../../../lib/markdown-editor'
import { useConcealedFenceInput } from '../../../hooks/useConcealedFenceInput'
import { useSiteAgentEditable } from '../../../hooks/useSiteAgentEditable'

interface MarkdownEditInputProps {
  value: string
  onCancel: () => void
  onChange: (value: string) => void
  onSubmit: () => void
}

export const MarkdownEditInput = ({
  value,
  onCancel,
  onChange,
  onSubmit,
}: MarkdownEditInputProps) => {
  const { t } = useTranslation('channels')
  const editorRef = useRef<HTMLDivElement>(null)
  const composingRef = useRef(false)

  useEffect(() => {
    const editor = editorRef.current
    if (!editor || extractEditorText(editor) === value) return
    setMarkdownEditorText(editor, value)
    editor.focus()
  }, [value])

  useConcealedFenceInput(editorRef, onChange)
  useSiteAgentEditable(editorRef, {
    format: 'markdown', fill: (text, { signal }) => {
      const element = editorRef.current
      if (!element || signal?.aborted) return false
      setMarkdownEditorText(element, text)
      onChange(text)
      return true
    },
  })

  return (
    <div
      ref={editorRef}
      aria-label={t('messageActions.editMarkdown')}
      className="admin-input admin-markdown-edit-input"
      contentEditable
      onCompositionEnd={(event) => {
        composingRef.current = false
        const text = extractEditorText(event.currentTarget)
        decorateMarkdownEditor(event.currentTarget, text)
        onChange(text)
      }}
      onCompositionStart={() => {
        composingRef.current = true
      }}
      onInput={(event) => {
        const editor = event.currentTarget
        const text = extractEditorText(editor)
        if (!composingRef.current) decorateMarkdownEditor(editor, text)
        onChange(text)
      }}
      onKeyDown={(event) => {
        if (event.key === 'Enter' && event.shiftKey) {
          event.preventDefault()
          onChange(insertMarkdownEditorText(event.currentTarget, '\n'))
          return
        }
        if (event.key === 'Enter') {
          event.preventDefault()
          onSubmit()
        }
        if (event.key === 'Escape') onCancel()
      }}
      role="textbox"
      suppressContentEditableWarning
    />
  )
}
