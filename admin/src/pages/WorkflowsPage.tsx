import { useOpenRoute } from '../navigation/useOpenRoute'
import { useTranslation } from 'react-i18next'
import { useCallback, useMemo, type ReactNode } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useWorkflowDesignerAvailable } from '../components/features/workflow-designer/designer-availability'
import type {
  WorkflowInstallationRecord,
  WorkflowRunRecord,
  WorkflowTemplateRecord,
} from '../lib/api-client'
import { QueryState } from '../components/shared/QueryState'
import { useFailedWorkflowRunCount, useInstallWorkflowTemplate, useWorkflowInstallation, useWorkflowTemplate } from '../facades/workflows/hooks'
import { usePagedList } from '../facades/pagination/usePagedList'
import { workflowKeys } from '../facades/workflows/keys'
import { ColumnBrowserColumn } from '../components/shared/column-browser/ColumnBrowserColumn'
import { useIsOrganizationAdmin } from '../facades/auth/hooks'
import { ColumnBrowserViewport } from '../components/shared/column-browser/ColumnBrowserViewport'
import { WorkflowFailedRunsColumn } from '../components/features/workflows/WorkflowFailedRunsColumn'
import { WorkflowsListColumn } from '../components/features/workflows/WorkflowsListColumn'
import { WorkflowInstallationDetail } from '../components/features/workflows/WorkflowInstallationDetail'
import { WorkflowRunDetail } from '../components/features/workflows/WorkflowRunDetail'
import { WorkflowTemplateDetail } from '../components/features/workflows/WorkflowTemplateDetail'
import { PaginationFooter } from '../components/shared/PaginationFooter'
import { ScreenHeader } from '../components/shared/ScreenHeader'
import type { SettingsTabHostProps } from '../components/shared/SettingsPanel'

/**
 * Workflows — the third tab of Automations. One list — the workflow templates
 * — with drill-down: workflow → installation → run. Installations are
 * subordinate to their workflow instead of a parallel top-level list of UUIDs.
 *
 * Selection and search are URL state (`?search=&template=&installation=&run=
 * &failedRuns=1`), not `useState`/`location.state`: the
 * registry declares Automations' filters linkable
 * (`navigation/admin-surfaces.ts`'s `/admin/automations` row), and a selection
 * that only lived in component state could not be bookmarked, shared, or
 * survive a refresh (docs/plans/2026-09-05-admin-architecture-review/audit/05-pages-routing.md F5).
 */

const readParam = (searchParams: URLSearchParams, key: string): string | undefined =>
  searchParams.get(key) ?? undefined

export const WORKFLOW_DESIGNER_PATH = '/admin/automations/workflows/designer'

// The designer's return address: Automations on this tab, with whatever the
// list was showing.
export const workflowsPath = (params: URLSearchParams, templateId?: string): string => {
  const next = new URLSearchParams(params)
  next.set('tab', 'workflows')
  if (templateId) next.set('template', templateId)
  return `/admin/automations?${next.toString()}`
}

export function useWorkflowPage() {
  const { t } = useTranslation('workflows')
  const navigate = useOpenRoute()
  // The server's rule (`isWorkflowAdmin`): organisation owner or admin, read
  // from the session's roles — the same answer the designer and Test run use.
  const isWorkflowAdmin = useIsOrganizationAdmin()

  const designerAvailable = useWorkflowDesignerAvailable()

  const [searchParams, setSearchParams] = useSearchParams()
  const searchQuery = searchParams.get('search') ?? ''
  const selectedTemplateId = readParam(searchParams, 'template')
  const selectedInstallationId = readParam(searchParams, 'installation')
  const selectedRunId = readParam(searchParams, 'run')
  const showFailedRuns = searchParams.get('failedRuns') === '1'

  // One writer for every param this screen owns, so a selection that touches
  // several of them (choosing a template drops its installation and run) is
  // one replace, not a race between three.
  const updateParams = useCallback(
    (patch: Record<string, string | null>) => {
      setSearchParams(
        (current) => {
          const next = new URLSearchParams(current)
          for (const [key, value] of Object.entries(patch)) {
            if (value === null) next.delete(key)
            else next.set(key, value)
          }
          return next
        },
        { replace: true },
      )
    },
    [setSearchParams],
  )
  const setSearchQuery = (value: string) => updateParams({ search: value || null })
  const setSelectedRunId = (id: string | undefined) => updateParams({ run: id ?? null })
  const setShowFailedRuns = (value: boolean) => updateParams({ failedRuns: value ? '1' : null })

  // W19: template authoring stays admin-gated; the member-facing read surface
  // is the installations list (entitlement-scoped server-side) plus the
  // failed-runs triage view.
  const templatesList = usePagedList<WorkflowTemplateRecord>({ preferenceKey: 'workflow-templates',
    enabled: isWorkflowAdmin,
    paramPrefix: 'templates-',
    path: '/api/v1/workflows',
    queryKey: workflowKeys.templates,
  })
  const templates = templatesList.items
  const failureCount = useFailedWorkflowRunCount(!showFailedRuns)
  const failedRunsList = usePagedList<WorkflowRunRecord>({ preferenceKey: 'workflow-failed-runs',
    enabled: showFailedRuns,
    params: { status: 'failed' },
    paramPrefix: 'failed-runs-',
    path: '/api/v1/workflows/workflow-runs',
    queryKey: workflowKeys.failedRuns,
  })
  const failedRuns = failedRunsList.items
  const installWorkflowTemplate = useInstallWorkflowTemplate()

  const sortedTemplates = useMemo(
    () =>
      [...templates].sort((left, right) => left.name.localeCompare(right.name)),
    [templates],
  )

  const filteredTemplates = useMemo(() => {
    const query = searchQuery.trim().toLowerCase()
    if (!query) return sortedTemplates
    return sortedTemplates.filter(
      (template) =>
        template.name.toLowerCase().includes(query) ||
        (template.description ?? '').toLowerCase().includes(query),
    )
  }, [searchQuery, sortedTemplates])

  const listedTemplate = isWorkflowAdmin && !templatesList.query.isError
    ? sortedTemplates.find((row) => row.id === selectedTemplateId) : undefined
  const exactTemplate = useWorkflowTemplate(selectedTemplateId, isWorkflowAdmin && !listedTemplate)
  const fetchedTemplate = isWorkflowAdmin && !exactTemplate.isError && exactTemplate.data?.id === selectedTemplateId
    ? exactTemplate.data : undefined
  const selectedTemplate = selectedTemplateId
    ? listedTemplate ?? fetchedTemplate
    : selectedInstallationId || selectedRunId ? undefined : filteredTemplates[0]

  // Installations are read for the selected template only, through the
  // endpoint's `workflowTemplateId` filter. The page used to fetch the
  // organisation's whole installation set and group it in the browser to
  // serve both this pane and the per-row counts; the counts now come from the
  // template record's server-side aggregate, so nothing needs the cross-
  // template set and this asks a question the size of the answer.
  const installationsList = usePagedList<WorkflowInstallationRecord>({ preferenceKey: 'workflow-installations',
    enabled: Boolean(selectedTemplate),
    params: { workflowTemplateId: selectedTemplate?.id },
    paramPrefix: 'installations-',
    path: '/api/v1/workflows/workflow-installations',
    queryKey: workflowKeys.installations,
  })
  const installations = installationsList.items

  // Newest first, as the detail pane renders them. No grouping by template
  // any more — the query is already scoped to one.
  const selectedTemplateInstallations = useMemo(
    () =>
      [...installations].sort(
        (left, right) =>
          new Date(right.updatedAt).getTime() - new Date(left.updatedAt).getTime(),
      ),
    [installations],
  )

  const installationRuns = usePagedList<WorkflowRunRecord>({ preferenceKey: 'workflow-runs',
    enabled: Boolean(selectedInstallationId),
    path: `/api/v1/workflows/workflow-installations/${selectedInstallationId ?? ''}/runs`,
    paramPrefix: 'runs-',
    queryKey: workflowKeys.installationRuns(selectedInstallationId ?? ''),
  })
  const listedInstallation = selectedTemplate && !installationsList.query.isError
    ? installations.find((row) => row.id === selectedInstallationId) : undefined
  const exactInstallation = useWorkflowInstallation(selectedInstallationId, !listedInstallation)
  const installation = listedInstallation ?? (exactInstallation.isError ? undefined : exactInstallation.data)
  const selectedInstallation = !selectedTemplateId || installation?.workflowTemplateId === selectedTemplateId
    ? installation : undefined

  const selectTemplate = (template: WorkflowTemplateRecord) => {
    updateParams({ installation: null, run: null, template: template.id })
  }

  // The designer's own return address: a plain path this page can restore
  // from on the way back, since the selection lives in the URL rather than
  // `location.state` a round trip through the designer would otherwise have
  // to carry.
  const workflowsReturnPath = workflowsPath(searchParams)
  const openNewWorkflow = () =>
    void navigate(WORKFLOW_DESIGNER_PATH, {
      state: { returnTo: workflowsReturnPath },
    })

  return { t, navigate, isWorkflowAdmin, designerAvailable, searchParams, searchQuery, selectedTemplateId,
    selectedInstallationId, selectedRunId, showFailedRuns, updateParams, setSearchQuery, setSelectedRunId,
    setShowFailedRuns, templatesList, failureCount, failedRunsList, failedRuns, installWorkflowTemplate,
    sortedTemplates, filteredTemplates, exactTemplate, selectedTemplate, selectedTemplateInstallations,
    installationRuns, exactInstallation, selectedInstallation, selectTemplate, openNewWorkflow, installationsList }
}

export const WorkflowsPage = ({ host }: { host?: SettingsTabHostProps }) => {
  const { t, navigate, isWorkflowAdmin, designerAvailable, searchParams, searchQuery, selectedTemplateId,
    selectedInstallationId, selectedRunId, showFailedRuns, updateParams, setSearchQuery, setSelectedRunId,
    setShowFailedRuns, templatesList, failureCount, failedRunsList, failedRuns, installWorkflowTemplate,
    sortedTemplates, filteredTemplates, exactTemplate, selectedTemplate, selectedTemplateInstallations,
    installationRuns, exactInstallation, selectedInstallation, selectTemplate, openNewWorkflow } = useWorkflowPage()
  const columns: ReactNode[] = []
  const columnIndexes = new Map<string, number>()
  const addColumn = (name: string, column: ReactNode) => {
    columnIndexes.set(name, columns.length)
    columns.push(column)
  }

  if (showFailedRuns) {
    addColumn(
      'failed-runs',
      <WorkflowFailedRunsColumn
        failedRuns={failedRuns}
        failedRunsList={failedRunsList}
        key="failed-runs"
        onBack={() => updateParams({ failedRuns: null, run: null })}
        onSelectRun={(run) =>
          updateParams({ failedRuns: '1', installation: null, run: run.id })
        }
      />,
    )
  }

  addColumn(
    'workflows',
    <WorkflowsListColumn
      canAuthor={isWorkflowAdmin}
      designerAvailable={designerAvailable}
      failedRunsCount={(showFailedRuns ? failedRunsList.total : undefined) ?? failureCount.data ?? failedRuns.length}
      filteredTemplates={filteredTemplates}
      key="workflows"
      onNewWorkflow={openNewWorkflow}
      onImported={(template) =>
        updateParams({ installation: null, run: null, template: template.id })
      }
      onSelectTemplate={selectTemplate}
      onShowFailedRuns={() => setShowFailedRuns(true)}
      searchQuery={searchQuery}
      selectedTemplateId={selectedTemplate?.id}
      setSearchQuery={setSearchQuery}
      sortedTemplatesCount={sortedTemplates.length}
      templatesList={templatesList}
    />,
  )

  if (selectedTemplate) {
    addColumn(
      'template',
      <ColumnBrowserColumn
        key={`template-${selectedTemplate.id}`}
        onBack={() => updateParams({ template: null })}
        showBack
        title={selectedTemplate.name}
      >
        <WorkflowTemplateDetail
          installations={selectedTemplateInstallations}
          isInstalling={installWorkflowTemplate.isPending}
          onDeleted={() =>
            updateParams({ installation: null, run: null, template: null })
          }
          onInstall={() =>
            installWorkflowTemplate.mutate(
              { workflowTemplateId: selectedTemplate.id },
              {
                onSuccess: (installation) => {
                  updateParams({ installation: installation.id, run: null })
                },
              },
            )
          }
          canEdit={designerAvailable}
          onEdit={() =>
            void navigate(`${WORKFLOW_DESIGNER_PATH}/${selectedTemplate.id}`, {
              state: {
                returnTo: workflowsPath(searchParams, selectedTemplate.id),
              },
            })
          }
          onSelectInstallation={(installationId) =>
            updateParams({
              installation: installationId === selectedInstallationId ? null : installationId,
              run: null,
            })
          }
          selectedInstallationId={selectedInstallation?.id}
          template={selectedTemplate}
        />
      </ColumnBrowserColumn>,
    )
  }

  if (selectedInstallation) {
    addColumn(
      'installation',
      <ColumnBrowserColumn
        key={`installation-${selectedInstallation.id}`}
        footer={<PaginationFooter canNext={installationRuns.canNext} canPrevious={installationRuns.canPrevious}
          label={installationRuns.label} onPageChange={installationRuns.onPageChange}
          onPageSizeChange={installationRuns.onPageSizeChange} page={installationRuns.page}
          pageCount={installationRuns.pageCount} pageSize={installationRuns.pageSize} />}
        onBack={() => updateParams({ installation: null, run: null })}
        showBack
        title={t('installationTitle', { id: selectedInstallation.id.slice(0, 8) })}
      >
        <WorkflowInstallationDetail
          canManageTriggers={isWorkflowAdmin}
          runsList={installationRuns}
          installation={selectedInstallation}
          onSelectRun={setSelectedRunId}
          selectedRunId={selectedRunId}
          template={selectedTemplate ?? sortedTemplates.find(
            (template) => template.id === selectedInstallation.workflowTemplateId,
          )}
          templates={sortedTemplates}
        />
      </ColumnBrowserColumn>,
    )
  }

  if (selectedRunId) {
    addColumn(
      'run',
      <ColumnBrowserColumn
        key={`run-${selectedRunId}`}
        onBack={() => setSelectedRunId(undefined)}
        showBack
        title={t('runTitle', { id: selectedRunId.slice(0, 8) })}
      >
        <WorkflowRunDetail
          isWorkflowAdmin={isWorkflowAdmin}
          workflowRunId={selectedRunId}
        />
      </ColumnBrowserColumn>,
    )
  }
  const installationMissing = Boolean(selectedInstallationId && !selectedInstallation)
  const templateMissing = Boolean(isWorkflowAdmin && selectedTemplateId && !selectedTemplate)
  if (installationMissing || templateMissing) {
    const lookup = installationMissing ? exactInstallation : exactTemplate
    addColumn(installationMissing ? 'installation' : 'template',
      <ColumnBrowserColumn key="selection" showBack title={t('workflows')}
        onBack={() => updateParams(installationMissing ? { installation: null, run: null } : { template: null })}>
        <QueryState errorLabel={t('loadWorkflowsError')} loadingLabel={t('loadingWorkflow')}
          emptyLabel={t('loadWorkflowsError')} isEmpty query={lookup}>{() => null}</QueryState>
      </ColumnBrowserColumn>)
  }

  // Optional lanes prepend columns and an eligible template is selected for
  // reading even without a `?template=` selection. Resolve the visible stage
  // from the panes that were actually composed so a cold failed-run doorway
  // always lands on its run instead of an auto-selected template beside it.
  const activeColumn =
    (selectedRunId
      ? columnIndexes.get('run')
      : undefined)
    ?? (selectedInstallationId ? columnIndexes.get('installation') : undefined)
    ?? (selectedTemplateId ? columnIndexes.get('template') : undefined)
    ?? columnIndexes.get('failed-runs')
    ?? columnIndexes.get('workflows')
    ?? 0

  // The screen's one header is Automations': the column browser beneath it
  // is this tab's body, its first column the templates list.
  return (
    <section className="flex h-full w-full min-h-0 flex-col">
      <ScreenHeader
        actions={isWorkflowAdmin && designerAvailable ? [{
          icon: 'plus',
          id: 'new-workflow',
          label: t('newWorkflow'),
          onSelect: openNewWorkflow,
          primary: true,
          priority: 100,
        }] : undefined}
        eyebrow={host?.eyebrow}
        tabs={host?.tabs}
        title={host?.title ?? t('workflows')}
      />
      <div className="min-h-0 w-full flex-1">
        <ColumnBrowserViewport activeColumn={activeColumn} columns={columns} />
      </div>
    </section>
  )
}
