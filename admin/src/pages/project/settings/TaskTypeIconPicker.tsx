import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { TASK_TYPE_ICONS, type TaskTypeIcon } from '@nessie/schemas'

import { Popover } from '../../../components/overlays/Popover'
import { Icon } from '../../../components/primitives/icons'
import { TASK_TYPE_ICON_MARKS } from '../../../components/shared/task-type-icon-marks'

type TaskTypeIconPickerProps = {
  disabled?: boolean
  /** Whose mark this is — "Mark of Bug" — for assistive tech. */
  label: string
  onChange: (icon: TaskTypeIcon) => void
  value: TaskTypeIcon
}

/**
 * A ticket type's mark: a button showing the current one, opening the twelve
 * as a 4 × 3 grid. The marks are a closed set (`TASK_TYPE_ICONS`), each named
 * by what it means, so a board picks from meanings and the drawings stay the
 * icon library's.
 */
export const TaskTypeIconPicker = ({ disabled = false, label, onChange, value }: TaskTypeIconPickerProps) => {
  const { t } = useTranslation('projects')
  const anchorRef = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)
  const meaning = (icon: TaskTypeIcon) => t(`taskTypes.icons.${icon}`)

  return (
    <>
      <button
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label={t('taskTypes.iconFor', { label, icon: meaning(value) })}
        className="flex h-8 w-8 flex-none items-center justify-center rounded border border-[color:var(--sep)] text-[color:var(--tx)] hover:bg-[color:var(--overlay)] disabled:opacity-50"
        data-type-icon-picker
        disabled={disabled}
        onClick={() => setOpen((current) => !current)}
        ref={anchorRef}
        type="button"
      >
        <Icon name={TASK_TYPE_ICON_MARKS[value]} size="sm" />
      </button>
      <Popover
        anchorRef={anchorRef}
        className="rounded-lg border border-[color:var(--sep)] bg-[color:var(--panel)] p-2 shadow-lg"
        label={label}
        onClose={() => setOpen(false)}
        open={open}
        placement="bottom-start"
        role="dialog"
      >
        <div className="grid grid-cols-4 gap-1">
          {TASK_TYPE_ICONS.map((icon) => (
            <button
              aria-label={meaning(icon)}
              aria-pressed={icon === value}
              className={[
                'flex h-11 w-11 items-center justify-center rounded text-[color:var(--tx)] hover:bg-[color:var(--overlay)]',
                icon === value ? 'bg-[color:var(--accent-soft)]' : '',
              ].join(' ')}
              key={icon}
              onClick={() => {
                onChange(icon)
                setOpen(false)
                anchorRef.current?.focus()
              }}
              title={meaning(icon)}
              type="button"
            >
              <Icon name={TASK_TYPE_ICON_MARKS[icon]} size="md" />
            </button>
          ))}
        </div>
      </Popover>
    </>
  )
}
