import './code-input.css'
import { Fragment, useCallback, useEffect, useId, useMemo, useRef,
  type ClipboardEvent, type KeyboardEvent, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'

/**
 * A short code, one character per box.
 *
 * A pairing code is read off one screen and typed into another, so the shape
 * should tell you how much is left and where you are. One long text field does
 * neither, and it invites the transcription mistakes the code's own alphabet
 * was chosen to avoid.
 *
 * The behaviours that actually decide whether this is usable:
 *
 * - **Paste fills the whole code, from any box.** People copy the code rather
 *   than read it, and a segmented input that takes only the first character of
 *   a paste is worse than a plain field. Separators and case in the pasted text
 *   are ignored, so `wxyz-2345`, `WXYZ 2345` and `wxyz2345` all work.
 * - **Typing advances; corrections keep their positions.** Empty positions are
 *   spaces in the controlled value, so clearing a box never shifts its suffix.
 * - **It is still one field to a screen reader.** Each box is labelled with its
 *   position and the group carries the real label, rather than presenting as
 *   eight unexplained textboxes.
 */

export type CodeInputProps = {
  disabled?: boolean
  /** Where the dash goes. `4` renders `••••-••••`. */
  groupSize?: number
  initialFocusRef?: RefObject<HTMLInputElement | null>
  label: string
  length?: number
  numeric?: boolean
  onChange: (value: string) => void
  /** Fired when the last box is filled, so a caller can submit without a click. */
  onComplete?: (value: string) => void
  size?: 'normal' | 'large'
  /** Uppercase alphanumerics; an interior space holds an empty position. */
  value: string
}

export const CodeInput = ({
  disabled = false,
  groupSize = 4,
  initialFocusRef,
  label,
  length = 8,
  numeric = false,
  onChange,
  onComplete,
  size = 'normal',
  value,
}: CodeInputProps) => {
  const { t } = useTranslation('common')
  const groupId = useId()
  const inputs = useRef<Array<HTMLInputElement | null>>([])
  const characters = useMemo(
    () => Array.from({ length }, (_, index) => value[index]?.trim() ?? ''),
    [length, value],
  )
  const sanitize = (raw: string): string =>
    raw.toUpperCase().replace(numeric ? /[^0-9]/g : /[^A-Z0-9]/g, '').slice(0, length)

  const focusBox = useCallback((index: number) => {
    inputs.current[Math.max(0, Math.min(index, length - 1))]?.focus()
  }, [length])

  // Announced once the code is whole, so a caller can act without the person
  // hunting for a button.
  useEffect(() => {
    if (value.length === length && !value.includes(' ')) onComplete?.(value)
  }, [length, onComplete, value])

  const setAt = (index: number, character: string) => {
    const next = characters.slice()
    next[index] = character
    onChange(next.map((held) => held || ' ').join('').trimEnd())
  }

  const handlePaste = (event: ClipboardEvent<HTMLInputElement>) => {
    // The reason this component exists rather than eight bare inputs: a paste
    // has to land as a whole code, wherever the caret happens to be.
    const pasted = sanitize(event.clipboardData.getData('text'))
    if (pasted.length === 0) return
    event.preventDefault()
    onChange(pasted)
    focusBox(pasted.length)
  }

  const handleKeyDown = (index: number) => (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Backspace') {
      event.preventDefault()
      if (characters[index]) {
        setAt(index, '')
        return
      }
      // Empty box: step back and clear that one, which is what the finger meant.
      const previous = index - 1
      if (previous >= 0) {
        setAt(previous, '')
        focusBox(previous)
      }
      return
    }
    if (event.key === 'Delete') {
      event.preventDefault()
      setAt(index, '')
      return
    }
    if (event.key === 'ArrowLeft') {
      event.preventDefault()
      focusBox(index - 1)
      return
    }
    if (event.key === 'ArrowRight') {
      event.preventDefault()
      focusBox(index + 1)
    }
  }

  return (
    <div aria-labelledby={`${groupId}-label`} className="grid gap-1.5" role="group">
      <span className="sr-only" id={`${groupId}-label`}>{label}</span>
      <div className={size === 'large' ? 'code-input-large' : 'flex items-center gap-1.5'}>
        {characters.map((character, index) => (
          <Fragment key={index}>
            <input
              aria-label={t('codeInput.characterPosition', { label, position: index + 1, total: length })}
              autoComplete={index === 0 ? 'one-time-code' : 'off'}
              autoCapitalize="characters"
              autoCorrect="off"
              className={[
                size === 'large' ? 'code-input-character' : 'h-11 w-9',
                'min-w-0 rounded-lg border text-center text-base font-medium uppercase',
                'border-[var(--bd)] bg-[var(--bg2)] text-[var(--tx)]',
                'focus:border-[var(--accent)] focus:outline-none focus:ring-1',
                'focus:ring-[var(--accent)]',
              ].join(' ')}
              disabled={disabled}
              inputMode={numeric ? 'numeric' : 'text'}
              maxLength={length}
              onChange={(event) => {
                const raw = event.target.value
                if (!raw) { setAt(index, ''); return }
                const next = sanitize((event.nativeEvent as InputEvent).data ?? raw)
                if (!next) return
                // Mobile autofill can arrive as one input event rather than a paste.
                if (next.length === length) {
                  onChange(next)
                  focusBox(length - 1)
                } else {
                  setAt(index, next.slice(-1))
                  focusBox(index + 1)
                }
              }}
              onClick={(event) => event.currentTarget.select()}
              onFocus={(event) => event.target.select()}
              onKeyDown={handleKeyDown(index)}
              onPaste={handlePaste}
              ref={(element) => {
                inputs.current[index] = element
                if (index === 0 && initialFocusRef) initialFocusRef.current = element
              }}
              spellCheck={false}
              type="text"
              value={character}
            />
            {groupSize > 0 && index === groupSize - 1 && index < length - 1 ? (
              <span aria-hidden="true" className={size === 'large' ? 'code-input-separator' : 'px-0.5 text-[color:var(--tx3)]'}>
                –
              </span>
            ) : null}
          </Fragment>
        ))}
      </div>
    </div>
  )
}
