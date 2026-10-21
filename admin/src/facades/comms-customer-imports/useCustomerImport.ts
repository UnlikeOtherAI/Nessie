import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query'
import type { CommsCustomerImportBatch, CommsCustomerImportPeople } from '@nessie/schemas'

import { useApiClient } from '../../providers/ApiClientProvider'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { commsContactListKeys } from '../comms-contact-lists/keys'
import { commsContactKeys } from '../comms-contacts/keys'
import { commsCrmKeys } from '../comms-crm/keys'
import { customerCommsKeys } from '../comms/keys'
import { customerImportApi } from './api'
import { importContextLost, importErrorKey } from './errors'
import { customerImportKeys } from './keys'

import { importHasStarted, recoveredImportStep, type ImportStep } from './lifecycle'

/**
 * Data lives only in memory. One authenticated page runs at a time. Closing,
 * changing account or losing live source authority fences the next request.
 * Recovery reads receipts; it never resumes external writes without a click.
 */
export const useCustomerImport = ({ open, importId, scope, onBatchId }: {
  open: boolean
  importId: string | null
  scope: string
  onBatchId: (id: string) => void
}) => {
  const apiClient = useApiClient()
  const api = useMemo(() => customerImportApi(apiClient), [apiClient])
  const { token, readCurrentToken } = useAuthSession()
  const cache = useQueryClient()
  const [batch, setBatch] = useState<CommsCustomerImportBatch | null>(null)
  const [step, setStep] = useState<ImportStep>('source')
  const [busy, setBusy] = useState(false)
  const [running, setRunning] = useState(false)
  const [error, setError] = useState('')
  const generation = useRef(0)
  const busyRef = useRef(false)
  const active = useRef(open)
  active.current = open
  const currentScope = useRef(scope)
  currentScope.current = scope
  const executing = useRef(false)

  const pause = useCallback(() => {
    executing.current = false
    setRunning(false)
  }, [])

  const forget = useCallback((failure: unknown) => {
    generation.current++
    busyRef.current = false
    setBusy(false)
    setBatch(null)
    setStep('source')
    setError(importErrorKey(failure))
    pause()
  }, [pause])

  /** The person walked away before anything was written: drop the import without a word. */
  const abandon = useCallback(() => {
    generation.current++
    busyRef.current = false
    setBusy(false)
    setBatch(null)
    setStep('source')
    setError('')
    pause()
  }, [pause])

  const accept = useCallback((next: CommsCustomerImportBatch) => {
    setBatch(next)
    if (next.state === 'completed' || (next.state === 'blocked' && next.counts.pending === 0)) {
      pause()
      setStep('results')
      void Promise.all([
        cache.invalidateQueries({ queryKey: commsContactKeys.all }),
        // The people an import adds may have joined a list: its count and its page move too.
        cache.invalidateQueries({ queryKey: commsContactListKeys.all }),
        cache.invalidateQueries({ queryKey: commsCrmKeys.all }),
        cache.invalidateQueries({ queryKey: customerCommsKeys.all }),
      ])
    }
    if (['blocked', 'approval_required', 'input_required', 'denied', 'expired', 'cancelled'].includes(next.state)) pause()
  }, [cache, pause])

  const perform = useCallback(async (operation: () => Promise<CommsCustomerImportBatch>) => {
    if (busyRef.current || !active.current || !token || readCurrentToken() !== token) return null
    const epoch = generation.current
    busyRef.current = true
    setBusy(true)
    setError('')
    try {
      const next = await operation()
      if (epoch !== generation.current || !active.current || currentScope.current !== scope) return null
      accept(next)
      return next
    } catch (failure) {
      if (epoch === generation.current && active.current && currentScope.current === scope) {
        if (importContextLost(failure)) forget(failure)
        else { setError(importErrorKey(failure)); pause() }
      }
      return null
    } finally {
      if (epoch === generation.current) {
        busyRef.current = false
        setBusy(false)
      }
    }
  }, [accept, forget, pause, readCurrentToken, scope, token])

  useEffect(() => {
    const epoch = ++generation.current
    busyRef.current = false
    setBusy(false)
    setBatch(null)
    setError('')
    pause()
    if (!open || !importId) {
      setStep('source')
      return undefined
    }
    setBusy(true)
    busyRef.current = true
    void api.read(importId).then((next) => {
      if (epoch !== generation.current || !active.current || currentScope.current !== scope) return
      accept(next)
      setStep(recoveredImportStep(next))
    }).catch((failure: unknown) => {
      if (epoch === generation.current && active.current) setError(importErrorKey(failure))
    }).finally(() => {
      if (epoch === generation.current) { busyRef.current = false; setBusy(false) }
    })
    return () => { generation.current = epoch + 1; executing.current = false }
    // A new bearer in the same account must not clear an import. The API client
    // handles token renewal; opening/referencing a batch performs a fresh read.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, importId, scope])

  // Progress is read-only. Serial execution owns its own response, so the poll
  // never races it and replaces a newer receipt with an older observation.
  useEffect(() => {
    if (!open || !batch || batch.state !== 'importing' || running) return undefined
    const epoch = generation.current
    let disposed = false
    let reading = false
    const timer = window.setInterval(() => {
      if (busyRef.current || reading) return
      reading = true
      void api.read(batch.id).then((next) => {
        if (!disposed && epoch === generation.current && active.current && currentScope.current === scope) accept(next)
      }).catch((failure: unknown) => {
        if (disposed || epoch !== generation.current || !active.current) return
        setBatch(null)
        setError(importErrorKey(failure))
        pause()
      }).finally(() => { reading = false })
    }, 1500)
    return () => { disposed = true; window.clearInterval(timer) }
  }, [accept, api, batch, open, pause, running, scope])

  useEffect(() => {
    if (!running || !executing.current || !open || busy || !batch?.mappingHash) return
    if (batch.state !== 'ready' && batch.state !== 'importing') { pause(); return }
    const id = batch.id
    const hash = batch.mappingHash
    void perform(() => api.execute(id, hash))
  }, [api, batch, busy, open, pause, perform, running])

  const begin = async () => {
    if (!batch) return
    const next = importHasStarted(batch) && batch.state === 'blocked' && batch.mappingHash && batch.counts.pending > 0
      ? await perform(() => api.execute(batch.id, batch.mappingHash ?? ''))
      : batch.state === 'ready' || batch.state === 'importing'
        ? batch : await perform(() => api.confirm(batch.id))
    if (!next || !active.current || (next.state !== 'ready' && next.state !== 'importing')) return
    setStep('progress')
    executing.current = true
    setRunning(true)
  }

  const remember = (next: CommsCustomerImportBatch) => {
    onBatchId(next.id)
    setStep(recoveredImportStep(next))
  }

  return {
    abandon, api, batch, begin, busy, error, forget, pause, perform, remember, running, setError, setStep, step,
  }
}

/**
 * Every staged person of an import, for the review before anything is
 * written. The server pages them; this asks for the pages one after another
 * until it holds them all, because which rows are added is decided over the
 * whole set. Owner-scoped and never cached past the dialog.
 */
export const useImportPeople = (scope: string, id: string, mappingHash: string, enabled: boolean) => {
  const client = useApiClient()
  const api = useMemo(() => customerImportApi(client), [client])
  const query = useInfiniteQuery({
    queryKey: customerImportKeys.people(scope, id, mappingHash),
    initialPageParam: 0,
    getNextPageParam: (page: CommsCustomerImportPeople) => page.nextCursor,
    queryFn: ({ pageParam }) => api.people(id, pageParam),
    enabled,
    placeholderData: undefined,
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
    staleTime: Infinity,
  })
  const { fetchNextPage, hasNextPage, isError, isFetchingNextPage } = query
  useEffect(() => {
    if (enabled && hasNextPage && !isFetchingNextPage && !isError) void fetchNextPage()
  }, [enabled, fetchNextPage, hasNextPage, isError, isFetchingNextPage])
  const people = useMemo(() => query.data?.pages.flatMap((page) => page.people) ?? [], [query.data])
  const first = query.data?.pages[0]
  return {
    addable: first?.addable ?? 0,
    blank: first?.blank ?? 0,
    /** Every page is in: the choice can be made over all of them. */
    complete: query.isSuccess && !hasNextPage,
    error: query.isError ? query.error : null,
    people,
    retry: () => { void (query.data ? fetchNextPage() : query.refetch()) },
    total: first?.total ?? 0,
  }
}

/** Receipt reads are owner-scoped, never previous-account placeholders or disk cache. */
export const useImportReceiptPage = (
  scope: string,
  id: string,
  afterOrdinal: number,
  limit: number,
) => {
  const client = useApiClient()
  const api = useMemo(() => customerImportApi(client), [client])
  return useQuery({
    queryKey: customerImportKeys.receipts(scope, id, afterOrdinal, limit),
    queryFn: () => api.read(id, afterOrdinal, limit),
    placeholderData: undefined,
    gcTime: 0,
    retry: false,
  })
}

export const useImportSources = (scope: string, query: string, enabled: boolean) => {
  const client = useApiClient()
  const api = useMemo(() => customerImportApi(client), [client])
  return useInfiniteQuery({
    queryKey: customerImportKeys.sources(scope, query),
    initialPageParam: null as string | null,
    getNextPageParam: (page: Awaited<ReturnType<typeof api.sources>>) => page.nextCursor,
    queryFn: ({ pageParam }) => api.sources(query, pageParam),
    enabled,
    placeholderData: undefined,
    gcTime: 0,
    retry: false,
  })
}
