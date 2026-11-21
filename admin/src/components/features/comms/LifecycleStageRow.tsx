import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Popover } from '../../overlays/Popover'
import { Input } from '../../shared/FormControls'
import { LifecycleStageMark, type StageAppearance } from './LifecycleStageMark'

/**
 * One stage, one row: its mark (which opens the icon choices), its name
 * (which becomes a text field when pressed), its colour swatch (the OS colour
 * picker) and Remove. Until a stage has a colour of its own the swatch shows
 * the one its mark is drawn in.
 */
export function LifecycleStageRow<M extends string>({ stage, label, disabled, maxLength, choices, current,
  choiceLabel, appearance, onMark, onName, onColor, onCommit, trailing }: {
  stage: StageAppearance; label: string; disabled: boolean; maxLength: number; choices: readonly M[]; current: M
  choiceLabel: (value: M) => string; appearance: (value: M) => StageAppearance; onMark: (value: M) => void
  onName: (name: string) => void; onColor: (color: string) => void; onCommit?: () => void; trailing?: ReactNode
}) {
  const { t } = useTranslation('commsCrm')
  const [editing, setEditing] = useState(false)
  const [iconsOpen, setIconsOpen] = useState(false)
  const anchorRef = useRef<HTMLButtonElement>(null)
  const [colour, setColour] = useState(stage.color)
  useEffect(() => {
    if (stage.color) { setColour(stage.color); return }
    const mark = anchorRef.current?.querySelector('.clients-lifecycle-icon')
    if (!mark) return
    const channels = getComputedStyle(mark).color.match(/\d+/g)?.slice(0, 3)
    if (channels?.length === 3) {
      setColour(`#${channels.map((channel) => Number(channel).toString(16).padStart(2, '0')).join('')}`)
    }
  }, [stage.color, stage.key])
  const finishName = () => { setEditing(false); onCommit?.() }
  return (
    <div className="grid min-w-0 grid-cols-[44px_minmax(0,1fr)_44px_44px] items-center gap-2 border-b border-[var(--sep)] py-3">
      <button aria-label={t('lifecycle.iconFor', { name: label })} aria-expanded={iconsOpen && !disabled}
        aria-haspopup="dialog" className="admin-button admin-button-secondary h-11 w-11 p-0" disabled={disabled}
        onClick={() => setIconsOpen(true)} ref={anchorRef} type="button">
        <LifecycleStageMark stage={stage} />
      </button>
      {editing ? <Input autoFocus aria-label={t('lifecycle.name')} disabled={disabled} maxLength={maxLength}
        onBlur={finishName} onChange={(event) => onName(event.target.value)}
        onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); finishName() } }}
        required value={label} />
        : <button className="min-h-11 min-w-0 truncate text-left text-sm text-[var(--tx)]" disabled={disabled}
          onClick={() => setEditing(true)} type="button">{label || t('lifecycle.newName')}</button>}
      {colour ? (
        <input aria-label={t('lifecycle.colourFor', { name: label || t('lifecycle.newName') })}
          className="admin-input admin-input-colour justify-self-center" disabled={disabled} onBlur={onCommit}
          onChange={(event) => onColor(event.target.value.toLowerCase())}
          type="color" value={colour} />
      ) : <span aria-hidden="true" />}
      {trailing}
      <Popover anchorRef={anchorRef} className="rounded-lg border border-[var(--sep)] bg-[var(--panel)] p-2 shadow-lg"
        label={t('lifecycle.chooseIcon')} onClose={() => setIconsOpen(false)} open={iconsOpen && !disabled} role="dialog">
        <div className="grid grid-cols-4 gap-1">
          {choices.map((icon) => <button aria-label={choiceLabel(icon)}
            aria-pressed={current === icon} className="admin-button admin-button-secondary h-11 w-11 p-0"
            key={icon} onClick={() => {
              onMark(icon); setIconsOpen(false); anchorRef.current?.focus()
            }} type="button">
            <LifecycleStageMark stage={appearance(icon)} />
          </button>)}
        </div>
      </Popover>
    </div>
  )
}
