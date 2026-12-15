/** Public review IDs are navigation hints, never credentials or authority.
 * The existing computer Sessions tab re-admits every review in the selected team.
 */
export const retainedIssuerReviewPath = (executorId: string, enrollmentId?: string): string => {
  const query = new URLSearchParams({ tab: 'sessions', source: 't3' })
  if (enrollmentId) query.set('retainedEnrollment', enrollmentId)
  else query.set('retainedImport', '1')
  return `/admin/computers/${encodeURIComponent(executorId)}?${query}`
}

export const retainedImportGrantPath = (executorId: string, grantId: string): string => {
  const query = new URLSearchParams({ tab: 'sessions', source: 't3', retainedGrant: grantId })
  return `/admin/computers/${encodeURIComponent(executorId)}?${query}`
}
