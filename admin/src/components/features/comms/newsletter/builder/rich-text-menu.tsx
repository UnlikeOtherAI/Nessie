import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { RichTextMenu } from '@puckeditor/core'
import type { Editor } from '@tiptap/react'
import { Link2 } from 'lucide-react'

import { Dialog } from '../../../../shared/Dialog'
import { FormField } from '../../../../shared/FormField'
import { Input } from '../../../../shared/FormControls'

/**
 * A link's address as the email may carry it: a web, mail or phone address.
 * A bare "acme.com" is a web address a person did not finish typing.
 */
export const toLinkAddress = (typed: string): string | null => {
  const value = typed.trim()
  if (!value) return null
  if (/^(https?:\/\/|mailto:|tel:)\S+$/i.test(value)) return value
  if (/^[^\s:/]+@[^\s:/]+\.[^\s:/]+$/.test(value)) return `mailto:${value}`
  return /^[^\s:]+\.[^\s:]+/.test(value) && !/\s/.test(value) ? `https://${value}` : null
}

/**
 * Puts a link on the selected words, or changes or removes the one the caret
 * is in. With nothing selected the address itself is written, linked, so the
 * button always does something a person can see.
 */
const LinkControl = ({ editor }: { editor: Editor | null }) => {
  const { t } = useTranslation('commsNewsletter')
  const [open, setOpen] = useState(false)
  const [address, setAddress] = useState('')
  const active = editor?.isActive('link') ?? false
  const start = () => {
    setAddress(String(editor?.getAttributes('link').href ?? ''))
    setOpen(true)
  }
  const href = toLinkAddress(address)
  const apply = () => {
    if (!editor || !href) return
    const chain = editor.chain().focus()
    if (active) chain.extendMarkRange('link').setLink({ href }).run()
    else if (editor.state.selection.empty) {
      chain.insertContent({ marks: [{ attrs: { href }, type: 'link' }], text: href, type: 'text' }).run()
    } else chain.setLink({ href }).run()
    setOpen(false)
  }
  const remove = () => {
    editor?.chain().focus().extendMarkRange('link').unsetLink().run()
    setOpen(false)
  }
  return (
    <>
      <RichTextMenu.Control active={active} disabled={!editor} icon={<Link2 size={16} />} onClick={start}
        title={t('builder.richText.link')} />
      {open ? (
        <Dialog onClose={() => setOpen(false)} open size="md" title={t('builder.richText.link')}>
          <form className="grid gap-4 pt-3" onSubmit={(event) => { event.preventDefault(); apply() }}>
            <FormField label={t('builder.richText.linkAddress')}>
              <Input autoFocus onChange={(event) => setAddress(event.target.value)}
                placeholder={t('builder.richText.linkPlaceholder')} value={address} />
            </FormField>
            <div className="flex flex-wrap justify-end gap-2">
              {active ? (
                <button className="admin-button admin-button-secondary" onClick={remove} type="button">
                  {t('builder.richText.linkRemove')}
                </button>
              ) : null}
              <button className="admin-button admin-button-primary" disabled={!href} type="submit">
                {t('builder.richText.linkApply')}
              </button>
            </div>
          </form>
        </Dialog>
      ) : null}
    </>
  )
}

type MenuProps = { children: ReactNode; editor: Editor | null }

/**
 * The Text block's formatting, beside its settings: exactly what an email
 * keeps (`NEWSLETTER_RICH_TEXT`) — bold, italic, underline, links, lists, a
 * quote and where the paragraph sits. Headings are their own block.
 */
export const renderTextMenu = ({ editor }: MenuProps): ReactNode => (
  <RichTextMenu>
    <RichTextMenu.Group>
      <RichTextMenu.Bold />
      <RichTextMenu.Italic />
      <RichTextMenu.Underline />
      <LinkControl editor={editor} />
    </RichTextMenu.Group>
    <RichTextMenu.Group>
      <RichTextMenu.ListSelect />
      <RichTextMenu.AlignSelect />
    </RichTextMenu.Group>
  </RichTextMenu>
)

/** The same on the canvas, over the words being typed: the four a sentence needs. */
export const renderInlineTextMenu = ({ editor }: MenuProps): ReactNode => (
  <RichTextMenu>
    <RichTextMenu.Group>
      <RichTextMenu.Bold />
      <RichTextMenu.Italic />
      <RichTextMenu.Underline />
      <LinkControl editor={editor} />
    </RichTextMenu.Group>
  </RichTextMenu>
)
