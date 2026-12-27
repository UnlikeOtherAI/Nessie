import { useRef, useState } from 'react'
import { ApiClientError } from '@nessie/client-core'
import { useTranslation } from 'react-i18next'
import { useLocation, useSearchParams } from 'react-router-dom'
import {
  PlatformSkillIdParamsSchema, PlatformSkillPageParamsSchema, type PlatformSkill, type PlatformSkillPage,
} from '@nessie/schemas'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { useLocalBack } from '../../../navigation/LocalBackContext'
import { createRecoverablePageSave } from '../knowledge/recoverable-page-save'
import type { PageSaveAttempt } from '../knowledge/page-save-attempt'
import type { SkillDetailsInput } from './SkillDetailsDialog'
import {
  skillPath, usePlatformSkills, usePlatformSkill, usePlatformSkillPages,
  usePlatformSkillPage, usePlatformSkillMutation, usePlatformSkillCategories,
  usePlatformSkillAccess, usePlatformSkillDenial, usePlatformSkillReview,
} from '../../../facades/platform-skills/hooks'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import type { SavePageInput } from '../../../facades/knowledge/hooks'

export const PLATFORM_SKILLS_HOME = '/admin/advanced/skills'
const deniedError = (error: unknown) => error instanceof ApiClientError && error.status === 403

export function useSkillWorkspace(route: { skillId?: string; pageId?: string }) {
  const { t } = useTranslation('platformSkills')
  const navigate = useOpenRoute()
  const location = useLocation()
  const locationRef = useRef(location)
  locationRef.current = location
  const creationOwners = useRef(new Map<string, object>())
  const saveCreation = useRef(createRecoverablePageSave<PlatformSkillPage>())
  const parsed = route.pageId ? PlatformSkillPageParamsSchema.safeParse(route)
    : PlatformSkillIdParamsSchema.safeParse(route)
  const skillId = parsed.success ? parsed.data.skillId : undefined
  const pageId = route.pageId && parsed.success ? route.pageId : undefined
  const [params, setParams] = useSearchParams()
  const category = params.get('category')
  const categoryId = params.get('categoryId')
  const search = params.get('query') ?? '', status = params.get('status') ?? ''
  const [categoriesOpen, setCategoriesOpen] = useState(false)
  const [importOpen, setImportOpen] = useState(false)
  const [detailsOpen, setDetailsOpen] = useState(false)
  const [creatingFolder, setCreatingFolder] = useState(false)
  const [withdrawOpen, setWithdrawOpen] = useState(false)
  const [archiveOpen, setArchiveOpen] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const access = usePlatformSkillAccess()
  const enabled = access
  const library = usePlatformSkills(!skillId && enabled, category ?? undefined, search || undefined, status
    || undefined, categoryId ?? undefined)
  const categoriesQuery = usePlatformSkillCategories(enabled)
  const skillQuery = usePlatformSkill(skillId, enabled)
  const pagesQuery = usePlatformSkillPages(skillId, enabled)
  const pageQuery = usePlatformSkillPage(skillId, pageId, enabled)
  const reviewQuery = usePlatformSkillReview(skillId, enabled)
  const readErrors = [library.query.error, categoriesQuery.query.error,
    skillQuery.error, pagesQuery.error, pageQuery.error, reviewQuery.error]
  usePlatformSkillDenial(readErrors.find(deniedError))
  const mutation = usePlatformSkillMutation()
  const skill = skillQuery.data
  const pages = (pagesQuery.data ?? []).filter((page) => page.status !== 'archived')
  const folder = pages.find((page) => page.id === params.get('folder') && page.kind === 'folder')
  const page = pageQuery.data
  const editing = Boolean(skillId && params.get('edit'))
  const history = params.get('history') === '1'
  const skillHome = `${PLATFORM_SKILLS_HOME}/${skillId}`
  const closeEditor = () => go({ edit: null, title: null })
  const go = (patch: Record<string, string | null>) => setParams((current) => {
    const next = new URLSearchParams(current)
    for (const [key, value] of Object.entries(patch)) {
      if (value === null) next.delete(key)
      else next.set(key, value)
    }
    return next
  }, { replace: true, state: location.state })
  const message = (failure: unknown) => failure instanceof ApiClientError && failure.status === 409
    ? t('conflict') : formErrorMessage(failure, t('saveError'))
  const run: typeof mutation.mutateAsync = async (input) => {
    setError('')
    setNotice('')
    try { return await mutation.mutateAsync(input) } catch (failure) {
      setError(message(failure))
      if (pageId && failure instanceof ApiClientError && failure.status === 409) void pageQuery.refetch()
      throw failure
    }
  }
  const operate = (input: Parameters<typeof run>[0], success?: () => void) => {
    void run(input).then(success).catch(() => undefined)
  }
  // A skill's details save as they change, in their dialog, over the revision it last read; a new
  // skill is made once and opens on its instructions. The dialog says how each write went.
  const saveDetails = async (input: SkillDetailsInput, revision?: number) => {
    const result = await mutation.mutateAsync({ method: skill ? 'patch' : 'post', result: 'skill',
      path: skill ? skillPath(skill.id) : '/api/v1/agents/platform-skills',
      body: skill ? { ...input, revision: revision ?? skill.revision }
        : { ...input, slug: `skill-${crypto.randomUUID()}` },
    }) as PlatformSkill
    if (!skill) {
      setDetailsOpen(false)
      navigate(`${PLATFORM_SKILLS_HOME}/${result.id}?edit=new&title=SKILL.md`)
    }
    return result
  }
  const editorDraftIdentity = `platform-skill:${skillId}:${pageId ?? folder?.id ?? 'new'}`
  const saveDocument = async (input: SavePageInput, _publish?: boolean, attempt?: PageSaveAttempt) => {
    if (pageId && (!page || attempt?.baseRevision !== page.revision)) {
      setError(t('conflict'))
      throw new Error(t('conflict'))
    }
    const locationKey = location.key
    attempt?.bindEditorOwner(() => locationRef.current.key === locationKey)
    const write = async (values: SavePageInput, target?: PlatformSkillPage) => await run({
      method: target ? 'patch' : 'post', result: 'page',
      path: `${skillPath(skillId!)}/pages${target ? `/${target.id}` : ''}`, body: {
        title: target?.kind === 'folder' || values.title.endsWith('.md') ? values.title : `${values.title}.md`,
        parentPageId: values.parentPageId ?? null,
        ...(target?.kind === 'folder' ? {} : { body: values.body ?? '', changeComment: values.changeComment ?? undefined }),
        ...(target ? { revision: target.revision } : { kind: 'document' }),
      },
    }) as PlatformSkillPage
    let owner = creationOwners.current.get(editorDraftIdentity)
    if (!owner) { owner = {}; creationOwners.current.set(editorDraftIdentity, owner) }
    const result = pageId && page ? await write(input, page)
      : await saveCreation.current({
        editor: owner, values: input, publish: false, create: (values) => write(values),
        update: (values, previous) => write(values, previous),
      })
    if (locationRef.current.key !== locationKey) return
    if (attempt?.completeDraft() === false) {
      if (pageId && pageId === result.id) attempt.acknowledgeRevision?.(result.revision)
      return
    }
    creationOwners.current.delete(editorDraftIdentity)
    setNotice(t('versionSaved'))
    navigate(result.kind === 'folder' ? `${skillHome}?folder=${result.id}` : `${skillHome}/pages/${result.id}`,
      { replace: true })
  }
  const pathPages = []
  const visited = new Set<string>()
  for (let current = folder ?? pages.find((item) => item.id === page?.parentPageId); current;
    current = pages.find((item) => item.id === current?.parentPageId)) {
    if (visited.has(current.id)) break
    visited.add(current.id)
    pathPages.unshift(current)
  }
  const backFolder = () => folder ? go({ folder: folder.parentPageId })
    : go({ category: null, cursor: null, trail: null, page: null, scope: null })
  useLocalBack({ active: !pageId && !editing && Boolean(folder || category), id: 'platform-skill:folder',
    label: t('back'), onBack: backFolder, priority: 40 })
  const forbidden = !access || readErrors.some(deniedError)
  return {
    t, navigate, skillId, pageId, params, category, categoryId, search, status, categoriesOpen, setCategoriesOpen,
    importOpen, setImportOpen, detailsOpen, setDetailsOpen, creatingFolder, setCreatingFolder, withdrawOpen,
    setWithdrawOpen, archiveOpen, setArchiveOpen, error, notice, setNotice, library, categoriesQuery, skillQuery,
    pagesQuery, pageQuery, reviewQuery, mutation, skill, pages, folder, page, editing, history, skillHome, closeEditor,
    go, message, operate, saveDetails, editorDraftIdentity, saveDocument, pathPages, backFolder, forbidden,
  }
}

export type SkillWorkspace = ReturnType<typeof useSkillWorkspace>
