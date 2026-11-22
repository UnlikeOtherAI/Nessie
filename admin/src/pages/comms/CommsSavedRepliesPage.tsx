import { useOpenRoute } from '../../navigation/useOpenRoute'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { SettingsPanel } from '../../components/shared/SettingsPanel'
import { DataTable } from '../../components/shared/DataTable'
import { EmptyState } from '../../components/shared/EmptyState'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { Dialog } from '../../components/shared/Dialog'
import { FormActions } from '../../components/shared/FormActions'
import { FormField } from '../../components/shared/FormField'
import { Input, Textarea } from '../../components/shared/FormControls'
import { QueryState } from '../../components/shared/QueryState'
import {
  useCreateSavedReply, useSavedReplies, useTeamReplySpaces,
} from '../../facades/comms-saved-replies/hooks'
import { importSavedReplies } from '../../facades/comms-saved-replies/import'
import { SAVED_REPLY_EXPORT_MAX_BYTES } from '@nessie/schemas'
import { savedReplyKeys } from '../../facades/comms-saved-replies/keys'
import { useCreateKnowledgeSpace, usePublishKnowledgePage } from '../../facades/knowledge/hooks'
import { knowledgeKeys } from '../../facades/knowledge/keys'
import { useTeams } from '../../facades/projects/hooks'
import { useApiClient } from '../../providers/ApiClientProvider'

export const CommsSavedRepliesPage = () => {
  const { me } = useAuthSession()
  return <TeamSavedReplies key={`${me?.user.id}:${me?.context.organizationId}:${me?.context.teamId}`}
    teamId={me?.context.teamId ?? ''} />
}

const TeamSavedReplies = ({ teamId }: { teamId: string }) => {
  const { t } = useTranslation('commsSavedReplies')
  const api = useApiClient()
  const navigate = useOpenRoute()
  const queryClient = useQueryClient()
  const teams = useTeams()
  const selectedTeam = teams.isSuccess
    ? teams.data.find((team) => team.id === teamId) : undefined
  const spaces = useTeamReplySpaces(selectedTeam?.id ?? '')
  const [spaceId, setSpaceId] = useState('')
  const teamSpaces = spaces.isSuccess ? spaces.data : []
  const selectedSpace = teamSpaces.find((space) => space.id === spaceId) ?? teamSpaces[0]
  const [query, setQuery] = useState('')
  const replies = useSavedReplies(selectedSpace?.id ?? '', query)
  const createSpace = useCreateKnowledgeSpace()
  const createReply = useCreateSavedReply()
  const publishReply = usePublishKnowledgePage()
  const [newSpaceName, setNewSpaceName] = useState('')
  const [newReplyTitle, setNewReplyTitle] = useState('')
  const [newReplyBody, setNewReplyBody] = useState('')
  const [notice, setNotice] = useState('')
  const [importing, setImporting] = useState(false)
  const [dialog, setDialog] = useState<'reply' | 'import' | 'space' | null>(null)
  const hits = replies.data?.pages.flatMap((page) => page.hits) ?? []

  const addSpace = async () => {
    if (!selectedTeam || !newSpaceName.trim()) return
    try {
      const space = await createSpace.mutateAsync({
        name: newSpaceName.trim(), projectId: selectedTeam.projectId,
        teamId: selectedTeam.id, visibility: 'team',
      })
      setSpaceId(space.id)
      await queryClient.invalidateQueries({ queryKey: savedReplyKeys.spaces(selectedTeam.id) })
      setNewSpaceName('')
      setDialog(null)
      setNotice(t('spaceCreated'))
    } catch { setNotice(t('spaceCreateFailed')) }
  }

  const importFile = async (file: File) => {
    if (!selectedSpace?.canWrite) return
    setNotice('')
    setImporting(true)
    try {
      if (file.size > SAVED_REPLY_EXPORT_MAX_BYTES) throw new Error('Export exceeds size limit')
      const result = await importSavedReplies(api, selectedSpace.id, await file.text())
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: savedReplyKeys.all }),
        queryClient.invalidateQueries({ queryKey: knowledgeKeys.pages(selectedSpace.id) }),
      ])
      setNotice(t('importDone', result))
      setDialog(null)
    } catch { setNotice(t('importFailed')) }
    finally { setImporting(false) }
  }

  // A reply written here is ready to use: it is published as it is saved,
  // since only published replies reach the composer. Docs keeps the editing.
  const addReply = async () => {
    if (!selectedSpace?.canWrite || !newReplyTitle.trim() || !newReplyBody.trim()) return
    try {
      const page = await createReply.mutateAsync({
        space: selectedSpace, page: { body: newReplyBody.trim(), title: newReplyTitle.trim() },
      })
      if (!page.latestVersion) throw new Error('Created reply has no reviewable version')
      await publishReply.mutateAsync({ pageId: page.id, expectedVersionId: page.latestVersion.id })
      await queryClient.invalidateQueries({ queryKey: savedReplyKeys.all })
      setNewReplyTitle('')
      setNewReplyBody('')
      setDialog(null)
      setNotice(t('replyCreated', { title: page.title }))
    } catch { setNotice(t('replyCreateFailed')) }
  }

  return <SettingsPanel title={t('title')} footer={replies.hasNextPage ? (
    <button className="admin-button admin-button-secondary"
      disabled={replies.isFetchingNextPage} onClick={() => void replies.fetchNextPage()} type="button">
      {t('more')}
    </button>
  ) : undefined}>
      <div className="grid w-full gap-4">
        <p className="text-sm text-[var(--tx2)]">{t('intro')}</p>
        <QueryState query={teams} loadingLabel={t('loading')} errorLabel={t('loadFailed')}>
          {() => selectedTeam ? null : <p className="text-sm text-[var(--tx2)]">{t('noTeams')}</p>}
        </QueryState>
        {selectedTeam ? <QueryState query={spaces} loadingLabel={t('loading')} errorLabel={t('loadFailed')}>
          {() => <>
            {teamSpaces.length ? <>
              {/* One space is where every reply lives: a select of one chooses nothing. */}
              {teamSpaces.length > 1 ? (
                <label className="grid gap-1 text-sm">
                  <span>{t('space')}</span>
                  <select className="admin-input" onChange={(event) => setSpaceId(event.target.value)}
                    value={selectedSpace?.id ?? ''}>
                    {teamSpaces.map((space) => <option key={space.id} value={space.id}>{space.name}</option>)}
                  </select>
                </label>
              ) : null}
              <div className="flex flex-wrap items-center gap-2">
                {selectedSpace?.canWrite ? <button className="admin-button admin-button-primary"
                  onClick={() => { setNotice(''); setDialog('reply') }} type="button">{t('newReplyAction')}</button> : null}
                {selectedSpace?.canWrite ? <button className="admin-button admin-button-secondary"
                  onClick={() => { setNotice(''); setDialog('import') }} type="button">{t('importAction')}</button> : null}
                {selectedSpace ? <Link className="admin-button admin-button-secondary"
                  to={`/knowledge-base/spaces/${encodeURIComponent(selectedSpace.id)}`}>
                  {t('openKnowledge')}
                </Link> : null}
              </div>
            </> : (
              <EmptyState
                action={(
                  <button className="admin-button admin-button-primary admin-button-compact"
                    onClick={() => { setNotice(''); setDialog('space') }} type="button">
                    {t('createSpace')}
                  </button>
                )}
              >
                {t('noSpaces')}
              </EmptyState>
            )}
            {selectedSpace ? <section className="grid gap-3">
              <label className="grid gap-1 text-sm">
                <span>{t('search')}</span>
                <input className="admin-input" onChange={(event) => setQuery(event.target.value)} value={query} />
              </label>
              <QueryState query={replies} loadingLabel={t('loading')} errorLabel={t('loadFailed')}>
                {() => <DataTable columns={[
                  { key: 'title', header: t('newReply'), render: ({ page }) => <>
                    <span className="font-medium">{page.title}</span>
                    {page.summary ? <p className="text-sm text-[var(--tx2)]">{page.summary}</p> : null}
                  </> },
                  { key: 'status', header: t('published'), render: ({ page }) => page.status === 'published' ? t('published') : t('draft') },
                ]} empty={t('empty')} expandable={false} label={t('title')}
                  onRowClick={({ page }) => void navigate(`/knowledge-base/spaces/${encodeURIComponent(page.spaceId)}?pageId=${encodeURIComponent(page.id)}`)}
                  rowKey={({ page }) => page.id} rows={hits} /> }
              </QueryState>
            </section> : null}
          </>}
        </QueryState> : null}
        {notice ? <p role="status" className="text-sm text-[var(--tx2)]">{notice}</p> : null}
      </div>

    <Dialog description={t('createReplyLead')} dismissDisabled={createReply.isPending || publishReply.isPending}
      onClose={() => setDialog(null)} open={dialog === 'reply'} size="lg" title={t('createReply')}>
      <div className="grid gap-4 pt-3">
        {notice ? <p role="status" className="text-sm text-[var(--tx2)]">{notice}</p> : null}
        <FormField help={t('newReplyHelp')} label={t('newReply')} required>
          <Input maxLength={240} onChange={(event) => setNewReplyTitle(event.target.value)} value={newReplyTitle} />
        </FormField>
        <FormField label={t('save.body')} required>
          <Textarea onChange={(event) => setNewReplyBody(event.target.value)} rows={6} value={newReplyBody} />
        </FormField>
        <FormActions>
          <button className="admin-button admin-button-secondary" onClick={() => setDialog(null)}
            type="button">{t('cancel')}</button>
          <button className="admin-button admin-button-primary"
            disabled={!newReplyTitle.trim() || !newReplyBody.trim() || createReply.isPending || publishReply.isPending}
            onClick={() => void addReply()} type="button">{t('createReply')}</button>
        </FormActions>
      </div>
    </Dialog>
    <Dialog dismissDisabled={importing} onClose={() => setDialog(null)} open={dialog === 'import'} title={t('importTitle')}>
      <div className="grid gap-4 text-sm">
        {notice ? <p role="status" className="text-sm text-[var(--tx2)]">{notice}</p> : null}
        <p>{t('importSummary')}</p>
        <details><summary className="cursor-pointer">{t('importFormat')}</summary>
          <p className="mt-2 text-[var(--tx2)]">{t('importHelp')}</p>
        </details>
        <label className="grid gap-2">
          <span>{t('importAction')}</span>
          <input accept="application/json,.json" disabled={importing} type="file"
            onChange={(event) => {
              const file = event.target.files?.[0]
              if (file) void importFile(file)
              event.target.value = ''
            }} />
        </label>
      </div>
    </Dialog>
    <Dialog dismissDisabled={createSpace.isPending} onClose={() => setDialog(null)} open={dialog === 'space'} title={t('createSpace')}>
      <div className="grid gap-4">
        {notice ? <p role="status" className="text-sm text-[var(--tx2)]">{notice}</p> : null}
        <FormField label={t('newSpace')} required>
          <Input maxLength={200} onChange={(event) => setNewSpaceName(event.target.value)} value={newSpaceName} />
        </FormField>
        <FormActions>
          <button className="admin-button admin-button-secondary" onClick={() => setDialog(null)}
            type="button">{t('cancel')}</button>
          <button className="admin-button admin-button-primary" disabled={!newSpaceName.trim() || createSpace.isPending}
            onClick={() => void addSpace()} type="button">{t('createSpace')}</button>
        </FormActions>
      </div>
    </Dialog>
  </SettingsPanel>
}

export default CommsSavedRepliesPage
