import { useQuery } from '@tanstack/react-query'
import { imageDataUrl } from '../../lib/image-data-url'
import { teamKeys } from './keys'

/** Public UOA bytes need no session credential, including another account's teams. */
export const readDirectoryAvatar = async (url: string, signal: AbortSignal): Promise<string> => {
  // Revalidate even an unexpired generated image. Older directory URLs can still
  // be in the browser's day-long cache after an upload. Keep UOA's URL intact.
  const response = await fetch(url, { cache: 'no-cache', credentials: 'omit', signal })
  if (!response.ok) throw new Error(`Team avatar: ${response.status}`)
  const blob = await response.blob()
  if (!blob.type.startsWith('image/')) throw new Error('Team avatar is not an image')
  return imageDataUrl(blob)
}

export const useTeamDirectoryAvatar = (url: string | null): string | null => {
  const { data } = useQuery({
    queryKey: teamKeys.directoryAvatar(url),
    queryFn: ({ signal }) => readDirectoryAvatar(url!, signal),
    enabled: Boolean(url),
    staleTime: 60_000,
    retry: false,
  })
  return data ?? null
}
