import assert from 'node:assert/strict'
import { MeResponseSchema } from '@nessie/schemas'

const profile = teamId => MeResponseSchema.parse({
  auth: { autoRedirectToSso: false, providerId: 'local', providerType: 'local-bootstrap' },
  context: {
    bootstrapMode: false, channelId: null, organizationId: '10000000-0000-4000-8000-000000000001',
    projectId: '10000000-0000-4000-8000-000000000002', teamId,
  },
  session: { issuedAt: '2026-09-20T09:00:00.000Z', sessionId: '90000000-0000-4000-8000-000000000001' },
  user: {
    displayName: 'Ondřej Rafaj', email: 'ondrej@example.test', id: '20000000-0000-4000-8000-000000000001',
    roleIds: ['owner'],
  },
})
const first = profile('90000000-0000-4000-8000-000000000002')
const sibling = profile('90000000-0000-4000-8000-000000000003')
const key = ({ context, user }) => `nessie.ticketDestination.${context.organizationId}.${context.teamId}.${user.id}`

export const destinationKey = key(first)
export const taskDialogProfile = url => new URL(url).searchParams.get('team') === 'sibling' ? sibling : first

// A board can be shared across teams. Both offer the same boards to the same
// person, so visibility filtering alone cannot isolate their preferences.
export const checkSiblingDestination = async (page, { board, otherBoard, project, otherProject }) => {
  await page.locator(`[data-ticket-team="${sibling.context.teamId}"]`).waitFor({ state: 'attached' })
  const dialog = page.getByRole('dialog', { name: 'New task' })
  const field = dialog.getByRole('combobox', { name: 'Board' })
  await field.waitFor()
  assert.equal(await field.inputValue(), board, 'a sibling team starts on its own default')
  await dialog.getByRole('combobox', { name: 'Project' }).selectOption(otherProject)
  await field.waitFor({ state: 'detached' })
  const read = async storageKey => JSON.parse(await page.evaluate(k => localStorage.getItem(k), storageKey))
  assert.deepEqual(await read(key(sibling)), { boardId: null, projectId: otherProject })
  assert.deepEqual(await read(destinationKey), { boardId: otherBoard, projectId: project })
  await page.close()
}
