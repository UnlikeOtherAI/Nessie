import { useState } from 'react'
import type { TableDetailResponse, TableQuery } from '@nessie/schemas'
import { tableRefusalMessage, useTableQuery, useTableQueryDraft } from '../../api'
import { liveColumns } from '../../grid/column-types'
import { buildTableQuery, EMPTY_TABLE_QUERY_PARTS, partsFromQuery, type TableQueryParts } from '../../query-state'
import type { TableQueryState } from '../../useTableQueryState'
import { answersInPanel } from '../sentence'

// Ask a question, as one state: the words, what the model made of them, the
// plan the person will run (drafted, built by hand, or written as code), and
// the answer a count or a total leaves in the panel. Nothing here touches the
// grid until Run. docs/plans/2026-11-17-team-databases/interface.md → "4. Ask a question"

export type AskPhase = 'idle' | 'working' | 'drafted' | 'cannot' | 'unavailable' | 'failed'

/** What Run will run: the query, the columns it hides, and a revision the builder redraws from. */
export type AskPlan = { query: TableQuery; hidden: string[]; revision: number }

export const useAskPanel = (detail: TableDetailResponse, state: TableQueryState) => {
  const draft = useTableQueryDraft(detail.table.id)
  const [text, setTextState] = useState('')
  const [phase, setPhase] = useState<AskPhase>('idle')
  const [reason, setReason] = useState<string | null>(null)
  const [plan, setPlanState] = useState<AskPlan | null>(null)
  const [builder, setBuilder] = useState(false)
  const [code, setCode] = useState(false)
  const [ran, setRan] = useState<TableQuery | null>(null)
  // What Run put on the grid: the read-back and Run give way to "Showing the rows where …".
  const [shown, setShown] = useState<TableQuery | null>(null)
  const answer = useTableQuery(detail.table.id, ran)
  const liveKeys = liveColumns(detail.columns).map((column) => column.key)

  /** A plan from a whole query document: a records query's `select` is the columns it shows. */
  const planFrom = (query: TableQuery): AskPlan => ({
    query,
    hidden: query.mode === 'records' && query.select ? liveKeys.filter((key) => !query.select?.includes(key)) : [],
    revision: (plan?.revision ?? 0) + 1,
  })
  /** What the grid shows now, for Build it by hand. */
  const current = (): AskPlan => planFrom(buildTableQuery(detail.table.key, { ...state.parts, hidden: [] }, liveKeys))
  const replacePlan = (query: TableQuery) => setPlanState(planFrom(query))

  /** Editing the question brings back the unasked state; a plan being built by hand stays. */
  const setText = (next: string) => {
    setTextState(next)
    if (next === text) return
    setRan(null)
    setShown(null)
    if (builder) return
    setPlanState(null)
    setPhase('idle')
    setReason(null)
    setCode(false)
  }

  const ask = () => {
    const question = text.trim()
    if (!question || draft.isPending) return
    setPhase('working')
    setReason(null)
    setRan(null)
    setShown(null)
    setCode(false)
    draft.mutate({ text: question }, {
      onSuccess: (response) => {
        if (response.state === 'drafted') {
          replacePlan(response.query)
          setPhase('drafted')
          setBuilder(false)
        } else if (response.state === 'cannot') {
          setReason(response.reason)
          setPhase('cannot')
          setBuilder(true)
          setPlanState((existing) => existing ?? current())
        } else {
          setPhase('unavailable')
          setBuilder(true)
          setPlanState((existing) => existing ?? current())
        }
      },
      onError: (error) => {
        setReason(tableRefusalMessage(error))
        setPhase('failed')
      },
    })
  }

  /** The builder's own edit: the parts it shows, as the plan, without redrawing it. */
  const editParts = (parts: TableQueryParts) => {
    setRan(null)
    setShown(null)
    setPlanState((existing) => ({
      query: buildTableQuery(detail.table.key, { ...parts, hidden: [] }, liveKeys),
      hidden: parts.hidden,
      revision: existing?.revision ?? 0,
    }))
  }

  const buildByHand = () => {
    setPlanState((existing) => existing ?? current())
    setBuilder(true)
  }

  /** A document from Edit as code: it becomes the plan; the builder draws it when it can. */
  const applyCode = (query: TableQuery, drawable: boolean) => {
    replacePlan(query)
    setRan(null)
    setShown(null)
    if (drawable) { setBuilder(true); setCode(false) }
  }

  /** Run: a count or a total answers here; anything else is what the grid shows. */
  const run = () => {
    if (!plan) return
    setBuilder(false)
    if (answersInPanel(plan.query)) { setRan(plan.query); setShown(null); return }
    state.replaceQuery(plan.query)
    state.setHidden(plan.hidden)
    setRan(null)
    setShown(plan.query)
  }

  /** Change it, after Run as before it: the builder on the plan, which is unasked again. */
  const changeIt = () => {
    setRan(null)
    setShown(null)
    setBuilder(true)
  }

  /** Show these rows, beside a count or a total: the rows it counted, on the grid. */
  const showRows = () => {
    if (!ran) return
    const where = ran.where ?? null
    state.replaceQuery(buildTableQuery(detail.table.key,
      { ...EMPTY_TABLE_QUERY_PARTS, where, search: ran.search ?? '' }, liveKeys))
  }

  return {
    text, setText, phase, reason, plan, builder, code, setCode, ran, shown, answer,
    ask, editParts, buildByHand, applyCode, run, changeIt, showRows,
    planParts: plan ? { ...partsFromQuery(plan.query), hidden: plan.hidden } : null,
    asking: draft.isPending,
  }
}

export type AskPanelState = ReturnType<typeof useAskPanel>
