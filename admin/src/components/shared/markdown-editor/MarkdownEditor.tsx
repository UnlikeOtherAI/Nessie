import '../email-composer/email-composer.css'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { AnyExtension } from '@tiptap/core'
import Placeholder from '@tiptap/extension-placeholder'
import { Markdown } from '@tiptap/markdown'
import { NodeSelection } from '@tiptap/pm/state'
import { EditorContent, useEditor, type Editor } from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'
import { useSiteAgentEditable } from '../../../hooks/useSiteAgentEditable'
import { Notice } from '../../primitives/Notice'
import { AttachmentImage, RichAttachmentImage, UploadPlaceholder } from './AttachmentImageNode'
import { EmailDocument } from './EmailDocumentNode'
import { mediaStarterKit } from './media-markdown-extensions'
import { RichTextToolbar } from './RichTextToolbar'
import {
  createUploadProgressStore,
  imageFilesFrom,
  insertImageUploads,
  serializeEditorMarkdown,
  type MarkdownImageUpload,
  type UploadFailure,
  type UploadProgressStore,
} from './markdown-editor-upload'

export type { MarkdownImageUpload }

/** Heading levels a Markdown field offers; a field sits under its own label, so no H1. */
export const MARKDOWN_EDITOR_HEADING_LEVELS = [2, 3] as const

/**
 * The editor's schema and Markdown handling, in one place so the round-trip
 * test exercises exactly what a person types into.
 */
export const createMarkdownEditorExtensions = ({
  placeholder = '',
  store = null,
  pictureControls = false,
  documentCards = false,
}: {
  placeholder?: string
  store?: UploadProgressStore | null
  pictureControls?: boolean
  documentCards?: boolean
} = {}): AnyExtension[] => [
  (pictureControls || documentCards ? mediaStarterKit({ pictureControls, documentCards }) : StarterKit).configure({
    heading: { levels: [...MARKDOWN_EDITOR_HEADING_LEVELS] },
    link: { openOnClick: false, autolink: true },
  }),
  pictureControls ? RichAttachmentImage : AttachmentImage,
  ...(documentCards ? [EmailDocument] : []),
  UploadPlaceholder.configure({ store }),
  Placeholder.configure({ placeholder }),
  Markdown,
]

export type MarkdownEditorProps = {
  /** The editable region's accessible name — `Description`, `Comment`. */
  ariaLabel: string
  autoFocus?: boolean
  className?: string
  /**
   * Receives the live Tiptap instance (and `null` on unmount), for a caller
   * whose own controls act on the selection — the signature editor's
   * "Insert field" menu. Reading state in render still comes from props.
   */
  editorRef?: (editor: Editor | null) => void
  /** Two lines at rest, growing with the text — the comment composer. */
  compact?: boolean
  disabled?: boolean
  onChange: (markdown: string) => void
  /** Cmd/Ctrl+Enter — post a comment, save an edit. */
  onSubmitShortcut?: () => void
  /**
   * Enables the Image button and image paste/drop. Receives each image file
   * and a progress callback; resolves with the stored attachment id, which is
   * written as `![alt](/api/attachments/<id>)`.
   */
  onUploadImage?: MarkdownImageUpload
  /** One increment per batch and one decrement after its placeholders settle. */
  onUploadBatchChange?: (delta: 1 | -1) => void
  /** Edit a selected picture's link, play button and description, or remove it. */
  pictureControls?: boolean
  /** Show a paragraph containing only a Documents link as a removable card. */
  documentCards?: boolean
  /** A surface's insertion controls, with access to this editor's selection. */
  renderInsertControls?: (editor: Editor) => ReactNode
  placeholder?: string
  /** Markdown. A change from outside re-seeds only when it differs from what the editor holds. */
  value: string
}

/**
 * The Markdown field: Tiptap in, Markdown out.
 *
 * The value is Markdown both ways (`@tiptap/markdown`), so what the person
 * formats is what the API stores and what `MessageMarkdown` renders back —
 * no HTML crosses the wire. Images are uploads: pasted, dropped or picked
 * files show a placeholder with progress, and become the inline-image form
 * when the bytes land.
 * Opt in with `pictureControls` to round-trip linked pictures and #play and
 * edit their descriptions. `documentCards` enables standalone Documents cards.
 * `renderInsertControls` adds actions alongside formatting at the caret.
 */
export const MarkdownEditor = ({
  ariaLabel,
  autoFocus = false,
  className,
  compact = false,
  disabled = false,
  documentCards = false,
  editorRef: exposeEditor,
  onChange,
  onSubmitShortcut,
  onUploadBatchChange,
  onUploadImage,
  pictureControls = false,
  placeholder,
  renderInsertControls,
  value,
}: MarkdownEditorProps) => {
  const { t } = useTranslation('common')
  const store = useMemo(() => createUploadProgressStore(), [])
  const [failures, setFailures] = useState<UploadFailure[]>([])

  // The editor is built once; its handlers read the latest props through refs.
  const onChangeRef = useRef(onChange)
  onChangeRef.current = onChange
  const onUploadRef = useRef(onUploadImage)
  onUploadRef.current = onUploadImage
  const onSubmitRef = useRef(onSubmitShortcut)
  onSubmitRef.current = onSubmitShortcut
  // What this editor last said the value was, so the echo of its own
  // `onChange` coming back as `value` never re-seeds (and never moves the caret).
  const emittedRef = useRef<string>(value)
  const editorRef = useRef<Editor | null>(null)

  const startUploads = (files: File[], pos?: number) => {
    const editor = editorRef.current
    const upload = onUploadRef.current
    if (!editor?.isEditable || !upload || files.length === 0) return
    setFailures([])
    onUploadBatchChange?.(1)
    const uploads = insertImageUploads(editor, files, {
      onFailure: (failure) => setFailures((current) => [...current, failure]),
      pos,
      store,
      upload,
    })
    void Promise.allSettled(uploads).then(() => onUploadBatchChange?.(-1))
  }
  const startUploadsRef = useRef(startUploads)
  startUploadsRef.current = startUploads

  const editor = useEditor({
    autofocus: autoFocus ? 'end' : false,
    content: value,
    contentType: 'markdown',
    editable: !disabled,
    editorProps: {
      attributes: {
        'aria-label': ariaLabel,
        'aria-multiline': 'true',
        class: 'kb-prose admin-markdown-editor-prose',
        role: 'textbox',
      },
      handleClickOn: (view, _pos, node, nodePos, _event, direct) => {
        if (!direct || !((pictureControls && node.type.name === 'image')
          || (documentCards && node.type.name === 'emailDocument'))) return false
        // Focusing can flush a DOM change. Resolve the node in the current
        // document after focus so the selection and transaction agree.
        view.focus()
        const { state } = view
        if (state.doc.nodeAt(nodePos)?.type === node.type) {
          view.dispatch(state.tr.setSelection(NodeSelection.create(state.doc, nodePos)))
        }
        return true
      },
      handleDrop: (view, event, _slice, moved) => {
        if (moved || !onUploadRef.current) return false
        const files = imageFilesFrom(event.dataTransfer?.files)
        if (files.length === 0) return false
        event.preventDefault()
        const at = view.posAtCoords({ left: event.clientX, top: event.clientY })
        startUploadsRef.current(files, at?.pos)
        return true
      },
      handleKeyDown: (_view, event) => {
        if (event.key === 'Enter' && (event.metaKey || event.ctrlKey) && onSubmitRef.current) {
          event.preventDefault()
          onSubmitRef.current()
          return true
        }
        return false
      },
      handlePaste: (_view, event) => {
        if (!onUploadRef.current) return false
        const files = imageFilesFrom(event.clipboardData?.files)
        if (files.length === 0) return false
        event.preventDefault()
        startUploadsRef.current(files)
        return true
      },
    },
    extensions: createMarkdownEditorExtensions({ placeholder, store, pictureControls, documentCards }),
    immediatelyRender: false,
    // The toolbar reads `isActive` on every render; it has to see each step.
    shouldRerenderOnTransaction: true,
    onUpdate: ({ editor: instance }) => {
      const markdown = serializeEditorMarkdown(instance)
      if (markdown === emittedRef.current) return
      emittedRef.current = markdown
      onChangeRef.current(markdown)
    },
  }, [pictureControls, documentCards])
  editorRef.current = editor
  useSiteAgentEditable(editor && !editor.isDestroyed ? editor.view.dom : null, {
    format: 'markdown',
    fill: (markdown, { signal }) => {
      if (!editor || editor.isDestroyed || !editor.isEditable || disabled || signal?.aborted) return false
      return editor.commands.setContent(markdown, { contentType: 'markdown', emitUpdate: true })
    },
  })

  useEffect(() => {
    if (!exposeEditor) return undefined
    exposeEditor(editor && !editor.isDestroyed ? editor : null)
    return () => exposeEditor(null)
  }, [editor, exposeEditor])

  useEffect(() => {
    if (!editor || editor.isDestroyed) return
    if (value === emittedRef.current) return
    emittedRef.current = value
    if (value === serializeEditorMarkdown(editor)) return
    editor.commands.setContent(value, { contentType: 'markdown', emitUpdate: false })
  }, [editor, value])

  useEffect(() => {
    // A change in editability must not save the editor's normalized Markdown as a person's edit.
    if (editor && !editor.isDestroyed) editor.setEditable(!disabled, false)
  }, [disabled, editor])

  return (
    <div
      className={['admin-markdown-editor', className].filter(Boolean).join(' ')}
      data-compact={compact ? 'true' : undefined}
      data-disabled={disabled ? 'true' : undefined}
    >
      {editor && !disabled ? (
        <RichTextToolbar
          className="admin-markdown-editor-toolbar"
          editor={editor}
          headingLevels={MARKDOWN_EDITOR_HEADING_LEVELS}
          linkShortcut
          onPickImages={onUploadImage && !renderInsertControls
            ? (files) => startUploads(imageFilesFrom(files)) : undefined}
        />
      ) : null}
      {editor && !disabled ? renderInsertControls?.(editor) : null}
      <EditorContent className="admin-markdown-editor-content" editor={editor} />
      {failures.length > 0 ? (
        <Notice className="mt-2" role="alert" size="sm" tone="danger">
          {failures.map((failure) => (
            <span className="block" key={failure.filename}>
              {t('markdownEditor.addFailed', { name: failure.filename })}
            </span>
          ))}
        </Notice>
      ) : null}
    </div>
  )
}
