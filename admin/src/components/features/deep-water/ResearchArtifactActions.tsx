import { useEffect, useRef, useState, type MouseEvent } from 'react'
import { useTranslation } from 'react-i18next'
import type { DeepWaterResearchRunView } from '@nessie/schemas'
import { faArrowUpRightFromSquare, faCopy, faDownload } from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import {
  copyText,
  downloadResearchArtifact,
  fetchResearchReportMarkdown,
} from '../../../facades/deep-water/artifacts'
import { researchWebUrl } from '../../../lib/research-report'
import { openExternalUrl, usesExternalUrlShell } from '../../../lib/open-external-url'
import { useApiClient } from '../../../providers/ApiClientProvider'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { downloadReportLabel } from './research-presentation'

/**
 * A finished research's artifacts, wherever its result lands — the research
 * card, the result reply and Knowledge › Research rows (nessie.md §7.9, Rule
 * zero "reuse the surface"): download the report exactly as DeepWater wrote
 * it, download its sources, copy the report's markdown, and open the public
 * page when the person published it. Each is the viewer's own authorised read
 * of the stored file; nothing here renders the Knowledge page.
 */

type CopyState =
  | { kind: 'idle' }
  | { kind: 'copying' }
  | { kind: 'copied' }
  | { kind: 'manual'; markdown: string }
  | { kind: 'failed' }

const buttonClass = 'admin-button admin-button-secondary admin-button-compact min-h-11! gap-1.5'

export const hasResearchArtifacts = (run: DeepWaterResearchRunView): boolean =>
  Boolean(run.artifacts?.report || run.artifacts?.sources || researchWebUrl(run.publicUrl))

export const ResearchArtifactActions = ({ run }: { run: DeepWaterResearchRunView }) => {
  const { t } = useTranslation('deepWater')
  const api = useApiClient()
  const { token } = useAuthSession()
  const publicUrl = researchWebUrl(run.publicUrl)
  const [copy, setCopy] = useState<CopyState>({ kind: 'idle' })
  const [downloadError, setDownloadError] = useState<string | null>(null)

  useEffect(() => {
    if (copy.kind !== 'copied') return undefined
    const timer = window.setTimeout(() => setCopy({ kind: 'idle' }), 2_000)
    return () => window.clearTimeout(timer)
  }, [copy.kind])

  if (!hasResearchArtifacts(run)) return null

  const download = (artifact: 'report' | 'sources') => {
    setDownloadError(null)
    downloadResearchArtifact(run, artifact, token).catch((error: unknown) => {
      console.error('[deep-water] artifact download failed', { artifact, error, runId: run.id })
      setDownloadError(t('artifacts.downloadFailed'))
    })
  }

  const copyMarkdown = async () => {
    setCopy({ kind: 'copying' })
    try {
      const report = await fetchResearchReportMarkdown(api, run.id)
      const outcome = await copyText(report.markdown, navigator.clipboard)
      setCopy(outcome === 'copied' ? { kind: 'copied' } : { kind: 'manual', markdown: report.markdown })
    } catch (error) {
      console.error('[deep-water] reading the report for Copy markdown failed', { error, runId: run.id })
      setCopy({ kind: 'failed' })
    }
  }

  const openPublic = (event: MouseEvent<HTMLAnchorElement>) => {
    if (!publicUrl || !usesExternalUrlShell()) return
    event.preventDefault()
    void openExternalUrl(publicUrl)
  }

  return (
    <div className="flex flex-col gap-2" data-testid="research-artifact-actions">
      <div className="flex flex-wrap items-center gap-2">
        {run.artifacts?.report ? (
          <button className={buttonClass} onClick={() => download('report')} type="button">
            <FontAwesomeIcon aria-hidden="true" className="h-3 w-3" icon={faDownload} />
            {downloadReportLabel(run.reportKind)}
          </button>
        ) : null}
        {run.artifacts?.sources ? (
          <button className={buttonClass} onClick={() => download('sources')} type="button">
            <FontAwesomeIcon aria-hidden="true" className="h-3 w-3" icon={faDownload} />
            {t('artifacts.downloadSources')}
          </button>
        ) : null}
        {run.artifacts?.report ? (
          <button
            className={buttonClass}
            disabled={copy.kind === 'copying'}
            onClick={() => void copyMarkdown()}
            type="button"
          >
            <FontAwesomeIcon aria-hidden="true" className="h-3 w-3" icon={faCopy} />
            {copy.kind === 'copied' ? t('artifacts.copied') : copy.kind === 'copying' ? t('artifacts.copying') : t('artifacts.copyMarkdown')}
          </button>
        ) : null}
        {publicUrl ? (
          <a
            className={buttonClass}
            href={publicUrl}
            onClick={openPublic}
            rel="noopener noreferrer"
            target="_blank"
          >
            <FontAwesomeIcon aria-hidden="true" className="h-3 w-3" icon={faArrowUpRightFromSquare} />
            {t('artifacts.openPublic')}
          </a>
        ) : null}
      </div>
      {downloadError ? (
        <p className="text-xs text-[color:var(--danger-text)]" role="alert">{downloadError}</p>
      ) : null}
      {copy.kind === 'failed' ? (
        <p className="text-xs text-[color:var(--danger-text)]" role="alert">
          {t('artifacts.copyFailed')}
        </p>
      ) : null}
      {copy.kind === 'manual' ? (
        <ManualCopy markdown={copy.markdown} onDone={() => setCopy({ kind: 'idle' })} />
      ) : null}
    </div>
  )
}

/**
 * The clipboard fallback: when the browser will not let Nessie copy, the
 * markdown is shown selected so the person can copy it themselves.
 */
const ManualCopy = ({ markdown, onDone }: { markdown: string; onDone: () => void }) => {
  const { t } = useTranslation('deepWater')
  const field = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    field.current?.focus()
    field.current?.select()
  }, [])
  return (
    <div className="flex flex-col gap-2" data-testid="research-manual-copy">
      <p className="text-xs text-[color:var(--tx2)]">
        {t('artifacts.manualCopyHelp')}
      </p>
      <textarea
        aria-label={t('artifacts.reportMarkdown')}
        className="admin-input h-40 w-full font-mono text-xs"
        onFocus={(event) => event.currentTarget.select()}
        readOnly
        ref={field}
        value={markdown}
      />
      <div>
        <button className="admin-button admin-button-secondary admin-button-compact min-h-11!" onClick={onDone} type="button">
          {t('common.done')}
        </button>
      </div>
    </div>
  )
}
