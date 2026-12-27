import type { OutboxItem, OutboxMessage } from '../../../../facades/comms/outbox-model'

type Save = (input: {
  id: string; expectedRevision: number; editSession: string; idempotencyKey: string; message: OutboxMessage
}) => Promise<Pick<OutboxItem, 'revision'>>

type Editor = {
  revision: number
  message: OutboxMessage
  saved: OutboxMessage
  pending: number
  problem?: unknown
  session: string
  lastChange: number
  chain: Promise<void>
  timer?: ReturnType<typeof setTimeout>
  conflict: boolean
  attempt?: { message: OutboxMessage; key: string; session: string }
}

// Undo restores the agent's words. The saved recipients, sender and tracking still have to match.
const sameMessage = (a: OutboxMessage, b: OutboxMessage): boolean =>
  a === b || (a.subject === b.subject && a.body === b.body && a.to === b.to && a.cc === b.cc
    && a.senderEndpointId === b.senderEndpointId && a.trackOpens === b.trackOpens)

const unsaved = (editor: Editor): boolean =>
  editor.pending > 0 || editor.conflict || !sameMessage(editor.message, editor.saved)

/** A tab's working copies. Each item serialises its own saves against its last acknowledged revision. */
export class OutboxDraftSession {
  private editors = new Map<string, Editor>()
  private listeners = new Set<() => void>()
  private generation = 0
  subscribe = (notify: () => void) => {
    this.listeners.add(notify)
    return () => { this.listeners.delete(notify) }
  }
  snapshot = () => this.generation
  hasUnsaved() {
    return [...this.editors.values()].some(unsaved)
  }
  saveProblem(id: string) {
    return this.editors.get(id)?.problem
  }
  private publish() {
    this.generation++
    for (const notify of this.listeners) notify()
  }

  conflict(item: OutboxItem) {
    const editor = this.editors.get(item.id)
    return editor && unsaved(editor) && (editor.conflict || item.revision > editor.revision
      || !item.canChange || item.status !== 'to_review') ? editor.message : undefined
  }

  withDraft = (item: OutboxItem): OutboxItem => {
    const editor = this.editors.get(item.id)
    return editor && editor.revision >= item.revision && !this.conflict(item) && item.status === 'to_review'
      ? { ...item, message: editor.message } : item
  }

  /** Swipe and bulk actions operate on saved revisions. The reader can flush an edit or resolve a conflict. */
  forQueue = (item: OutboxItem): OutboxItem => {
    const editor = this.editors.get(item.id)
    const draft = this.withDraft(item)
    return editor && unsaved(editor) ? { ...draft, canChange: false, canSend: false } : draft
  }

  change(item: OutboxItem, message: OutboxMessage, save: Save) {
    if (this.conflict(item)) return
    let editor = this.editors.get(item.id)
    if (!editor || item.revision > editor.revision) {
      editor = { revision: item.revision, message, saved: item.message, pending: 0,
        session: crypto.randomUUID(), lastChange: Date.now(),
        chain: Promise.resolve(), conflict: false }
      this.editors.set(item.id, editor)
    }
    if (Date.now() - editor.lastChange >= 5 * 60_000) editor.session = crypto.randomUUID()
    editor.lastChange = Date.now()
    editor.message = message
    clearTimeout(editor.timer)
    if (!unsaved(editor)) {
      this.forget(item.id)
      return
    }
    editor.timer = setTimeout(() => void this.save(item.id, save).catch(() => undefined), 700)
    this.publish()
  }

  private save(id: string, write: Save) {
    const editor = this.editors.get(id)
    if (!editor) return Promise.resolve()
    clearTimeout(editor.timer)
    editor.timer = undefined
    const message = editor.message
    const session = editor.session
    editor.pending++
    const run = editor.chain.then(async () => {
      if (this.editors.get(id) !== editor) return
      if (editor.conflict) throw new Error('OUTBOX_REVISION_CONFLICT')
      if (sameMessage(editor.saved, message)) return
      if (editor.attempt?.message !== message) editor.attempt = { message, session, key: crypto.randomUUID() }
      const { key: idempotencyKey, session: editSession } = editor.attempt
      try {
        const result = await write({ id, message, editSession, idempotencyKey, expectedRevision: editor.revision })
        // The response reads the item after commit. Another writer can already have replaced our words.
        if (result.revision !== editor.revision + 1) {
          editor.conflict = true
          throw new Error('OUTBOX_REVISION_CONFLICT')
        }
        editor.revision = result.revision
        editor.saved = message
        editor.problem = undefined
      } catch (error) {
        if (typeof error === 'object' && error && 'code' in error && error.code === 'OUTBOX_REVISION_CONFLICT') {
          editor.conflict = true
        }
        editor.problem = error
        throw error
      }
    }).finally(() => {
      editor.pending--
      // Undo may need a compensating save after a queued edit succeeds. Check again once every write has settled.
      if (!unsaved(editor)) {
        clearTimeout(editor.timer)
        editor.problem = undefined
      }
      this.publish()
    })
    editor.chain = run.catch(() => undefined)
    return run
  }

  async flush(item: OutboxItem, write: Save) {
    if (this.conflict(item)) throw new Error('OUTBOX_REVISION_CONFLICT')
    const editor = this.editors.get(item.id)
    if (!editor || item.revision > editor.revision) return { message: item.message, revision: item.revision }
    await this.save(item.id, write)
    return { message: editor.saved, revision: editor.revision }
  }

  async close(id: string, write: Save) {
    const editor = this.editors.get(id)
    if (!editor) return
    const saving = this.save(id, write)
    editor.session = crypto.randomUUID()
    const nextSession = editor.session
    await saving
    if (this.editors.get(id) === editor && editor.session === nextSession && !unsaved(editor)) {
      this.forget(id)
    }
  }

  canReapply(item: OutboxItem) {
    const editor = this.editors.get(item.id)
    return !!editor && item.canChange && item.status === 'to_review' && item.revision > editor.revision
  }

  forget(id: string) {
    clearTimeout(this.editors.get(id)?.timer)
    this.editors.delete(id)
    this.publish()
  }
}
