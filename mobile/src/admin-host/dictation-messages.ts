import type { DictationRequest } from '../../../native/dictation/contract'

export type DictationAnswer = { id: string } & ({ value: unknown } | { error: 'runtime' })

/** What a hosted screen may ask. Recording and what was dictated belong to the app's own screens. */
const ACTIONS: readonly unknown[] = ['status', 'download', 'remove', 'enable', 'open']

/** Answers one `nessie:dictation` message (`localDictationRequest` in `admin/src/facades/voice`). */
export const answerDictation = async (
  message: Record<string, unknown>, dictate: (request: DictationRequest) => Promise<unknown>,
): Promise<DictationAnswer> => {
  const { action, enabled } = message
  const id = String(message.id)
  try {
    if (!ACTIONS.includes(action)) throw new Error('request')
    const request = { action, ...(typeof enabled === 'boolean' ? { enabled } : {}) } as DictationRequest
    return { id, value: await dictate(request) }
  } catch {
    // The screen says that it did not work. Why is in the status it reads next.
    return { id, error: 'runtime' }
  }
}
