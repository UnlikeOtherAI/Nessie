import { useState } from 'react'
import { readTeamContentContext } from '../lib/team-content-context'
import { downloadAuthedPath, saveDownloadBlob } from '../lib/uploads'

type DownloadError = 'attachment.downloadUnsupported' | 'attachment.downloadTooLarge' | 'attachment.downloadFailed'
type DownloadAttempt = { source: string | Blob; contentVersion: string | undefined; error: DownloadError | null }

export const downloadErrorKey = (error: unknown): DownloadError => {
  const code = error && typeof error === 'object' && 'code' in error ? error.code : null
  return code === 'unsupported' ? 'attachment.downloadUnsupported'
    : code === 'too-large' ? 'attachment.downloadTooLarge' : 'attachment.downloadFailed'
}

/** Only the current file can show its result. Generated copies can change at the same URL. */
export const useViewerDownload = (
  source: string | Blob | null, filename: string, token: string | null, contentVersion?: string,
) => {
  const [sourceContext] = useState(readTeamContentContext)
  const [attempt, setAttempt] = useState<DownloadAttempt | null>(null)
  const current = attempt && attempt.source === source && attempt.contentVersion === contentVersion ? attempt : null
  const downloading = current?.error === null
  const handleDownload = () => {
    if (!source || downloading) return
    const started = { source, contentVersion, error: null }
    setAttempt(started)
    const download = typeof source === 'string'
      ? downloadAuthedPath(source, filename, token)
      : saveDownloadBlob(source, filename, sourceContext)
    void download.then(
      () => setAttempt((active) => active === started ? null : active),
      (error: unknown) => setAttempt((active) =>
        active === started ? { ...started, error: downloadErrorKey(error) } : active),
    )
  }
  return { downloading, downloadError: current?.error, handleDownload }
}
