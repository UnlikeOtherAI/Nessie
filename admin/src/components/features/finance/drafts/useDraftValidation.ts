import { useCallback, useEffect, useId, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { DraftBuffer } from '../../../../facades/finance-drafts/model'
import { draftFieldId, draftFieldIssues, draftFieldTab, draftValidationMessageIds,
  type DraftFieldIssue } from '../../../../facades/finance-drafts/validation'

export const useDraftValidation = (buffer: DraftBuffer, enabled: boolean, tab: 'parties' | 'document' | 'lines' | 'files',
  setTab: (tab: 'parties' | 'document' | 'lines' | 'files') => void) => {
  const { t } = useTranslation('finance')
  const scope = useId()
  const fieldId = useCallback((path: string) => draftFieldId(scope, path), [scope])
  const issues = useMemo(() => draftFieldIssues(buffer), [buffer])
  const [reviewed, setReviewed] = useState<DraftFieldIssue[]>([])
  const [focusPath, setFocusPath] = useState<string | null>(null)
  // An autosave rejection or leaving a control reveals errors. Do not announce each keystroke.
  useEffect(() => {
    if (!enabled) return
    const timer = window.setTimeout(() => setReviewed(issues), 1500)
    return () => window.clearTimeout(timer)
  }, [enabled, issues])
  useEffect(() => {
    if (!enabled || focusPath === null || tab !== draftFieldTab(focusPath)) return
    const frame = window.requestAnimationFrame(() => {
      const field = document.getElementById(fieldId(focusPath))
      if (!field) return
      field.focus(); field.scrollIntoView({ block: 'center' }); setFocusPath(null)
    })
    return () => window.cancelAnimationFrame(frame)
  }, [enabled, fieldId, focusPath, tab])
  const errors = Object.fromEntries(reviewed.filter(previous => issues.some(current => current.path === previous.path
    && current.kind === previous.kind)).map(issue => [issue.path, t(draftValidationMessageIds[issue.kind])]))
  return { errors, fieldId, review: () => setReviewed(issues), firstError: () => {
    setReviewed(issues)
    const first = issues.find(issue => issue.path)
    if (first) { setTab(draftFieldTab(first.path)); setFocusPath(first.path) }
  } }
}
