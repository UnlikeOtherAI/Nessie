import { useState, type ReactNode } from 'react'
import { fromLocalInput, toLocalInput } from '../../lib/local-datetime'
import { Input } from './FormControls'
import { FormDialog } from './FormDialog'
import { FormField } from './FormField'

export const MomentDialog = ({ busy, initial, now, onClose, onConfirm, error, words, describe }: {
  busy: boolean; initial: string; now: number; onClose: () => void; onConfirm: (iso: string) => void; error?: string
  words: { cancel: string; lead: ReactNode; title: string; confirm: string; when: string; past: string; help: string }
  describe?: (iso: string) => string
}) => {
  const [value, setValue] = useState(() => toLocalInput(initial))
  const iso = fromLocalInput(value)
  const inFuture = iso !== null && Date.parse(iso) > now
  return <FormDialog cancelLabel={words.cancel} description={words.lead} error={error ?? null}
    onClose={onClose} onSubmit={event => { event.preventDefault(); if (iso && inFuture) onConfirm(iso) }}
    open pending={busy} submitDisabled={!inFuture} submitLabel={words.confirm} title={words.title}>
    <FormField error={value && !inFuture ? words.past : undefined} help={words.help} label={words.when}>
      <Input autoFocus onChange={event => setValue(event.target.value)} type="datetime-local" value={value} />
    </FormField>
    {iso && inFuture && describe ? <p className="text-sm text-[color:var(--tx2)]">{describe(iso)}</p> : null}
  </FormDialog>
}
