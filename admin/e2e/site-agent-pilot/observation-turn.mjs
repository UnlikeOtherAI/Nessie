import assert from 'node:assert/strict'

/** Model fixture deliberately consumes lastToolResult, never the newer currentPage inventory. */
export const inspectedControl = (input, name) => {
  assert.equal(input.result?.name, 'page_inspect')
  assert.equal(input.result.status, 'observed')
  const target = input.result.value?.controls.find((control) => control.name === name)
  assert.ok(target, `Missing explicitly inspected control ${name}`)
  return target.ref
}

export const inspectionFillAnswers = ({ target, value, reply, beforeFill, expectedStatus = 'dispatched' }) => [
  { reply: '', action: { name: 'page_inspect', arguments: {} } },
  async (input) => {
    const ref = inspectedControl(input, target)
    await beforeFill?.()
    return { reply: '', action: { name: 'page_fill', arguments: { fields: [{ ref, value }] } } }
  },
  (input) => {
    assert.equal(input.result?.name, 'page_fill')
    const outcomeSummary = {
      status: input.result.status,
      error: input.result.error,
      outcomes: Array.isArray(input.result.value)
        ? input.result.value.slice(0, 10).map(({ status, error, value: fields }) => ({ status, error,
          fields: Array.isArray(fields) ? fields.slice(0, 10).map(({ status: fieldStatus, error: fieldError }) =>
            ({ status: fieldStatus, error: fieldError })) : undefined,
        }))
        : undefined,
    }
    assert.equal(input.result.status, expectedStatus, JSON.stringify(outcomeSummary))
    if (expectedStatus === 'failed') assert.equal(outcomeSummary.error
      ?? outcomeSummary.outcomes?.find(({ status }) => status === 'failed')?.error, 'stale_target')
    return { reply }
  },
]
