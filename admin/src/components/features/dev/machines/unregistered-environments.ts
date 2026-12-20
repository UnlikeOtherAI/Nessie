/** Ensure multiple unregistered connections never render identical unlabeled banners. */
export const labelUnregisteredDevEnvironments = (
  unregistered: readonly { instanceId: string; label: string }[],
): Array<{ instanceId: string; label: string }> => {
  const counts = new Map<string, number>()
  for (const app of unregistered) counts.set(app.label, (counts.get(app.label) ?? 0) + 1)
  const seen = new Map<string, number>()
  return unregistered.map(app => {
    if ((counts.get(app.label) ?? 0) <= 1) return { instanceId: app.instanceId, label: app.label }
    const index = (seen.get(app.label) ?? 0) + 1
    seen.set(app.label, index)
    return { instanceId: app.instanceId, label: `${app.label} (#${index})` }
  })
}
