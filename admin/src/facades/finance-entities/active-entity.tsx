import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react'
import { useLocation, useSearchParams } from 'react-router-dom'
import { useFinanceEntities, type FinanceEntity } from './api'
import { useFinancePageAdmission } from '../finance-page-read'

type ActiveFinanceEntityValue = {
  readonly entities: readonly FinanceEntity[]
  readonly activeEntity: FinanceEntity | null
  readonly activeEntityId: string | null
  readonly defaultEntityId: string | null
  readonly isLoading: boolean
  readonly entityLoadFailed: boolean
  readonly entitySelectionInvalid: boolean
  readonly hasMultiple: boolean
  selectEntity(entityId: string): void
}

const storageKeyForTeam = (teamId: string | undefined) =>
  teamId ? `nessie:finance:active-entity:${teamId}` : null

const readStoredEntityId = (teamId: string | undefined): string | null => {
  const key = storageKeyForTeam(teamId)
  if (!key || typeof window === 'undefined') return null
  try {
    return window.sessionStorage.getItem(key)
  } catch {
    return null
  }
}

const writeStoredEntityId = (teamId: string | undefined, entityId: string): void => {
  const key = storageKeyForTeam(teamId)
  if (!key || typeof window === 'undefined') return
  try {
    window.sessionStorage.setItem(key, entityId)
  } catch {
    // Ignore storage quota or private-mode restrictions; URL param still carries selection.
  }
}

const fallbackValue: ActiveFinanceEntityValue = {
  entities: [],
  activeEntity: null,
  activeEntityId: null,
  defaultEntityId: null,
  isLoading: false,
  entityLoadFailed: false,
  entitySelectionInvalid: false,
  hasMultiple: false,
  selectEntity: () => undefined,
}

const ActiveFinanceEntityContext = createContext<ActiveFinanceEntityValue>(fallbackValue)

export function ActiveFinanceEntityProvider({ children }: { children: ReactNode }) {
  const admission = useFinancePageAdmission()
  const query = useFinanceEntities(admission.enabled)
  const { search } = useLocation()
  const [, setSearchParams] = useSearchParams()
  const [selectedByTeam, setSelectedByTeam] = useState<Record<string, string>>({})

  const entities = useMemo(
    () => (query.canUse() && query.data ? query.data.entities.filter(entity => !entity.archivedAt) : []),
    [query],
  )
  const defaultEntityId = query.canUse() && query.data ? query.data.defaultEntityId : null
  const urlEntityParam = useMemo(() => {
    const params = new URLSearchParams(search)
    if (!params.has('entityId')) return { present: false as const, value: null }
    const raw = (params.get('entityId') ?? '').trim()
    return { present: true as const, value: raw.length > 0 ? raw : null }
  }, [search])
  const entitySelectionInvalid = urlEntityParam.present && urlEntityParam.value === null
  const urlEntityId = urlEntityParam.value

  const teamKey = admission.teamId ?? ''
  const remembered = (teamKey ? selectedByTeam[teamKey] : undefined) ?? readStoredEntityId(admission.teamId)

  const activeEntity = useMemo(() => {
    if (entitySelectionInvalid) return null
    if (!entities.length) return null
    // When an explicit URL entity is requested, never silently fall back to another entity if it is absent.
    if (urlEntityId) {
      return entities.find(e => e.id === urlEntityId || e.slug === urlEntityId) ?? null
    }
    if (remembered) {
      const fromMemory = entities.find(e => e.id === remembered)
      if (fromMemory) return fromMemory
    }
    if (defaultEntityId) {
      const fallbackDefault = entities.find(e => e.id === defaultEntityId)
      if (fallbackDefault) return fallbackDefault
    }
    return entities[0] ?? null
  }, [defaultEntityId, entities, entitySelectionInvalid, remembered, urlEntityId])

  const selectEntity = useCallback((entityId: string) => {
    const match = entities.find(e => e.id === entityId || e.slug === entityId)
    if (!match) return
    if (teamKey) {
      setSelectedByTeam(prev => ({ ...prev, [teamKey]: match.id }))
      writeStoredEntityId(admission.teamId, match.id)
    }
    setSearchParams(current => {
      const next = new URLSearchParams(current)
      next.set('entityId', match.id)
      return next
    }, { replace: true })
  }, [admission.teamId, entities, setSearchParams, teamKey])

  const entityLoadFailed = Boolean(admission.enabled && query.isError)
  // Always keep an explicit URL entity (even when missing from the list or when the list failed) so
  // downstream API calls stay strictly scoped to the requested entity instead of falling back to default.
  // When an explicit `?entityId=` is blank, keep activeEntityId null and flag entitySelectionInvalid.
  const activeEntityId = entitySelectionInvalid
    ? null
    : (activeEntity?.id ?? urlEntityId ?? (entityLoadFailed ? remembered : null))

  const value = useMemo<ActiveFinanceEntityValue>(() => ({
    entities,
    activeEntity,
    activeEntityId,
    defaultEntityId,
    isLoading: Boolean(admission.enabled && query.isLoading),
    entityLoadFailed,
    entitySelectionInvalid,
    hasMultiple: entities.length > 1,
    selectEntity,
  }), [
    activeEntity, activeEntityId, admission.enabled, defaultEntityId, entities, entityLoadFailed,
    entitySelectionInvalid, query.isLoading, selectEntity,
  ])

  return <ActiveFinanceEntityContext.Provider value={value}>{children}</ActiveFinanceEntityContext.Provider>
}

export const useActiveFinanceEntity = (): ActiveFinanceEntityValue => useContext(ActiveFinanceEntityContext)

export function withFinanceEntityParam(
  path: string,
  entityId: string | null | undefined,
  preserveEmpty = false,
): string {
  if (!entityId && !preserveEmpty) return path
  const [pathname, rawSearch = ''] = path.split('?')
  const params = new URLSearchParams(rawSearch)
  params.set('entityId', entityId ?? '')
  return `${pathname}?${params.toString()}`
}
