import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useParams } from 'react-router-dom'
import { BoardIconField } from '../../components/features/projects/kanban/BoardIconField'
import { projectBoardColumnName, projectBoardName } from '../../facades/boards/board-name-presentation'
import { ProjectPageHeader } from '../../components/features/projects/ProjectPageHeader'
import { TabBar } from '../../components/primitives/TabBar'
import { FormError, FormSuccess } from '../../components/shared/FormActions'
import { FormField } from '../../components/shared/FormField'
import { Input } from '../../components/shared/FormControls'
import { PageBody, Section } from '../../components/shared/PageBody'
import { QueryState } from '../../components/shared/QueryState'
import { useProjectSources } from '../../facades/board-sources/hooks'
import {
  useProjectBoards,
  useUpdateBoard,
  type BoardRecord,
} from '../../facades/boards/hooks'
import { formErrorMessage } from '../../facades/forms/form-errors'
import { useCanModifyProject } from '../../facades/projects/administration'
import { useProjects } from '../../facades/projects/hooks'
import { usePhoneNavigation } from '../../navigation/PhoneNavigationContext'
import { projectSettingsPath } from '../../navigation/project-sections'
import { lazyDoorway } from '../../lib/lazy-doorway'
import { useConsumedIntents } from '../../navigation/intent'
import type { BoardSourceProvider } from '../../facades/board-sources/hooks'
import { useTabParam } from '../../navigation/useTabParam'
import { BoardRemovalSection } from './settings/BoardRemovalSection'
import type { BindableState } from './settings/BoardColumnsEditor'
import { BoardProjectManager } from './settings/BoardProjectManager'

const SourcesSettingsSection = lazyDoorway(
  () => import('./settings/SourcesSettingsSection').then((module) => ({ default: module.SourcesSettingsSection })),
)
const ArchivedBoardSection = lazyDoorway(
  () => import('./settings/ArchivedBoardSection').then((module) => ({ default: module.ArchivedBoardSection })),
)
const BoardColumnsEditor = lazyDoorway(
  () => import('./settings/BoardColumnsEditor').then((module) => ({ default: module.BoardColumnsEditor })),
)
const BoardWatchersEditor = lazyDoorway(
  () => import('./settings/BoardWatchersEditor').then((module) => ({ default: module.BoardWatchersEditor })),
)
const LabelsSettingsSection = lazyDoorway(
  () => import('./settings/LabelsSettingsSection').then((module) => ({ default: module.LabelsSettingsSection })),
)
const TypesSettingsSection = lazyDoorway(
  () => import('./settings/TypesSettingsSection').then((module) => ({ default: module.TypesSettingsSection })),
)
const BoardSharingSection = lazyDoorway(
  () => import('./settings/BoardSharingSection').then((module) => ({ default: module.BoardSharingSection })),
)

// Appended, never reordered: every existing `?tab=` link keeps its meaning.
const TABS = ['general', 'columns', 'watchers', 'labels', 'types', 'sources', 'sharing'] as const
const BOARD_SETTINGS_INTENTS = ['connect'] as const

type SaveState = { message?: string; status: 'error' | 'idle' | 'success' }

const BoardGeneralSettings = ({
  board,
  boards,
  onSaveError,
  onSaved,
  projectId,
}: {
  board: BoardRecord
  boards: BoardRecord[]
  onSaveError: (message: string) => void
  onSaved: () => void
  projectId: string
}) => {
  const { t } = useTranslation('projects')
  const updateBoard = useUpdateBoard(projectId)
  const [name, setName] = useState(board.name)
  const [nameError, setNameError] = useState<string | undefined>()

  useEffect(() => {
    setName(board.name)
    setNameError(undefined)
  }, [board.id, board.name])

  const update = (input: Omit<Parameters<typeof updateBoard.mutate>[0], 'id'>) => {
    updateBoard.mutate(
      { id: board.id, ...input },
      {
        onError: (cause) => onSaveError(formErrorMessage(cause, t('boardSettings.saveError'))),
        onSuccess: onSaved,
      },
    )
  }

  const saveName = () => {
    const trimmed = name.trim()
    if (!trimmed) {
      setName(board.name)
      setNameError(t('boardSettings.nameRequired'))
      return
    }
    setNameError(undefined)
    if (trimmed === board.name) return
    update({ name: trimmed })
  }

  return (
    <>
      <Section description={t('boardSettings.generalDescription')} title={t('boardSettings.general')}>
        <div className="grid gap-4">
          <FormField error={nameError} label={t('boardSettings.boardName')} required>
            <Input
              className="max-w-lg"
              disabled={updateBoard.isPending}
              onBlur={saveName}
              onChange={(event) => setName(event.target.value)}
              value={name}
            />
          </FormField>
          <FormField label={t('boardSettings.icon')}>
            <BoardIconField
              boardName={projectBoardName(board, t)}
              disabled={updateBoard.isPending}
              iconEmoji={board.iconEmoji}
              onChange={(iconEmoji) => update({ iconEmoji })}
            />
          </FormField>
          {board.isDefault ? (
            <p className="text-sm text-[color:var(--tx2)]">{t('boardSettings.isDefault')}</p>
          ) : !board.managedSourceId ? (
            <div>
              <button
                className="admin-button"
                disabled={updateBoard.isPending}
                onClick={() => update({ isDefault: true })}
                type="button"
              >
                {t('boardSettings.makeDefault')}
              </button>
            </div>
          ) : null}
        </div>
      </Section>
      <BoardProjectManager projectId={projectId} boardId={board.id} />
      <BoardRemovalSection board={board} boards={boards} projectId={projectId} />
    </>
  )
}

/** Settings for one board: each concern has one URL-backed tab instead of one long editor. */
export const BoardSettingsPage = () => {
  const { t } = useTranslation('projects')
  const { boardId, projectId } = useParams<{ boardId: string; projectId: string }>()
  const intents = useConsumedIntents(BOARD_SETTINGS_INTENTS)
  const provider = ['github', 'linear', 'jira', 'trello'].includes(intents.values.connect ?? '')
    ? intents.values.connect as BoardSourceProvider : undefined
  const navigation = usePhoneNavigation()
  const { data: projects = [] } = useProjects()
  const boardsQuery = useProjectBoards(projectId)
  const archivedBoardsQuery = useProjectBoards(projectId, true)
  const canAdminister = useCanModifyProject(projectId ?? '')
  const [tab, selectTab] = useTabParam('tab', TABS, 'general', { clears: ['source'] })
  const sourcesQuery = useProjectSources(
    canAdminister && tab === 'columns' ? projectId : undefined,
  )
  const [saveState, setSaveState] = useState<SaveState>({ status: 'idle' })
  const boards = boardsQuery.data ?? []
  const board = boards.find((item) => item.id === boardId)
    ?? archivedBoardsQuery.data?.find((item) => item.id === boardId) ?? null
  const project = projects.find((item) => item.id === projectId)
  const openBoardHref = board && !board.archivedAt && projectId
    ? board.isDefault
      ? `/projects/${projectId}/board`
      : `/projects/${projectId}/board?board=${encodeURIComponent(board.id)}`
    : undefined

  useEffect(() => {
    if (saveState.status !== 'success') return
    const timer = window.setTimeout(() => setSaveState({ status: 'idle' }), 2500)
    return () => window.clearTimeout(timer)
  }, [saveState.status])

  const bindableStates = useMemo<BindableState[]>(
    () => (sourcesQuery.data ?? []).filter((source) => source.boardId === boardId)
      .flatMap((source) => source.stateMapping.flatMap((entry) =>
      entry.category && entry.category !== 'archived'
        ? [{
            category: entry.category,
            externalStateId: entry.externalStateId,
            externalStateName: entry.externalStateName,
            sourceId: source.id,
            sourceName: source.name,
          }]
        : [],
    )),
    [boardId, sourcesQuery.data],
  )
  const hasConnectedSources = (sourcesQuery.data ?? []).some((source) => source.boardId === boardId)

  if (!projectId) return null

  // Reached from Settings › Boards, the board's Configure menu and a new
  // board, so Back is the reader's real predecessor (`parent: 'origin'`): the
  // resolver's label names Settings when that is where it goes, and says only
  // "Back" for anywhere else. A cold link falls back to the board list.
  const routeBack = navigation?.resolveBackAction()
  const backLabel = routeBack?.kind === 'route' ? routeBack.label : t('boardSettings.backToBoards')

  return (
    <section className="flex h-full min-h-0 flex-col">
      <ProjectPageHeader
        actions={openBoardHref ? [{
          href: openBoardHref,
          id: 'open-board',
          kind: 'link',
          label: t('boardSettings.openBoard'),
          primary: true,
          priority: 100,
        }] : []}
        backLabel={backLabel}
        onBack={() => navigation?.back({ fallback: projectSettingsPath(projectId, 'boards') })}
        project={project}
        subtitle={project?.name}
        tabs={board && !board.archivedAt ? (
          <TabBar
            ariaLabel={t('boardSettings.title')}
            idPrefix="board-settings"
            items={[
              { label: t('boardSettings.general'), value: 'general' },
              { label: t('boardSettings.columns'), value: 'columns' },
              { label: t('boardSettings.watchers'), value: 'watchers' },
              { label: t('taskLabels.title'), value: 'labels' },
              { label: t('taskTypes.title'), value: 'types' },
              { label: t('projectSettings.sectionLabels.sources'), value: 'sources' },
              { label: t('boardSharing.title'), value: 'sharing' },
            ]}
            onChange={selectTab}
            role="tablist"
            size="sm"
            touchTarget
            value={tab}
          />
        ) : undefined}
        title={board ? projectBoardName(board, t) : t('boardSettings.title')}
      />
      <PageBody>
        <QueryState loadingVariant="detail"
          errorLabel={t('boardSettings.loadError')}
          loadingLabel={t('boardSettings.loading')}
          query={boardsQuery.data?.some((item) => item.id === boardId) ? boardsQuery : archivedBoardsQuery}
        >
          {() => !board ? (
            <p className="text-sm text-[color:var(--tx3)]">{t('boardSettings.missing')}</p>
          ) : board.archivedAt ? (
            <ArchivedBoardSection board={board} boards={boards} canModify={canAdminister} projectId={projectId} />
          ) : (
          <>
            <FormSuccess>{saveState.status === 'success' ? t('boardSettings.saved') : undefined}</FormSuccess>
            <FormError>{saveState.status === 'error' ? saveState.message : undefined}</FormError>
            {tab === 'sharing' ? <BoardSharingSection projectId={projectId} boardId={board.id} /> : null}
            {!canAdminister && tab !== 'sharing' ? <p className="text-sm text-[color:var(--tx3)]">{t('boardSettings.permission')}</p> : null}
            {canAdminister && tab === 'general' ? (
              <BoardGeneralSettings
                board={board}
                boards={boards}
                onSaveError={(message) => setSaveState({ message, status: 'error' })}
                onSaved={() => setSaveState({ status: 'success' })}
                projectId={projectId}
              />
            ) : null}
            {canAdminister && !board.managedSourceId && tab === 'columns' ? (
              <QueryState
                errorLabel={t('boardSettings.sourcesError')}
                loadingLabel={t('boardSettings.sourcesLoading')}
                query={sourcesQuery}
              >
                {() => (
                  <Section
                    description={t(hasConnectedSources
                      ? 'boardSettings.columnsMappingDescription' : 'boardSettings.columnsDescription')}
                    title={t('boardSettings.columns')}
                  >
                    <BoardColumnsEditor
                      bindableStates={bindableStates}
                      boardId={board.id}
                      columns={board.columns}
                      onSaveError={(message) => setSaveState({ message, status: 'error' })}
                      onSaved={() => setSaveState({ status: 'success' })}
                      projectId={projectId}
                      showMapping={hasConnectedSources}
                    />
                  </Section>
                )}
              </QueryState>
            ) : null}
            {tab === 'sources' ? (
              <SourcesSettingsSection
                key={board.id + ':' + intents.serial}
                boardId={board.id}
                canAdminister={canAdminister}
                onSaveError={(message) => setSaveState({ message, status: 'error' })}
                onSaved={() => setSaveState({ status: 'success' })}
                projectId={projectId}
                provider={provider}
                startWithConnect={canAdminister && Boolean(intents.values.connect)}
              />
            ) : null}
            {canAdminister && tab === 'watchers' ? (
              <BoardWatchersEditor
                boardId={board.id}
                boardName={projectBoardName(board, t)}
                projectId={projectId}
              />
            ) : null}
            {/* Every member reads the board's labels; the section itself
                withholds the controls from somebody who may not change them. */}
            {tab === 'labels' ? (
              <LabelsSettingsSection
                boardId={board.id}
                canAdminister={canAdminister}
                onSaveError={(message) => setSaveState({ message, status: 'error' })}
                onSaved={() => setSaveState({ status: 'success' })}
                projectId={projectId}
              />
            ) : null}
            {/* Every member reads the board's types too; only who may change
                the board changes them. */}
            {tab === 'types' ? (
              <TypesSettingsSection
                boardId={board.id}
                canAdminister={canAdminister}
                onSaveError={(message) => setSaveState({ message, status: 'error' })}
                onSaved={() => setSaveState({ status: 'success' })}
                projectId={projectId}
              />
            ) : null}
            {!canAdminister && tab === 'general' ? (
              <Section
                description={t('boardSettings.readOnlyGeneralDescription')}
                title={t('boardSettings.general')}
              >
                <dl className="grid gap-3 text-sm sm:grid-cols-3">
                  <div>
                    <dt className="text-[color:var(--tx3)]">{t('common.name')}</dt>
                    <dd>{projectBoardName(board, t)}</dd>
                  </div>
                  <div>
                    <dt className="text-[color:var(--tx3)]">{t('boardDirectory.default')}</dt>
                    <dd>{board.isDefault ? t('common.yes') : t('common.no')}</dd>
                  </div>
                </dl>
              </Section>
            ) : null}
            {(!canAdminister || board.managedSourceId) && tab === 'columns' ? (
              <Section description={board.managedSourceId ? t('linearBoards.automaticStates')
                : t('boardSettings.columnsMemberDescription')} title={t('boardSettings.columns')}>
                <ul className="grid gap-1 text-sm text-[color:var(--tx2)]">
                  {[...board.columns]
                    .sort((left, right) => left.position - right.position)
                    .map((column) => <li key={column.id}>{projectBoardColumnName(column, t)}</li>)}
                </ul>
              </Section>
            ) : null}
            {!canAdminister && tab === 'watchers' ? (
              <Section
                description={t('boardSettings.watchersPermission')}
                title={t('boardSettings.watchers')}
              >
                <p className="text-sm text-[color:var(--tx3)]">{t('boardSettings.noWatchers')}</p>
              </Section>
            ) : null}
          </>
          )}
        </QueryState>
      </PageBody>
    </section>
  )
}
