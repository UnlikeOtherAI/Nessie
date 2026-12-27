import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from '../../primitives/Button'
import { Notice } from '../../primitives/Notice'
import { Dialog } from '../../shared/Dialog'
import { FormActions, FormError } from '../../shared/FormActions'
import { Select } from '../../shared/FormControls'
import { FormField } from '../../shared/FormField'
import { StepHeading } from '../../shared/StepHeading'
import type { FindingSummary } from '../../../lib/deep-test-model'
import { EPIC_GROUPS, findingGroups, severityCounts, type EpicGroup } from '../../../lib/deep-test-triage'
import { SeverityCounts, useDeepTestWords } from './deep-test-words'

/** A board tickets can be added to. */
export type ImportBoard = { id: string; isDefault: boolean; name: string }

export type ImportRequest = {
  boardId?: string
  epicTitles: Record<string, string>
  findingIds: string[]
  groupBy: EpicGroup
}
export type ImportResult = { boardPath: string; epics: number; tickets: number }

/** Epics named before the rest are only counted. */
const EPICS_SHOWN = 5

/**
 * Making tickets of findings: which epics they go into, seen before anything is made, and which board. The
 * server makes them in batches, worst first, so the count moves while it works; when it stops half way,
 * what was made stays and carrying on makes the rest.
 */
export const ImportFindingsDialog = ({ boards, findings, onClose, onImport, onOpenBoard }: {
  /** Null while they are being read. */
  boards: readonly ImportBoard[] | null
  findings: readonly FindingSummary[]
  onClose: () => void
  /** `onProgress` hears how many tickets this import has made so far. */
  onImport: (request: ImportRequest, onProgress: (made: number) => void) => Promise<ImportResult>
  onOpenBoard: (path: string) => void
}) => {
  const { t } = useTranslation('deepTest')
  const words = useDeepTestWords()
  const formId = useId()
  const [groupBy, setGroupBy] = useState<EpicGroup>('severity')
  const [chosenBoard, setBoard] = useState<string | null>(null)
  const [made, setMade] = useState(0)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<ImportResult | null>(null)

  const total = findings.length
  const epics = findingGroups(findings, groupBy)
  // Nessie uses the project's own default when none is named, so this need not wait for the boards.
  const boardId = chosenBoard ?? boards?.find((board) => board.isDefault)?.id ?? boards?.[0]?.id
  const noBoard = boards?.length === 0
  const run = async () => {
    if (busy || noBoard) return
    setBusy(true)
    setError(null)
    // What an earlier try made is counted with this one's: the server does not make those again.
    const before = made
    try {
      const done = await onImport({
        ...(boardId ? { boardId } : {}),
        epicTitles: Object.fromEntries(epics.map((group) => [group.key, words.epic(group)])),
        findingIds: findings.map(({ id }) => id),
        groupBy,
      }, (now) => setMade(before + now))
      setResult({ ...done, tickets: before + done.tickets })
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('import.failed'))
    } finally {
      setBusy(false)
    }
  }

  if (result) {
    return (
      <Dialog onClose={onClose} open title={t('import.doneTitle', { count: result.tickets })}>
        <div className="grid gap-4" data-testid="deep-test-import-done">
          <p className="text-sm text-[color:var(--tx2)]">
            {result.epics > 0 ? t('import.doneInEpics', { count: result.epics }) : t('import.doneText')}
          </p>
          <FormActions wrap>
            <Button onClick={onClose}>{t('import.close')}</Button>
            <Button data-testid="deep-test-open-board" onClick={() => onOpenBoard(result.boardPath)} variant="primary">
              {t('import.openBoard')}
            </Button>
          </FormActions>
        </div>
      </Dialog>
    )
  }
  return (
    <Dialog dismissDisabled={busy} onClose={onClose} open size="lg" title={t('import.title', { count: total })}
      footer={(
        <FormActions className="border-t border-[color:var(--sep)] py-3" wrap>
          <Button disabled={busy} onClick={onClose}>{t(made > 0 ? 'import.close' : 'cancel')}</Button>
          <Button data-testid="deep-test-import-submit" disabled={noBoard} form={formId} loading={busy} type="submit"
            variant="primary">
            {error && made > 0 ? t('import.carryOn') : t('triage.createSelected', { count: total })}
          </Button>
        </FormActions>
      )}>
      <form className="grid gap-5" data-testid="deep-test-import-dialog" id={formId} onSubmit={(event) => {
        event.preventDefault()
        void run()
      }}>
        <div className="grid gap-2">
          <StepHeading text={t('import.text')} title={t('import.what')} />
          <SeverityCounts counts={severityCounts(findings)} />
        </div>
        <FormField label={t('import.epics')}>
          <Select data-testid="deep-test-import-group" disabled={busy || made > 0} onChange={(event) => setGroupBy(event.target.value as EpicGroup)}
            value={groupBy}>
            {EPIC_GROUPS.map((by) => <option key={by} value={by}>{t(`import.by.${by}`)}</option>)}
          </Select>
        </FormField>
        {epics.length > 0 ? (
          <div className="grid gap-1.5" data-testid="deep-test-import-epics">
            <p className="text-sm text-[color:var(--tx2)]">{t('import.epicCount', { count: epics.length })}</p>
            <ul className="grid gap-1 text-sm">
              {epics.slice(0, EPICS_SHOWN).map((group) => (
                <li className="flex min-w-0 items-baseline justify-between gap-3" key={group.key}>
                  <span className="min-w-0 break-words text-[color:var(--tx)]">{words.epic(group)}</span>
                  <span className="shrink-0 text-xs tabular-nums text-[color:var(--tx3)]">
                    {t('import.ticketCount', { count: group.findings.length })}
                  </span>
                </li>
              ))}
            </ul>
            {epics.length > EPICS_SHOWN ? (
              <p className="text-xs text-[color:var(--tx3)]">{t('import.moreEpics', { count: epics.length - EPICS_SHOWN })}</p>
            ) : null}
          </div>
        ) : <p className="text-sm text-[color:var(--tx2)]">{t('import.noEpics')}</p>}
        {boards && boards.length > 1 ? (
          <FormField label={t('import.board')}>
            <Select disabled={busy || made > 0} onChange={(event) => setBoard(event.target.value)} value={boardId}>
              {boards.map((board) => <option key={board.id} value={board.id}>{board.name}</option>)}
            </Select>
          </FormField>
        ) : null}
        {noBoard ? <Notice tone="warning">{t('import.noBoard')}</Notice> : null}
        {busy || made > 0 ? (
          <p aria-live="polite" className="text-sm tabular-nums text-[color:var(--tx2)]" role="status">
            {t('import.progress', { done: words.number(made), total: words.number(total) })}
          </p>
        ) : null}
        <FormError>{error}</FormError>
      </form>
    </Dialog>
  )
}
