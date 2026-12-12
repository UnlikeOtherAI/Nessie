import { useRef, useState } from 'react'
import { Dialog } from '../../src/components/shared/Dialog'
import { Sheet } from '../../src/components/overlays/Sheet'
import { FormField } from '../../src/components/shared/FormField'
import { Input, Select, Textarea } from '../../src/components/shared/FormControls'
import { MarkdownEditInput } from '../../src/components/features/channels/MarkdownEditInput'
import { PersonPicker } from '../../src/components/shared/PersonPicker'
import { MarkdownEditor } from '../../src/components/shared/markdown-editor/MarkdownEditor'
import { MentionInput } from '../../src/components/shared/MentionInput'
import { TokenInput, type TokenInputToken } from '../../src/components/shared/TokenInput'

/** Shared production controls, including native tab stops without a tabindex attribute. */
export const FocusSurfaces = () => {
  const params = new URLSearchParams(location.search)
  const kind = params.get('kind') ?? 'dialog'
  const last = params.get('last') ?? 'editable'
  const [open, setOpen] = useState(false)
  const [blocking, setBlocking] = useState(false)
  const [values, setValues] = useState<Record<string, string>>({})
  const [disabled, setDisabled] = useState(false)
  const [removed, setRemoved] = useState(false)
  const [person, setPerson] = useState('')
  const [tokens, setTokens] = useState<TokenInputToken[]>([])
  const completeCreation = useRef<() => void>(() => undefined)
  const set = (key: string, value: string) => setValues((current) => ({ ...current, [key]: value }))
  const content = <div className="grid gap-3 p-4">
    {kind === 'sheet' && <button type="button" onClick={() => setOpen(false)}>Close</button>}
    {['text', 'email', 'url', 'tel', 'password', 'search', 'number', 'date', 'time'].map((type) =>
      <FormField key={type} label={type + ' field'}><Input type={type} value={values[type] ?? ''}
        onChange={(event) => set(type, event.target.value)} /></FormField>)}
    <FormField label="Multiline field"><Textarea value={values.multiline ?? ''}
      onChange={(event) => set('multiline', event.target.value)} /></FormField>
    <FormField label="Choice field"><Select value={values.choice ?? 'one'}
      onChange={(event) => set('choice', event.target.value)}>
      <option value="one">One</option><option value="two">Two</option>
    </Select></FormField>
    <FormField label="File field"><Input type="file" /></FormField>
    <FormField label="Checkbox field"><Input type="checkbox" /></FormField>
    <PersonPicker label="Choose person" placeholder={person || 'Choose person'} layer="modal"
      options={[{ id: 'alex', name: 'Alex Example' }, { id: 'sofia', name: 'Sofia Example' }]}
      onSelect={(option) => setPerson(option.name)} />
    <TokenInput ariaLabel="Labels" tokens={tokens} options={[]}
      onAdd={(id) => setTokens((current) => [...current, { id, label: id }])}
      onRemove={(id) => setTokens((current) => current.filter((token) => token.id !== id))}
      onCreate={(text) => new Promise((resolve) => { completeCreation.current = () => resolve({ id: text }) })} />
    <MarkdownEditor ariaLabel="Rich description" value={values.description ?? ''}
      onChange={(value) => set('description', value)} />
    <MentionInput entities={[]} placeholder="Message composer" maxLength={1000}
      onChange={(value) => set('message', value)} onSubmit={() => undefined} />
    {!removed && <Input aria-label="Transient field" disabled={disabled}
      value={values.transient ?? ''} onChange={(event) => set('transient', event.target.value)} />}
    <button type="button" onClick={() => setBlocking(true)}>Open blocking editor</button>
    {last === 'editable' && <MarkdownEditInput value={values.markdown ?? ''}
      onChange={(value) => set('markdown', value)} onCancel={() => undefined} onSubmit={() => undefined} />}
    {last === 'summary' && <details><summary>Extra options</summary>
      <Input aria-label="Extra field" value={values.extra ?? ''}
        onChange={(event) => set('extra', event.target.value)} /></details>}
    {['frame', 'protected-frame'].includes(last) && <iframe title="Frame field"
      sandbox={last === 'frame' ? 'allow-same-origin' : ''} className="h-24 w-full"
      srcDoc={'<!doctype html><html><body><input aria-label="Inner field"></body></html>'} />}
    <div contentEditable tabIndex={-1} aria-label="Pointer-only editor" suppressContentEditableWarning />
    <fieldset disabled><Input aria-label="Disabled group field" /></fieldset>
  </div>
  Object.assign(window, { focusFixture: { disable: () => setDisabled(true), remove: () => setRemoved(true),
    enable: () => setDisabled(false),
    completeCreation: () => completeCreation.current(),
    values: () => values } })
  return <>
    <Input aria-label="Outside field" />
    <button type="button" onClick={() => setOpen(true)}>Open editor</button>
    {kind === 'sheet' ? <Sheet open={open} onClose={() => setOpen(false)} side="right" title="Shared sheet" size="lg">
      <div className="overflow-y-auto bg-[color:var(--main)]">{content}</div>
    </Sheet> : <Dialog open={open} onClose={() => setOpen(false)} title="Shared dialog" size="lg">{content}</Dialog>}
    <Dialog blocking open={blocking} onClose={() => setBlocking(false)} title="Blocking editor">
      <Input aria-label="Blocking field" value={values.blocking ?? ''}
        onChange={(event) => set('blocking', event.target.value)} />
    </Dialog>
  </>
}
