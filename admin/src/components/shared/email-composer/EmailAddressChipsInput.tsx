import { useState, type KeyboardEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { EmailRecipientSchema } from '@nessie/schemas'
import { Icon } from '../../primitives/icons'

const splitTokens = (raw: string): string[] =>
  raw
    .split(/[\s,;]+/)
    .map((entry) => entry.trim())
    .filter(Boolean)

export const EmailAddressChipsInput = ({
  disabled = false,
  error,
  id,
  onChange,
  placeholder,
  required = false,
  value,
}: {
  disabled?: boolean
  error?: string
  id?: string
  onChange: (value: string) => void
  placeholder?: string
  required?: boolean
  value: string
}) => {
  const { t } = useTranslation('mailConnections')
  const [inputValue, setInputValue] = useState('')
  const chips = value
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean)

  const commitTokens = (raw: string) => {
    const tokens = splitTokens(raw)
    if (tokens.length === 0) return
    const next = [...chips]
    for (const token of tokens) {
      if (!next.some((existing) => existing.toLowerCase() === token.toLowerCase())) {
        next.push(token)
      }
    }
    onChange(next.join(', '))
    setInputValue('')
  }

  const removeChip = (index: number) => {
    if (disabled) return
    const next = chips.filter((_, idx) => idx !== index)
    onChange(next.join(', '))
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (disabled) return
    if (event.key === 'Enter' || event.key === ',' || event.key === 'Tab') {
      if (inputValue.trim()) {
        event.preventDefault()
        commitTokens(inputValue)
      }
      return
    }
    if (event.key === 'Backspace' && !inputValue && chips.length > 0) {
      event.preventDefault()
      removeChip(chips.length - 1)
    }
  }

  return (
    <div className="flex min-w-0 flex-1 flex-col">
      <div
        className={[
          'flex min-h-8 flex-wrap items-center gap-1.5 rounded-md border bg-transparent px-2 py-1 text-sm',
          error ? 'border-[color:var(--danger)]' : 'border-[color:var(--sep)] focus-within:border-[color:var(--accent)]',
        ].join(' ')}
      >
        {chips.map((chip, index) => {
          const valid = EmailRecipientSchema.safeParse(chip).success
          return (
            <span
              className={[
                'inline-flex max-w-full items-center gap-1 rounded-full border px-2 py-0.5 text-xs',
                valid
                  ? 'border-[color:var(--sep)] bg-[color:var(--surface)] text-[color:var(--tx)]'
                  : 'border-[var(--danger-border)] bg-[var(--danger-soft)] text-[color:var(--danger-text)]',
              ].join(' ')}
              key={`${chip}:${index}`}
            >
              <span className="truncate">{chip}</span>
              {!disabled ? (
                <button
                  aria-label={t('compose.removeRecipient', { recipient: chip })}
                  className="rounded-full text-[color:var(--tx3)] hover:text-[color:var(--tx)]"
                  onClick={() => removeChip(index)}
                  type="button"
                >
                  <Icon name="x" size="xs" />
                </button>
              ) : null}
            </span>
          )
        })}
        <input
          aria-describedby={error && id ? `${id}-error` : undefined}
          aria-invalid={error ? true : undefined}
          aria-required={required || undefined}
          className="min-w-[9rem] flex-1 bg-transparent py-0.5 text-sm text-[color:var(--tx)] outline-none placeholder:text-[color:var(--tx3)]"
          disabled={disabled}
          id={id}
          inputMode="email"
          onBlur={() => {
            if (inputValue.trim()) commitTokens(inputValue)
          }}
          onChange={(event) => {
            const raw = event.target.value
            if (raw.includes(',') || raw.includes(';')) {
              commitTokens(raw)
            } else {
              setInputValue(raw)
            }
          }}
          onKeyDown={handleKeyDown}
          onPaste={(event) => {
            const pasted = event.clipboardData.getData('text')
            if (/[\s,;\n]/.test(pasted)) {
              event.preventDefault()
              commitTokens(inputValue ? `${inputValue},${pasted}` : pasted)
            }
          }}
          placeholder={chips.length === 0 ? placeholder : undefined}
          type="text"
          value={inputValue}
        />
      </div>
      {error ? (
        <span className="email-composer-error" id={id ? `${id}-error` : undefined} role="alert">
          {error}
        </span>
      ) : null}
    </div>
  )
}
