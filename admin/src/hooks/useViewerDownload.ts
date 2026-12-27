import { useState } from 'react'
import { readTeamContentContext } from '../lib/team-content-context'
import { downloadAuthedPath, saveDownloadBlob } from '../lib/uploads'

type DownloadError = 'attachment.downloadUnsupported' | 'attachment.downloadTooLarge' | 'attachment.downloadFailed'
type DownloadAttempt = { source: string | Blob; error: DownloadError | null }

export const downloadErrorKey = (error: unknown): DownloadError => {
  const code = error && typeof error === 'object' && 'code' in error ? error.code : null
  return code === 'unsupported' ? 'attachment.downloadUnsupported'
    : code === 'too-large' ? 'attachment.downloadTooLarge' : 'attachment.downloadFailed'
}

/** A viewer's controls share one download. Only the current file can show its result. */
export const useViewerDownload = (source: string | Blob | null, filename: string, token: string | null) => {
  const [sourceContext] = useState(readTeamContentContext)
  const [attempt, setAttempt] = useState<DownloadAttempt | null>(null)
  const current = attempt?.source === source ? attempt : null
  const downloading = current?.error === null
  const handleDownload = () => {
    if (!source || downloading) return
    const started = { source, error: null }
    setAttempt(started)
    const download = typeof source === 'string'
      ? downloadAuthedPath(source, filename, token)
      : saveDownloadBlob(source, filename, sourceContext)
    void download.then(
      () => setAttempt((active) => active === started ? null : active),
      (error: unknown) => setAttempt((active) =>
        active === started ? { source, error: downloadErrorKey(error) } : active),
    )
  }
  return { downloading, downloadError: current?.error, handleDownload }
}
