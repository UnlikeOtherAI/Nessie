import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { PageBody } from '../../components/shared/PageBody'
import { QueryState } from '../../components/shared/QueryState'
import { ScreenHeader } from '../../components/shared/ScreenHeader'
import {
  useCreateSavedReply, useSavedReplies, useTeamReplySpaces,
} from '../../facades/comms-saved-replies/hooks'
import { importSavedReplies, parseSavedReplyExport } from '../../facades/comms-saved-replies/import'
import { savedReplyKeys } from '../../facades/comms-saved-replies/keys'
import { useCreateKnowledgeSpace } from '../../facades/knowledge/hooks'
import { knowledgeKeys } from '../../facades/knowledge/keys'
import { useTeams } from '../../facades/projects/hooks'
import { useApiClient } from '../../providers/ApiClientProvider'

export const CommsSavedRepliesPage = () => {
  const { t } = useTranslation('commsSavedReplies')
  const api = useApiClient()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const teams = useTeams()
  const [teamId, setTeamId] = useState('')
  const selectedTeam = teams.isSuccess
    ? teams.data.find((team) => team.id === teamId) ?? teams.data[0] : undefined
  const spaces = useTeamReplySpaces(selectedTeam?.id ?? '')
  const [spaceId, setSpaceId] = useState('')
  const teamSpaces = spaces.isSuccess ? spaces.data : []
  const selectedSpace = teamSpaces.find((space) => space.id === spaceId) ?? teamSpaces[0]
  const [query, setQuery] = useState('')
  const replies = useSavedReplies(selectedSpace?.id ?? '', query)
  const createSpace = useCreateKnowledgeSpace()
  const createReply = useCreateSavedReply()
  const [newSpaceName, setNewSpaceName] = useState('')
  const [newReplyTitle, setNewReplyTitle] = useState('')
  const [notice, setNotice] = useState('')
  const [importing, setImporting] = useState(false)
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
      setNotice(t('spaceCreated'))
    } catch { setNotice(t('spaceCreateFailed')) }
  }

  const importFile = async (file: File) => {
    if (!selectedSpace?.canWrite) return
    setNotice('')
    setImporting(true)
    try {
      if (file.size > 2_000_000) throw new Error('Export exceeds size limit')
      const rows = parseSavedReplyExport(await file.text())
      const result = await importSavedReplies(api, selectedSpace.id, rows)
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: savedReplyKeys.all }),
        queryClient.invalidateQueries({ queryKey: knowledgeKeys.pages(selectedSpace.id) }),
      ])
      setNotice(t('importDone', result))
    } catch { setNotice(t('importFailed')) }
    finally { setImporting(false) }
  }

  const addReply = async () => {
    if (!selectedSpace?.canWrite || !newReplyTitle.trim()) return
    try {
      const page = await createReply.mutateAsync({
        space: selectedSpace, page: { title: newReplyTitle.trim() },
      })
      setNewReplyTitle('')
      void navigate(`/knowledge-base/spaces/${encodeURIComponent(page.spaceId)}?pageId=${encodeURIComponent(page.id)}`)
    } catch { setNotice(t('replyCreateFailed')) }
  }

  return <div className="flex h-full min-h-0 flex-col">
    <ScreenHeader title={t('title')} />
    <PageBody>
      <div className="grid w-full max-w-3xl gap-5">
        <p className="text-sm text-[var(--tx2)]">{t('intro')}</p>
        <QueryState query={teams} loadingLabel={t('loading')} errorLabel={t('loadFailed')}>
          {() => selectedTeam ? <label className="grid gap-1 text-sm">
            <span>{t('team')}</span>
            <select className="admin-input" onChange={(event) => {
              setTeamId(event.target.value)
              setSpaceId('')
            }} value={selectedTeam.id}>
              {teams.data?.map((team) => <option key={team.id} value={team.id}>{team.name}</option>)}
            </select>
          </label> : <p className="text-sm text-[var(--tx2)]">{t('noTeams')}</p>}
        </QueryState>
        {selectedTeam ? <QueryState query={spaces} loadingLabel={t('loading')} errorLabel={t('loadFailed')}>
          {() => <>
            <section className="grid gap-3 rounded-lg border border-[var(--line)] p-4">
              <h2 className="font-semibold">{t('spacesTitle')}</h2>
              <p className="text-sm text-[var(--tx2)]">{t('spacesHelp')}</p>
              {teamSpaces.length ? <label className="grid gap-1 text-sm">
                <span>{t('space')}</span>
                <select className="admin-input" onChange={(event) => setSpaceId(event.target.value)}
                  value={selectedSpace?.id ?? ''}>
                  {teamSpaces.map((space) => <option key={space.id} value={space.id}>{space.name}</option>)}
                </select>
              </label> : <p className="text-sm text-[var(--tx2)]">{t('noSpaces')}</p>}
              {selectedSpace ? <Link to={`/knowledge-base/spaces/${encodeURIComponent(selectedSpace.id)}`}>
                {t('openKnowledge')}
              </Link> : null}
              {selectedSpace?.canWrite ? <div className="grid gap-2">
                <label className="grid gap-1 text-sm">
                  <span>{t('newReply')}</span>
                  <input className="admin-input" maxLength={240}
                    onChange={(event) => setNewReplyTitle(event.target.value)} value={newReplyTitle} />
                </label>
                <button className="admin-button admin-button-secondary justify-self-start"
                  disabled={!newReplyTitle.trim() || createReply.isPending} onClick={() => void addReply()} type="button">
                  {t('createReply')}
                </button>
              </div> : null}
              {selectedSpace?.canWrite ? <label className="grid gap-2 text-sm">
                <span>{t('importTitle')}</span>
                <span className="text-[var(--tx2)]">{t('importHelp')}</span>
                <input accept="application/json,.json" disabled={importing} type="file"
                  onChange={(event) => {
                    const file = event.target.files?.[0]
                    if (file) void importFile(file)
                    event.target.value = ''
                  }} />
              </label> : null}
              <div className="grid gap-2">
                <label className="grid gap-1 text-sm">
                  <span>{t('newSpace')}</span>
                  <input className="admin-input" maxLength={200}
                    onChange={(event) => setNewSpaceName(event.target.value)} value={newSpaceName} />
                </label>
                <button className="admin-button admin-button-secondary justify-self-start"
                  disabled={!newSpaceName.trim() || createSpace.isPending} onClick={() => void addSpace()} type="button">
                  {t('createSpace')}
                </button>
              </div>
            </section>
            {selectedSpace ? <section className="grid gap-3">
              <label className="grid gap-1 text-sm">
                <span>{t('search')}</span>
                <input className="admin-input" onChange={(event) => setQuery(event.target.value)} value={query} />
              </label>
              <QueryState query={replies} loadingLabel={t('loading')} errorLabel={t('loadFailed')}>
                {() => <div className="grid gap-2">
                  {hits.length ? hits.map(({ page }) => <div className="rounded-lg border border-[var(--line)] p-3"
                    key={page.id}>
                    <Link className="font-medium" to={`/knowledge-base/spaces/${encodeURIComponent(page.spaceId)}?pageId=${encodeURIComponent(page.id)}`}>
                      {page.title}
                    </Link>
                    <p className="text-sm text-[var(--tx2)]">{page.status === 'published'
                      ? t('published') : t('draft')}</p>
                    {page.summary ? <p className="text-sm text-[var(--tx2)]">{page.summary}</p> : null}
                  </div>) : <p className="text-sm text-[var(--tx2)]">{t('empty')}</p>}
                  {replies.hasNextPage ? <button className="admin-button admin-button-secondary justify-self-start"
                    disabled={replies.isFetchingNextPage} onClick={() => void replies.fetchNextPage()} type="button">
                    {t('more')}
                  </button> : null}
                </div>}
              </QueryState>
            </section> : null}
          </>}
        </QueryState> : null}
        {notice ? <p role="status" className="text-sm text-[var(--tx2)]">{notice}</p> : null}
      </div>
    </PageBody>
  </div>
}

export default CommsSavedRepliesPage
