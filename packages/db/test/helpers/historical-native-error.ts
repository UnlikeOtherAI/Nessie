/** Protected fixture diagnostics only; never preserve native SQL, details or row values. */
const reasons = new Set([
  'BOARD_ARCHIVED', 'The private binding was refused', 'Original staged decision required',
  'Exact original row permit required', 'Original row/source revision changed after locking',
  'Original parent revision changed after locking', 'Original parent must be activated first',
  'Fixed ownership/state sidecar update refused', 'Final original reference/parent equations refused',
  'Original bytes changed',
])
const functions = [
  'public.protect_archived_board_tasks', 'public.reject_private_agent_binding',
  'security.offline_apply_component', 'security.offline_stamp_activation_row',
  'security.offline_private_binding_permitted', 'security.offline_lock_activation_row',
  'security.offline_validate_activation_row', 'security.offline_begin_reviewed_application',
  'security.offline_check_application_commit', 'security.guard_content_owner',
] as const
const identifier = /^[a-zA-Z0-9_.]+$/

export const historicalNativeError = (error: unknown): Error => {
  const native = typeof error === 'object' && error !== null ? error as Record<string, unknown> : {}
  const relation = typeof native.message === 'string'
    ? native.message.match(/(?:relation|table) "([a-zA-Z0-9_.]+)"/)?.[1] : undefined
  const fields = [['code', native.code], ['schema', native.schema], ['relation', native.table ?? relation],
    ['routine', native.routine]].flatMap(([name, value]) =>
    typeof value === 'string' && identifier.test(value) ? [`${name}=${value}`] : [])
  if (typeof native.message === 'string' && reasons.has(native.message)) fields.push(`reason=${native.message}`)
  if (typeof native.where === 'string' && native.where.length <= 8192) {
    const frames = native.where.split('\n')
    for (const name of functions) {
      const unqualified = name.slice(name.indexOf('.') + 1)
      if (frames.some((line) => line.startsWith(`PL/pgSQL function ${name}(`)
        || line.startsWith(`PL/pgSQL function ${unqualified}(`))) fields.push(`function=${name}`)
    }
  }
  return new Error(`Original offline source operation refused (${fields.join('; ') || 'no native metadata'}).`)
}
