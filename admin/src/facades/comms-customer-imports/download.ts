import { ApiClientError } from '@nessie/client-core'
import { ApiErrorSchema } from '@nessie/schemas'
import { getBaseUrl } from '../../lib/api-client'
import { customerImportIssuesPath } from './api'

/** Authenticated bytes with an account fence before displaying the download. */
export const downloadCustomerImportIssues = async (
  id: string,
  token: string,
  isCurrent: () => boolean,
): Promise<void> => {
  if (!isCurrent()) return
  const response = await fetch(`${getBaseUrl()}${customerImportIssuesPath(id)}`, {
    headers: { authorization: `Bearer ${token}` },
  })
  if (!response.ok) {
    const parsed = ApiErrorSchema.safeParse(await response.json().catch(() => null))
    throw new ApiClientError('Import download refused', parsed.success ? parsed.data.error.code : undefined, response.status)
  }
  const bytes = await response.blob()
  if (!isCurrent()) return
  const url = URL.createObjectURL(bytes)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = 'client-import-issues.csv'
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  URL.revokeObjectURL(url)
}
