import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { Editor } from '@tiptap/react'
import { Icon } from '../../primitives/icons'
import { EmailMediaDialog } from './EmailMediaDialog'
import type { EmailComposerInsertKind, EmailComposerMedia } from './email-composer-media'

export const EmailMediaInsert = ({ editor, media }: { editor: Editor; media: EmailComposerMedia }) => {
  const { t } = useTranslation('common')
  const [insert, setInsert] = useState<{
    kind: EmailComposerInsertKind
    position: number
  } | null>(null)
  const buttons = [
    { kind: 'picture', label: t('emailMedia.picture'), icon: 'image' },
    { kind: 'video', label: t('emailMedia.video'), icon: 'play' },
    { kind: 'document', label: t('emailMedia.document'), icon: 'fileText' },
  ] as const
  return (
    <>
      <div aria-label={t('emailMedia.insert')} className="flex flex-wrap items-center gap-x-2 border-b
        border-[color:var(--sep)] px-3" role="group">
        <span className="text-xs font-medium text-[color:var(--tx3)]">{t('emailMedia.insert')}</span>
        {buttons.map(({ kind: action, icon, label }) => (
          <button className="flex min-h-11! items-center gap-1.5 rounded px-1 text-sm hover:bg-[var(--overlay)]"
            key={action} onClick={() => {
              const { empty, head, to } = editor.state.selection
              setInsert({ kind: action, position: empty ? head : to })
            }} onMouseDown={(event) => event.preventDefault()} type="button">
            <Icon name={icon} />{label}
          </button>
        ))}
      </div>
      {insert ? <EmailMediaDialog editor={editor} kind={insert.kind} media={media} position={insert.position}
        onClose={() => setInsert(null)} /> : null}
    </>
  )
}
