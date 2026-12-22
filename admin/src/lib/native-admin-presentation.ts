/** Native controls hold only opaque command numbers. Their handlers stay with the
 * mounted data source and cannot be invoked by another route, team or revision. */
export type Command = () => void
export type FormValues = Readonly<Record<string, string>>
type Field = {
  kind: 'field' | 'area' | 'toggle' | 'time' | 'dateTime'
  label: string; form: string; value: string; detail?: string; required?: boolean; error?: string
  placeholder?: string; limit?: number; disabled?: boolean; richText?: boolean
  /** Expressions and identifiers must retain the user's case and spelling. */
  verbatim?: boolean
  /** Opt in to validated draft updates for settings that save as they change. */
  run?: (values: FormValues) => void
}
// Secure entries have no initial value and cannot publish changes. Only a form's explicit submit reads them.
type Secret = Omit<Field, 'kind' | 'run' | 'value'> & { kind: 'secret'; value?: never; run?: never }
type Submission = { kind: 'submit'; label: string; form: string; run: (values: FormValues) => void
  primary?: boolean; danger?: boolean; disabled?: boolean }
type Choice = { id: string; label: string; run: Command; danger?: boolean }
export type AdminItem = { id: string } & (
  | { kind: 'row'; label: string; detail?: string; meta?: string; avatar?: boolean; portrait?: string; run?: Command; danger?: boolean; choices?: Choice[] }
  | { kind: 'button'; label: string; run: Command; primary?: boolean; danger?: boolean; disabled?: boolean }
  | { kind: 'newsImage' | 'signatureImage' | 'smsEvidence' | 'teamAvatar' | 'profileAvatar' | 'themeArchive' | 'workflowFile';
     checked?: boolean; label: string; detail: string; fileId?: string; selected?: string; disabled?: boolean
    error: string; run: (receipt: unknown) => void }
  | { kind: 'keyReveal' | 'webhookSecret'; label: string; words: Record<string, string> }
  | { kind: 'pushUpload'; label: string; words: Record<string, string>
    submit: string; progress: string; error: string; run: Command }
  | { kind: 'browserSetup'; label: string; detail: string; placeholder: string; projectLabel: string; project: string
    requiredMessage: string; submit: string; progress: string; error: string; run: Command }
  | { kind: 'templateUpload'; label: string; detail: string; submit: string; progress: string; error: string
    run: (receipt: unknown) => void }
  | { kind: 'switchRow'; label: string; detail?: string; checked: boolean; run?: Command }
  | { kind: 'clock'; dateOnly?: boolean; label: string; value: string; run: (milliseconds: number) => void }
  | Field | Secret | Submission
  | { kind: 'imagePreview'; label: string; value: string }
  | { kind: 'mailBody'; value: string; html?: string; checked: boolean; label?: string; detail?: string }
  | { kind: 'mailFile'; fileId: string; mime: string; sizeBytes: string; label: string }
  | { kind: 'markdown'; value: string }
  | { kind: 'message'; label: string; meta: string; value: string; copy: string }
  | { kind: 'code'; label: string; value: string; sensitive?: boolean; copy: string; copied: string }
  | { kind: 'workflowCanvas'; diagram: { nodes: object[]; links: object[] }; words: Record<string, string>
    disabled: boolean; checked: boolean; run: (receipt: unknown) => void }
  | { kind: 'notice'; label: string; tone?: 'warning' | 'danger' | 'success' }
  | { kind: 'empty'; label: string; detail?: string }
  | { kind: 'loading'; label?: string }
  | { kind: 'tabs' | 'chips' | 'select'; label: string; selected: string; choices: Choice[] }
  | { kind: 'pager'; page: number; pageCount: number; next?: Command; previous?: Command }
)
export type AdminSheet = { title: string; items: AdminItem[]; close: Command }
export type AdminScreen = {
  title: string; items: AdminItem[]; sheet?: AdminSheet
  /** Reuse the installed session views with the original address, grant and back stack. */
  sessionView?: 'catalog' | 'detail'
}
export type AdminPublisher = { publish: (screen: AdminScreen) => void }

function isField(item: AdminItem): item is (Field | Secret) & { id: string } {
  return item.kind === 'secret' || item.kind === 'field' || item.kind === 'area' || item.kind === 'toggle'
    || item.kind === 'time' || item.kind === 'dateTime'
}

// Only the declared fields on the visible form may be submitted, including unchanged values.
function submitForm(items: AdminItem[], item: Submission | Field, payload?: string) {
  if (!payload) return
  const fields = items.filter(isField).filter(field =>
    field.form === item.form && (field.kind !== 'secret' || item.kind === 'submit'))
  let input: unknown
  try { input = JSON.parse(payload) } catch { return }
  if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).length !== fields.length) return
  const values: Record<string, string> = {}
  for (const field of fields) {
    if (!Object.hasOwn(input, field.id)) return
    const value: unknown = (input as Record<string, unknown>)[field.id]
    if (typeof value !== 'string' || (field.limit !== undefined && value.length > field.limit)
      || (field.kind === 'toggle' && value !== 'true' && value !== 'false')
      || ((field.kind === 'time' || field.kind === 'dateTime')
        && (!/^-?\d{1,16}$/.test(value) || !Number.isFinite(new Date(Number(value)).getTime())))
      || (field.kind === 'secret' && field.required && !value)
      || (field.disabled && value !== field.value)) return
    values[field.id] = value
  }
  item.run?.(values)
}

export class AdminPresentation implements AdminPublisher {
  private wire = ''
  private revision = 0
  private actions: ((payload?: string) => void)[] = []
  private readonly completedReads = new Map<string, string>()
  private send?: (wire: string) => void

  constructor(readonly path: string, readonly scope?: { routeKey: string; generation: string }) {}

  connect(send: (wire: string) => void) {
    this.send = send
    if (this.wire) send(this.snapshot())
    return () => { if (this.send === send) this.send = undefined }
  }

  private snapshot() {
    return JSON.stringify({ path: this.path, revision: this.revision, screen: JSON.parse(this.wire) })
  }

  publish = (screen: AdminScreen) => {
    const actions: ((payload?: string) => void)[] = []
    const controls = (items: AdminItem[]) => items.map(item => {
      if (item.kind === 'workflowCanvas' || item.kind === 'templateUpload' || item.kind === 'newsImage'
        || item.kind === 'signatureImage' || item.kind === 'smsEvidence'
        || item.kind === 'teamAvatar' || item.kind === 'profileAvatar'
        || item.kind === 'themeArchive' || item.kind === 'workflowFile') {
        // A picker locks while its selected file is read. Keep only that attempt's
        // completion live. A disabled picker without an active read accepts nothing.
        const attempt = 'selected' in item ? item.selected : undefined
        if ('disabled' in item && item.disabled && item.kind !== 'workflowCanvas' && !attempt) {
          return { ...item, run: undefined }
        }
        return { ...item, run: actions.push(payload => {
          if (!payload) return
          let receipt: unknown
          try { receipt = JSON.parse(payload) } catch { return }
          if (attempt) {
            if (!receipt || typeof receipt !== 'object' || !('attempt' in receipt)
              || receipt.attempt !== attempt || 'picked' in receipt) return
            // Native callbacks can repeat before React removes the pending read.
            // Keep only its ID, never the file data, across intervening renders.
            if (this.completedReads.get(item.id) === attempt) return
            this.completedReads.set(item.id, attempt)
          }
          item.run(receipt)
        }) }
      }
      if ('disabled' in item && item.disabled) return { ...item, run: undefined }
      if (item.kind === 'clock') return { ...item, run: actions.push(payload => {
        if (!payload || !/^-?\d{1,16}$/.test(payload)) return
        const milliseconds = Number(payload)
        if (Number.isFinite(new Date(milliseconds).getTime())) item.run(milliseconds)
      }) }
      if (isField(item) && item.run) return { ...item,
        run: actions.push(payload => submitForm(items, item, payload)) }
      if (item.kind === 'submit') return { ...item, run: actions.push(payload => submitForm(items, item, payload)) }
      return item
    })
    const wire = JSON.stringify({
      title: screen.title, sessionView: screen.sessionView, items: screen.sheet
        ? JSON.parse(JSON.stringify(screen.items, (_key, value: unknown) => typeof value === 'function' ? 0 : value))
        : controls(screen.items),
      sheet: screen.sheet && { ...screen.sheet, items: controls(screen.sheet.items) },
    }, (_key, value: unknown) => typeof value === 'function' ? actions.push(payload => { if (payload === undefined) value() }) : value)
    this.actions = actions
    if (wire === this.wire) return
    this.wire = wire
    this.revision++
    this.send?.(this.snapshot())
  }

  perform(value: string) {
    if (!this.send) return
    const match = /^(\d+):(\d+)(?::(.*))?$/s.exec(value)
    if (!match || Number(match[1]) !== this.revision) return
    const key = Number(match[2])
    if (Number.isSafeInteger(key) && key > 0) this.actions[key - 1]?.(match[3])
  }
}
