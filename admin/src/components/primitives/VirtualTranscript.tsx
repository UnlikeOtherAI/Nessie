import { defaultRangeExtractor, useVirtualizer } from '@tanstack/react-virtual'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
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
  initialPosition?: 'start' | 'end' | 'preserve'
  list?: boolean
  /** Only for product-defined fixed previews; growing conversations always window. */
  bounded?: boolean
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

/** Fixed root/recent-reply previews share rows without observer or virtualizer overhead. */
const BoundedTranscript = <T,>({
  items, itemKey, renderItem, footer, gap = 0, scopeKey,
}: VirtualTranscriptProps<T>) => {
  const [values] = useState(() => new Map<string, unknown>())
  return <div data-bounded-transcript={scopeKey}>
    {items.map((item, index) => <div key={itemKey(item, index)}
      style={{ paddingBottom: typeof gap === 'number' ? gap : gap(item, index) }}>
      <TranscriptRowMemory.Provider value={{ key: itemKey(item, index), values }}>
        {renderItem(item, index)}
      </TranscriptRowMemory.Provider>
    </div>)}
    {footer}
  </div>
}

/** One rendering contract; fixed previews avoid creating a windowing lifecycle. */
export const VirtualTranscript = <T,>(props: VirtualTranscriptProps<T>) => props.bounded
  ? <BoundedTranscript key={props.scopeKey} {...props} /> : <WindowedTranscript {...props} />

/** One measured transcript engine for every growing message surface. */
const WindowedTranscript = <T,>({
  items, itemKey, renderItem, scopeKey, follow = true, initialPosition = follow ? 'end' : 'start',
  list = false, retainKeys = [], footer, gap = 0,
}: VirtualTranscriptProps<T>) => {
  const [root, setRoot] = useState<HTMLElement | null>(null)
  const [owner, setOwner] = useState<HTMLElement | null>(null)
  const [margin, setMargin] = useState(0)
  const [activeRows, setActiveRows] = useState(() => new Map<string, number>())
  const retainRow = useCallback((key: string, active: boolean) => setActiveRows((current) => {
    const next = new Map(current)
    const count = (next.get(key) ?? 0) + (active ? 1 : -1)
    if (count > 0) next.set(key, count)
    else next.delete(key)
    return next
  }), [])
  const playingMedia = useRef(new Map<HTMLMediaElement, string>())
  const playback = (element: HTMLMediaElement, key: string, playing: boolean) => {
    if (playingMedia.current.has(element) === playing) return
    if (playing) playingMedia.current.set(element, key)
    else playingMedia.current.delete(element)
    retainRow(key, playing)
  }
  const [selectedKeys, setSelectedKeys] = useState<string[]>([])
  const [focusedKey, setFocusedKey] = useState<string | null>(null)
  const initialScope = useRef<string | null>(null)
  const pinned = useRef(follow)
  const keys = useMemo(() => items.map(itemKey), [items, itemKey])
  const memory = useMemo(() => ({ scopeKey, values: new Map<string, unknown>() }), [scopeKey])
  const keyIndex = useMemo(() => new Map(keys.map((key, index) => [key, index])), [keys])
  const retained = [...retainKeys, ...selectedKeys, ...activeRows.keys(), focusedKey]
    .flatMap((key) => key ? [keyIndex.get(key)] : [])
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

  useEffect(() => {
    if (!root) return
    const releaseRemoved = (all = false) => {
      for (const [element, key] of playingMedia.current) {
        if (all || !root.contains(element)) {
          playingMedia.current.delete(element)
          retainRow(key, false)
        }
      }
    }
    const observer = new MutationObserver(() => {
      releaseRemoved()
      // Disabling/removing a focused native control can silently focus body.
      // Its old row must not remain retained after the control is gone.
      if (!root.contains(document.activeElement)) setFocusedKey(null)
    })
    observer.observe(root, { childList: true, subtree: true })
    return () => { observer.disconnect(); releaseRemoved(true) }
  }, [retainRow, root, scopeKey])

  useEffect(() => {
    if (!root) return
    const retainSelection = () => {
      const selection = getSelection()
      const next = selection && !selection.isCollapsed
        ? [...root.querySelectorAll<HTMLElement>(':scope > [data-transcript-key]')]
          .filter((row) => selection.containsNode(row, true)).map((row) => row.dataset.transcriptKey!) : []
      setSelectedKeys((current) => current.length === next.length && current.every((key, index) => key === next[index])
        ? current : next)
    }
    document.addEventListener('selectionchange', retainSelection)
    return () => document.removeEventListener('selectionchange', retainSelection)
  }, [root])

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
    setSelectedKeys([])
    if (initialPosition === 'end') virtualizer.scrollToEnd()
    else if (initialPosition === 'start') owner.scrollTop = 0
  }, [follow, initialPosition, owner, scopeKey, virtualizer])

  const Root = list ? 'ol' : 'div'
  const Row = list ? 'li' : 'div'
  return <Root ref={setRoot} data-virtual-transcript={scopeKey}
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
    {virtualizer.getVirtualItems().map((row) => <Row key={`${scopeKey}:${row.key}`} data-index={row.index}
      aria-posinset={list ? row.index + 1 : undefined} aria-setsize={list ? count : undefined}
      onFocusCapture={() => setFocusedKey(rowKey(row.index))}
      data-transcript-index={row.index} data-transcript-key={rowKey(row.index)} ref={virtualizer.measureElement}
      onPlayCapture={(event) => playback(event.target as HTMLMediaElement, rowKey(row.index), true)}
      onPauseCapture={(event) => playback(event.target as HTMLMediaElement, rowKey(row.index), false)}
      onEndedCapture={(event) => playback(event.target as HTMLMediaElement, rowKey(row.index), false)}
      style={{ position: 'absolute', top: 0, left: 0, width: '100%', paddingBottom: typeof gap === 'number' ? gap : row.index < items.length ? gap(items[row.index]!, row.index) : 0,
        transform: `translateY(${row.start - margin}px)` }}>
      <TranscriptRowMemory.Provider value={{ key: rowKey(row.index), values: memory.values, retain: retainRow }}>
        {row.index === items.length ? footer : renderItem(items[row.index]!, row.index)}
      </TranscriptRowMemory.Provider>
    </Row>)}
  </Root>
}
