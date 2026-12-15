import { useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { usePhoneLayout } from '../../../navigation/mobile-shell'
import { Popover } from '../../overlays/Popover'
import { Icon } from '../../primitives/icons'
import { EmojiPickerPanel } from '../../shared/EmojiPickerPanel'
import { toolbarButtonClass } from './channel-presentation'

// Composer emoji picker: the same panel the message reactions use, opened as a
// Popover above the toolbar and inserting the picked glyph into the input.
export const ComposerEmojiButton = ({ onSelect }: { onSelect: (emoji: string) => void }) => {
  const { t } = useTranslation('channels')
  const phoneLayout = usePhoneLayout()
  const pickerId = useId()
  const triggerRef = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)

  return (
    <div className="admin-compose-emoji">
      <button
        aria-controls={open ? pickerId : undefined}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label={t('composer.insertEmoji')}
        className={toolbarButtonClass}
        onClick={() => setOpen((current) => !current)}
        ref={triggerRef}
        title={t('composer.insertEmoji')}
        type="button"
      >
        <Icon className="admin-compose-action-icon" name="smile" size="md" />
      </button>
      {open ? (
        <Popover
          anchorRef={triggerRef}
          className="admin-compose-emoji-menu"
          id={pickerId}
          label={t('composer.insertEmoji')}
          onClose={() => setOpen(false)}
          open
          placement="top-start"
        >
          <EmojiPickerPanel
            autoFocusSearch={!phoneLayout}
            onSelect={(emoji) => {
              onSelect(emoji)
              setOpen(false)
            }}
          />
        </Popover>
      ) : null}
    </div>
  )
}
