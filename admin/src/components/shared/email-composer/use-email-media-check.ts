import { useEffect, useState } from 'react'
import { ApiClientError } from '@nessie/client-core'
import {
  EMAIL_MEDIA_ERROR_CODES, EmailMediaRefusalSchema, type EmailDocumentShare, type EmailMediaCheck,
  type EmailMediaErrorCode, type EmailMediaRefusal,
} from '@nessie/schemas'
import type { TFunction } from 'i18next'
import { useTeamContentContext } from '../../../providers/useTeamContentContext'
import type { EmailComposerMedia } from './email-composer-media'

type MediaProblem = Pick<EmailMediaRefusal, 'code' | 'title'> & Partial<{ attachmentId: string; pageId: string }>

export const emailMediaProblems = (error: unknown): MediaProblem[] => {
  if (!(error instanceof ApiClientError)) return []
  const details = (error.details ?? {}) as { refusals?: unknown; title?: unknown }
  const refusals = Array.isArray(details.refusals) ? details.refusals.flatMap((entry: unknown) => {
    const result = EmailMediaRefusalSchema.safeParse(entry)
    return result.success ? [result.data] : []
  }) : []
  if (refusals.length) return refusals
  const code = EMAIL_MEDIA_ERROR_CODES.find((candidate) => candidate === error.code)
  if (!code) return []
  const single = EmailMediaRefusalSchema.safeParse(error.details && { ...Object(error.details), code })
  return [single.success ? single.data : { code, title: typeof details.title === 'string' ? details.title : undefined }]
}

export const mediaProblemText = (
  t: TFunction<'common'>, problem: { code: EmailMediaErrorCode; title?: string }, name?: string,
) => t(`emailMedia.${problem.code}`, {
  name: problem.title || name || t(problem.code.startsWith('EMAIL_DOCUMENT_') ? 'emailMedia.document' : 'emailMedia.picture'),
})

export const documentShareProblem = (state: EmailDocumentShare['state']): EmailMediaErrorCode | undefined => {
  if (state === 'cannotShare') return 'EMAIL_DOCUMENT_NOT_SHAREABLE'
  if (state === 'unavailable') return 'EMAIL_DOCUMENT_UNAVAILABLE'
}

export type EmailMediaReview = {
  report: EmailMediaCheck | null
  sendProblems: readonly MediaProblem[]
  pending: boolean
  failed: boolean
  blocked: boolean
}

export const useEmailMediaCheck = (
  check: EmailComposerMedia['check'] | undefined, body: string, sendError?: unknown,
): EmailMediaReview => {
  const { generation } = useTeamContentContext()
  // Only the server interprets the Markdown and identifies media. These hints avoid a request for ordinary prose.
  const candidate = Boolean(check && (body.includes('![') || body.includes('/documents/')))
  const [last, setLast] = useState<{ report: EmailMediaCheck; generation: string; body: string } | null>(null)
  const [settled, setSettled] = useState<{ body: string; failed: boolean; generation: string; refresh: number }>()
  const [refresh, setRefresh] = useState(0)
  const [attempt, setAttempt] = useState<{ error: unknown; body: string; generation: string; refresh: number }>()
  if (attempt?.error !== sendError) setAttempt({ error: sendError, body, generation, refresh })
  useEffect(() => {
    if (!candidate || !check) {
      setLast(null)
      setSettled(undefined)
      return
    }
    const controller = new AbortController()
    const recheck = () => {
      setSettled(undefined)
      setRefresh((value) => value + 1)
    }
    const timer = window.setTimeout(() => {
      void check(body, controller.signal).then((report) => {
        if (controller.signal.aborted) return
        setLast({ report, generation, body })
        setSettled({ body, failed: false, generation, refresh })
      }).catch(() => {
        if (!controller.signal.aborted) setSettled({ body, failed: true, generation, refresh })
      })
    }, 350)
    window.addEventListener('focus', recheck)
    return () => {
      window.clearTimeout(timer)
      window.removeEventListener('focus', recheck)
      controller.abort()
    }
  }, [body, candidate, check, generation, refresh])

  // Keep known refusals during a focus refresh only for the body that was checked.
  const report = candidate && last?.generation === generation && last.body === body ? last.report : null
  const current = settled?.generation === generation && settled.body === body ? settled : undefined
  const rechecked = current && !current.failed && current.refresh > (attempt?.refresh ?? 0)
  const sendProblems = candidate && attempt?.generation === generation && attempt.body === body && !rechecked
    ? emailMediaProblems(sendError) : []
  return {
    report, sendProblems,
    pending: candidate && !current,
    failed: candidate && current?.failed === true,
    blocked: Boolean(sendProblems.length || report?.refusals.length
      || report?.documents.some(({ state }) => documentShareProblem(state))),
  }
}
