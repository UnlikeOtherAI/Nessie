import assert from 'node:assert/strict'

// The editable details fixture has no client conversation, but it does have
// Depends on and Planned. Each is its own row between Evals and Documents.
export const assertDetailsLayout = async (dialog, { desktop, box }) => {
  const body = dialog.locator('.task-dialog-body')
  const dependencies = body.getByRole('region', { name: 'Depends on', exact: true })
  const planned = body.getByRole('region', { name: 'Planned', exact: true })
  await dependencies.getByText('This ticket depends on no other tickets.', { exact: true }).waitFor()
  await planned.waitFor()
  await body.getByTestId('task-evals').waitFor()
  await body.getByTestId('task-documents').waitFor()
  await body.getByTestId('task-comment-composer').waitFor()

  const [head, meta, description, evals, depends, calendar, documents, attachments, comments] = await Promise.all([
    dialog.locator('.task-dialog-head'), dialog.locator('.task-dialog-meta'),
    body.getByTestId('task-description-read'), body.getByTestId('task-evals'), dependencies, planned,
    body.getByTestId('task-documents'), body.getByTestId('task-attachments'), body.getByTestId('task-comments'),
  ].map(box))
  if (desktop) {
    assert.ok(meta.x > head.x + head.width - 1, 'meta is the right column')
    assert.ok(documents.y < meta.y + meta.height, 'Documents starts beside the meta column, not below it')
  }
  const adjacent = (above, below, name) => {
    const gap = below.y - (above.y + above.height)
    assert.ok(gap >= 0 && gap < 40, `${name} follows the previous section directly (gap ${gap}px)`)
    assert.ok(Math.abs(below.x - head.x) < 2, `${name} stays in the description column`)
  }
  adjacent(description, evals, 'Evals')
  adjacent(evals, depends, 'Depends on')
  adjacent(depends, calendar, 'Planned')
  adjacent(calendar, documents, 'Documents')
  assert.ok(attachments.y > documents.y && comments.y > attachments.y, 'then Attachments, then Comments')
}
