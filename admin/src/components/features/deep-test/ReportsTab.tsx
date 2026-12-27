import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from '../../primitives/Button'
import { Notice } from '../../primitives/Notice'
import { Pill } from '../../primitives/Pill'
import { DataTable } from '../../shared/DataTable'
import { Dialog } from '../../shared/Dialog'
import { EmptyState } from '../../shared/EmptyState'
import { Select } from '../../shared/FormControls'
import { FormField } from '../../shared/FormField'
import type { DeepTestReport, ReviewPartKind } from '../../../lib/deep-test-model'
import { TrackPill, useDeepTestWords } from './deep-test-words'

type ReportsTabProps = {
  availableTracks: readonly ReviewPartKind[]
  example?: boolean
  onDownloadReport?: (reportId: string) => Promise<void>
  onLoadReportContent?: (reportId: string) => Promise<{ contentType: string; text: string }>
  onRequestReport?: (input: { format: 'html' | 'json' | 'markdown' | 'pdf'; track?: ReviewPartKind }) => Promise<void>
  reports: readonly DeepTestReport[]
}

/** The names of file formats, the same in every language. */
const REPORT_FORMATS = { html: 'HTML', json: 'JSON', markdown: 'Markdown', pdf: 'PDF' }

const formatBytes = (sizeBytes: number | null): string => {
  if (sizeBytes == null) return '—'
  if (sizeBytes < 1024) return `${sizeBytes} B`
  return `${Math.round(sizeBytes / 1024)} KB`
}

export const ReportsTab = ({
  availableTracks,
  example = false,
  onDownloadReport,
  onLoadReportContent,
  onRequestReport,
  reports,
}: ReportsTabProps) => {
  const { t } = useTranslation('deepTest')
  const words = useDeepTestWords()
  const [format, setFormat] = useState<'html' | 'json' | 'markdown' | 'pdf'>('html')
  const [track, setTrack] = useState<string>('')
  const [requesting, setRequesting] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)
  const [preview, setPreview] = useState<{
    contentType: string
    error?: string
    label: string
    loading: boolean
    reportId: string
    text: string
  } | null>(null)

  const handleGenerate = async () => {
    if (!onRequestReport || requesting) return
    setRequesting(true)
    setActionError(null)
    try {
      await onRequestReport({
        format,
        ...(track ? { track: track as ReviewPartKind } : {}),
      })
    } catch (err) {
      setActionError(err instanceof Error ? err.message : t('reports.generateFailed'))
    } finally {
      setRequesting(false)
    }
  }

  const openPreview = async (report: DeepTestReport) => {
    if (!onLoadReportContent) return
    const trackLabel = report.track ? words.track(report.track).label : t('reports.allTracks')
    const label = `${trackLabel} · ${report.format.toUpperCase()}`
    setPreview({ contentType: '', label, loading: true, reportId: report.id, text: '' })
    try {
      const res = await onLoadReportContent(report.id)
      setPreview({ contentType: res.contentType, label, loading: false, reportId: report.id, text: res.text })
    } catch (err) {
      setPreview({
        contentType: '',
        error: err instanceof Error ? err.message : t('reports.previewFailed'),
        label,
        loading: false,
        reportId: report.id,
        text: '',
      })
    }
  }

  const handleDownload = async (reportId: string) => {
    if (!onDownloadReport) return
    setActionError(null)
    try {
      await onDownloadReport(reportId)
    } catch (err) {
      setActionError(err instanceof Error ? err.message : t('reports.downloadFailed'))
    }
  }

  const formattedText =
    preview && preview.contentType.includes('application/json')
      ? (() => {
          try {
            return JSON.stringify(JSON.parse(preview.text), null, 2)
          } catch {
            return preview.text
          }
        })()
      : preview?.text ?? ''

  return (
    <div className="grid gap-4" data-testid="deep-test-reports-tab">
      {!example && onRequestReport ? (
        <div className="flex flex-wrap items-end gap-3 rounded-lg border border-[color:var(--sep)] p-3">
          {availableTracks.length > 1 ? <FormField label={t('reports.track')}>
            <Select onChange={(e) => setTrack(e.target.value)} value={track}>
              <option value="">{t('reports.allTracks')}</option>
              {availableTracks.map((tr) => (
                <option key={tr} value={tr}>
                  {words.track(tr).label}
                </option>
              ))}
            </Select>
          </FormField> : null}
          <FormField label={t('reports.format')}>
            <Select
              onChange={(e) => setFormat(e.target.value as 'html' | 'json' | 'markdown' | 'pdf')}
              value={format}
            >
              {Object.entries(REPORT_FORMATS).map(([value, name]) => <option key={value} value={value}>{name}</option>)}
            </Select>
          </FormField>
          <Button
            data-testid="deep-test-generate-report"
            loading={requesting}
            onClick={() => void handleGenerate()}
            variant="primary"
          >
            {t('reports.generate')}
          </Button>
        </div>
      ) : null}

      {actionError ? <Notice role="alert" tone="danger">{actionError}</Notice> : null}

      <DataTable<DeepTestReport>
        columns={[
          {
            key: 'track',
            header: t('reports.track'),
            width: '10rem',
            render: (report) =>
              report.track ? <TrackPill track={report.track} /> : <span className="text-xs text-[color:var(--tx3)]">—</span>,
          },
          {
            key: 'format',
            header: t('reports.format'),
            width: '6.5rem',
            render: (report) => <span className="font-mono text-xs uppercase text-[color:var(--tx)]">{report.format}</span>,
          },
          {
            key: 'status',
            header: t('reports.status'),
            width: '8.5rem',
            render: (report) => (
              <Pill
                height="control"
                tone={
                  report.status === 'ready'
                    ? 'success'
                    : report.status === 'failed'
                      ? 'danger'
                      : 'info'
                }
                uppercase={false}
              >
                {t(`reports.state.${report.status}`)}
              </Pill>
            ),
          },
          {
            key: 'size',
            header: t('reports.size'),
            width: '6.5rem',
            render: (report) => <span className="tabular-nums text-xs text-[color:var(--tx2)]">{formatBytes(report.sizeBytes)}</span>,
          },
          {
            key: 'created',
            header: t('reports.created'),
            render: (report) => <span className="text-xs text-[color:var(--tx2)]">{words.dateTime(report.createdAt)}</span>,
          },
          {
            key: 'actions',
            header: t('reports.actions'),
            align: 'right',
            width: '12rem',
            render: (report) =>
              report.status === 'ready' && !example ? (
                <div className="flex justify-end gap-2">
                  {onLoadReportContent ? (
                    <Button compact onClick={() => void openPreview(report)}>
                      {t('reports.view')}
                    </Button>
                  ) : null}
                  {onDownloadReport ? (
                    <Button compact onClick={() => void handleDownload(report.id)}>
                      {t('reports.download')}
                    </Button>
                  ) : null}
                </div>
              ) : null,
          },
        ]}
        empty={
          <EmptyState title={t('reports.empty.title')}>
            {t('reports.empty.text')}
          </EmptyState>
        }
        expandable={false}
        label={t('reports.label')}
        layout="fixed"
        rowKey={(report) => report.id}
        rows={[...reports]}
      />

      {preview ? (
        <Dialog onClose={() => setPreview(null)} open size="xl" title={preview.label}>
          <div className="grid gap-3" data-testid="deep-test-report-preview-dialog">
            <div className="flex justify-end gap-2">
              {onDownloadReport ? (
                <Button compact onClick={() => void handleDownload(preview.reportId)}>
                  {t('reports.download')}
                </Button>
              ) : null}
              <Button compact onClick={() => setPreview(null)}>
                {t('reports.close')}
              </Button>
            </div>
            {preview.loading ? (
              <p className="text-sm text-[color:var(--tx2)]">{t('reports.loading')}</p>
            ) : preview.error ? (
              <Notice role="alert" tone="danger">{preview.error}</Notice>
            ) : preview.contentType.includes('application/pdf') ? (
              <p className="text-sm text-[color:var(--tx2)]">{t('reports.pdfInlineNote')}</p>
            ) : preview.contentType.includes('text/html') ? (
              <iframe
                className="h-[65vh] w-full rounded border border-[color:var(--sep)] bg-white"
                sandbox=""
                srcDoc={preview.text}
                title={preview.label}
              />
            ) : (
              <pre className="max-h-[65vh] overflow-auto rounded border border-[color:var(--sep)] bg-[color:var(--bg)] p-3 font-mono text-xs whitespace-pre-wrap">
                {formattedText}
              </pre>
            )}
          </div>
        </Dialog>
      ) : null}
    </div>
  )
}
