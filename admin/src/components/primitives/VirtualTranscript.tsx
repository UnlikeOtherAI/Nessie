import { defaultRangeExtractor, useVirtualizer } from '@tanstack/react-virtual'
import { useCallback, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { transcriptKeyDown } from './transcript-keyboard'
import { TranscriptRowMemory } from './transcript-row-state'
import { registerVirtualTranscript } from '../../lib/virtual-transcript'

export type VirtualTranscriptProps<T> = {
  items: readonly T[]
  itemKey: (item: T, index: number) => string
  renderItem: (item: T, index: number) => ReactNode
  scopeKey: string
  /** Mail readers open at their first message; chats open at the latest. */
  follow?: boolean
  retainKeys?: readonly (string | null | undefined)[]
  footer?: ReactNode
  gap?: number | ((item: T, index: number) => number)
}

const scrollOwner = (element: HTMLElement): HTMLElement | null => {
  let parent = element.parentElement
  while (parent) {
    if (/(auto|scroll)/.test(getComputedStyle(parent).overflowY)) return parent
    parent = parent.parentElement
  }
  return null
}

/** One measured transcript engine for every growing message surface. */
export const VirtualTranscript = <T,>({
  items, itemKey, renderItem, scopeKey, follow = true, retainKeys = [], footer, gap = 0,
}: VirtualTranscriptProps<T>) => {
  const [root, setRoot] = useState<HTMLDivElement | null>(null)
  const [owner, setOwner] = useState<HTMLElement | null>(null)
  const [margin, setMargin] = useState(0)
  const [focusedKey, setFocusedKey] = useState<string | null>(null)
  const initialScope = useRef<string | null>(null)
  const pinned = useRef(follow)
  const keys = useMemo(() => items.map(itemKey), [items, itemKey])
  const memory = useMemo(() => ({ scopeKey, values: new Map<string, unknown>() }), [scopeKey])
  const keyIndex = useMemo(() => new Map(keys.map((key, index) => [key, index])), [keys])
  const retained = [...retainKeys, focusedKey].flatMap((key) => key ? [keyIndex.get(key)] : [])
    .filter((index): index is number => index !== undefined)
  const count = items.length + (footer ? 1 : 0)
  const rowKey = (index: number) => index === items.length ? '__tail__' : keys[index]!
  const getItemKey = useCallback((index: number) => `${scopeKey}:${index === items.length ? '__tail__' : keys[index]}`,
    [items.length, keys, scopeKey])
  const virtualizer = useVirtualizer({
    count,
    getScrollElement: () => owner,
    getItemKey,
    estimateSize: () => 96,
    overscan: 6,
    scrollMargin: margin,
    anchorTo: follow ? 'end' : 'start',
    followOnAppend: follow,
    scrollEndThreshold: 80,
    rangeExtractor: (range) => [...new Set([
      ...defaultRangeExtractor(range),
      ...retained,
    ])].sort((left, right) => left - right),
  })

  useLayoutEffect(() => {
    if (!root) return
    const scroller = scrollOwner(root)
    setOwner(scroller)
    if (!scroller) return
    const measureMargin = () => setMargin(root.getBoundingClientRect().top
      - scroller.getBoundingClientRect().top + scroller.scrollTop)
    measureMargin()
    const observer = new ResizeObserver(measureMargin)
    observer.observe(scroller)
    if (root.parentElement) observer.observe(root.parentElement)
    return () => observer.disconnect()
  }, [root])

  useLayoutEffect(() => {
    if (!owner) return
    return registerVirtualTranscript(owner, {
      scrollToEnd: () => virtualizer.scrollToEnd(),
      scrollToKey: (key) => {
        const index = keyIndex.get(key)
        if (index === undefined) return false
        virtualizer.scrollToIndex(index, { align: 'center' })
        return true
      },
    }, root ?? undefined)
  }, [keyIndex, owner, root, virtualizer])

  // A keyboard/composer resize changes the viewport without changing any row.
  // Keep the prior pin through the unchanged-scrollTop event emitted by WebKit.
  useLayoutEffect(() => {
    if (!owner || !follow) return
    let previousTop = owner.scrollTop
    let previousHeight = owner.clientHeight
    const onScroll = () => {
      if (owner.scrollHeight - owner.scrollTop - owner.clientHeight <= 80) pinned.current = true
      else if (owner.scrollTop < previousTop) pinned.current = false
      previousTop = owner.scrollTop
    }
    const observer = new ResizeObserver(() => {
      const changed = owner.clientHeight !== previousHeight
      previousHeight = owner.clientHeight
      if (changed && pinned.current) virtualizer.scrollToEnd()
    })
    observer.observe(owner)
    owner.addEventListener('scroll', onScroll, { passive: true })
    return () => { observer.disconnect(); owner.removeEventListener('scroll', onScroll) }
  }, [follow, owner, virtualizer])

  useLayoutEffect(() => {
    if (!owner || initialScope.current === scopeKey) return
    initialScope.current = scopeKey
    pinned.current = follow
    setFocusedKey(null)
    if (follow) virtualizer.scrollToEnd()
  }, [follow, owner, scopeKey, virtualizer])

  return <div ref={setRoot} data-virtual-transcript={scopeKey}
    style={{ height: virtualizer.getTotalSize(), position: 'relative', width: '100%', flexShrink: 0, overflowAnchor: 'none' }}
    onKeyDown={(event) => transcriptKeyDown(event, {
      count, keyAt: rowKey, retain: setFocusedKey,
      reveal: (index) => virtualizer.scrollToIndex(index, { align: 'auto' }),
    })}
    onFocusCapture={(event) => {
      setFocusedKey((event.target as HTMLElement).closest<HTMLElement>('[data-transcript-key]')?.dataset.transcriptKey ?? null)
    }}
    onBlurCapture={(event) => {
      if (!event.currentTarget.contains(event.relatedTarget)) setFocusedKey(null)
    }}>
    {virtualizer.getVirtualItems().map((row) => <div key={`${scopeKey}:${row.key}`} data-index={row.index}
      data-transcript-index={row.index} data-transcript-key={rowKey(row.index)} ref={virtualizer.measureElement}
      style={{ position: 'absolute', top: 0, left: 0, width: '100%', paddingBottom: typeof gap === 'number' ? gap : row.index < items.length ? gap(items[row.index]!, row.index) : 0,
        transform: `translateY(${row.start - margin}px)` }}>
      <TranscriptRowMemory.Provider value={{ key: rowKey(row.index), values: memory.values }}>
        {row.index === items.length ? footer : renderItem(items[row.index]!, row.index)}
      </TranscriptRowMemory.Provider>
    </div>)}
  </div>
}
