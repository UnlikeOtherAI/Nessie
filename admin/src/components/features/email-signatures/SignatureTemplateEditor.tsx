import { useCallback, useRef, useState } from 'react'
import type { Editor } from '@tiptap/react'
import { useTranslation } from 'react-i18next'
import { normalizeSignatureTokens, SIGNATURE_PICTURE_UPLOAD_MAX_BYTES,
  SIGNATURE_PICTURE_UPLOAD_MAX_KB, type SignatureField } from '@nessie/schemas'

import { uploadAttachment } from '../../../lib/uploads'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { ContextMenu } from '../../overlays/ContextMenu'
import { useContextMenu } from '../../overlays/useContextMenu'
import { TabBar } from '../../primitives/TabBar'
import { FormError } from '../../shared/FormActions'
import { MarkdownEditor } from '../../shared/markdown-editor/MarkdownEditor'

type EditorMode = 'visual' | 'raw'

/**
 * The template's writing surface: WYSIWYG (Visual) and the same Markdown as
 * text (Raw), with an Insert-field menu that drops a `{KEY}` token at the
 * caret in either mode. The value is one Markdown string both ways, so
 * switching modes never converts anything.
 */
export const SignatureTemplateEditor = ({
  disabled = false,
  fields,
  onChange,
  value,
}: {
  disabled?: boolean
  fields: SignatureField[]
  onChange: (markdown: string) => void
  value: string
}) => {
  const { t } = useTranslation('emailSignatures')
  const { token } = useAuthSession()
  const [mode, setMode] = useState<EditorMode>('visual')
  const [pictureTooLarge, setPictureTooLarge] = useState(false)
  const menu = useContextMenu()
  const insertButtonRef = useRef<HTMLButtonElement | null>(null)
  const visualEditorRef = useRef<Editor | null>(null)
  const rawRef = useRef<HTMLTextAreaElement | null>(null)
  const exposeEditor = useCallback((editor: Editor | null) => {
    visualEditorRef.current = editor
  }, [])

  const builtinFields = [
    { key: 'FULL_NAME', label: t('fields.builtin.fullName') },
    { key: 'EMAIL', label: t('fields.builtin.email') },
  ]

  const insertToken = (key: string) => {
    const tokenText = `{${key}}`
    if (mode === 'visual') {
      visualEditorRef.current?.chain().focus().insertContent(tokenText).run()
      return
    }
    const area = rawRef.current
    if (!area) return
    // At the caret while the area has focus; otherwise on a line of its own at
    // the end — inserting at position 0 glued {PHONE} to the greeting.
    const focused = document.activeElement === area
    const start = focused ? area.selectionStart ?? value.length : value.length
    const end = focused ? area.selectionEnd ?? start : start
    const lead = !focused && value.length > 0 && !value.endsWith('\n') ? '\n' : ''
    const next = value.slice(0, start) + lead + tokenText + value.slice(end)
    onChange(next)
    requestAnimationFrame(() => {
      area.focus()
      const caret = start + lead.length + tokenText.length
      area.setSelectionRange(caret, caret)
    })
  }

  const uploadImage = useCallback(
    async (file: File) => {
      const tooLarge = file.size > SIGNATURE_PICTURE_UPLOAD_MAX_BYTES
      setPictureTooLarge(tooLarge)
      if (tooLarge) throw new Error('SIGNATURE_PICTURE_TOO_LARGE')
      return uploadAttachment(file, token)
    },
    [token],
  )

  return (
    <div className="grid min-w-0 gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <TabBar
          ariaLabel={t('editor.modeLabel')}
          items={[
            { label: t('editor.visual'), value: 'visual' },
            { label: t('editor.raw'), value: 'raw' },
          ]}
          onChange={(next) => {
            // The WYSIWYG serializer escapes Markdown punctuation inside
            // tokens (`\{FULL\_NAME\}`); the raw view shows them canonical.
            if (next === 'raw') {
              const normalized = normalizeSignatureTokens(value)
              if (normalized !== value) onChange(normalized)
            }
            setMode(next as EditorMode)
          }}
          role="radiogroup"
          value={mode}
        />
        <button
          aria-expanded={menu.anchor !== null}
          aria-haspopup="menu"
          className="admin-button admin-button-secondary admin-button-compact"
          disabled={disabled}
          onClick={(event) => menu.openFor(event.currentTarget)}
          ref={insertButtonRef}
          type="button"
        >
          {t('editor.insertField')}
        </button>
        <ContextMenu
          anchor={menu.anchor}
          items={[
            { kind: 'heading', label: t('editor.insertAutomatic') },
            ...builtinFields.map((field) => ({
              kind: 'item' as const,
              id: field.key,
              label: field.label,
              detail: `{${field.key}}`,
              onSelect: () => insertToken(field.key),
            })),
            ...(fields.length > 0
              ? [
                  { kind: 'heading' as const, label: t('editor.insertPersonal') },
                  ...fields.map((field) => ({
                    kind: 'item' as const,
                    id: field.id,
                    label: field.label,
                    detail: `{${field.key}}`,
                    onSelect: () => insertToken(field.key),
                  })),
                ]
              : []),
          ]}
          label={t('editor.insertField')}
          onClose={menu.close}
          returnFocusRef={insertButtonRef}
        />
      </div>

      {pictureTooLarge ? <FormError>{t('design.pictureTooLarge', { max: SIGNATURE_PICTURE_UPLOAD_MAX_KB })}</FormError> : null}
      {mode === 'visual' ? (
        <MarkdownEditor
          ariaLabel={t('editor.ariaLabel')}
          disabled={disabled}
          editorRef={exposeEditor}
          onChange={onChange}
          onUploadImage={uploadImage}
          placeholder={t('editor.placeholder')}
          value={value}
        />
      ) : (
        <textarea
          aria-label={t('editor.ariaLabel')}
          className="admin-input min-h-48 font-mono text-sm leading-relaxed"
          disabled={disabled}
          onChange={(event) => onChange(event.target.value)}
          placeholder={t('editor.placeholder')}
          ref={rawRef}
          rows={10}
          value={value}
        />
      )}
      <p className="text-xs text-[color:var(--tx3)]">{t('editor.hint')}</p>
    </div>
  )
}
