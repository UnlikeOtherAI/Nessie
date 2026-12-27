import { useCallback, useState, useSyncExternalStore } from 'react'
import { ApiClientError } from '@nessie/client-core'
import { TicketPublicationFileSchema, type TicketCommentPublicationPreview } from '@nessie/schemas'
import { useTicketPublicationDraft } from '../../../facades/approvals/hooks'

// Use the same approval and copied-file paths as the native cards. An
// incomplete inventory must never pass as a text-only comment.
const matches = (draft: TicketCommentPublicationPreview, id: string) => {
  const seen = new Set<string>()
  return draft.approvalId === id && draft.state !== 'rejected' && draft.files.every((file) => {
    const key = file.id.toLowerCase()
    if (seen.has(key)) return false
    seen.add(key)
    return TicketPublicationFileSchema.shape.mime.safeParse(file.mime).success
      && file.previewPath === `/api/v1/workflows/approvals/${id}/ticket-comment/files/${file.id}`
  })
}

// The comment can expire while its approval is still pending. Schedule one
// wake-up for that instant, even if the card gets no more realtime updates.
const useBeforeDeadline = (deadline: number) => {
  const subscribe = useCallback((notify: () => void) => {
    if (!(deadline > Date.now())) return () => {}
    let timer: number
    const schedule = () => {
      const remaining = deadline - Date.now()
      if (remaining <= 0) notify()
      else timer = window.setTimeout(schedule, Math.min(remaining, 2_147_483_647))
    }
    schedule()
    window.addEventListener('focus', notify)
    return () => {
      window.clearTimeout(timer)
      window.removeEventListener('focus', notify)
    }
  }, [deadline])
  return useSyncExternalStore(subscribe, () => deadline > Date.now(), () => false)
}

export const useTicketPublicationReview = (approvalId: string | undefined) => {
  const query = useTicketPublicationDraft(approvalId, Boolean(approvalId))
  const valid = approvalId && query.isSuccess && matches(query.data, approvalId) ? query.data : null
  const deadline = valid ? Date.parse(valid.expiresAt) : 0
  const draft = useBeforeDeadline(deadline) ? valid : null
  const [readyFiles, setReadyFiles] = useState<{ approvalId?: string; ids: string[] }>({ ids: [] })
  const onFileState = useCallback((id: string, ready: boolean) => {
    if (!approvalId) return
    setReadyFiles((previous) => {
      const ids = previous.approvalId === approvalId ? previous.ids : []
      if (ids.includes(id) === ready) return previous
      return { approvalId, ids: ready ? [...ids, id] : ids.filter((value) => value !== id) }
    })
  }, [approvalId])
  const ready = !query.isFetching && draft?.state === 'pending' && draft.files.every((file) =>
    readyFiles.approvalId === approvalId && readyFiles.ids.includes(file.id))
  const retryable = query.isError && (!(query.error instanceof ApiClientError)
    || ![400, 401, 403, 404, 410].includes(query.error.status))
  return {
    draft, onFileState, ready,
    // Background tabs can defer timers until after the person returns.
    canSubmit: () => ready && deadline > Date.now(),
    loading: query.isFetching && !draft,
    retry: retryable ? () => { void query.refetch() } : null,
  }
}
