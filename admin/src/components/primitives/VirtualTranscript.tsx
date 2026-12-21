import { defaultRangeExtractor, useVirtualizer } from '@tanstack/react-virtual'
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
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
  /** Only for product-defined fixed previews; fixed previews never need windowing. */
  bounded?: boolean
  retainKeys?: readonly (string | null | undefined)[]
  footer?: ReactNode
  gap?: number | ((item: T, index: number) => number)
}

type TranscriptView = { key: string | null; offset: number; top: number; pinned: boolean }

export const TRANSCRIPT_WINDOW_THRESHOLD = 40

const scrollOwner = (element: HTMLElement): HTMLElement | null => {
  let parent = element.parentElement
  while (parent) {
    if (/(auto|scroll)/.test(getComputedStyle(parent).overflowY)) return parent
    parent = parent.parentElement
  }
  return null
}

type TranscriptContentProps<T> = {
  item: T
  index: number
  renderItem: VirtualTranscriptProps<T>['renderItem']
  memoryKey: string
  values: Map<string, unknown>
  retain?: (key: string, active: boolean) => void
  tail?: boolean
  footer?: ReactNode
}

/** Measurement updates move the wrapper without rendering unchanged message bodies again. */
const TranscriptContent = <T,>({
  item, index, renderItem, memoryKey, values, retain, tail, footer,
}: TranscriptContentProps<T>) => {
  const context = useMemo(() => ({ key: memoryKey, values, retain }), [memoryKey, values, retain])
  return <TranscriptRowMemory.Provider value={context}>
    {tail ? footer : renderItem(item, index)}
  </TranscriptRowMemory.Provider>
}
// React.memo preserves this generic component's runtime contract; its declaration erases the generic.
const MemoTranscriptContent = memo(TranscriptContent) as typeof TranscriptContent

/** Fixed root/recent-reply previews share rows without observer or virtualizer overhead. */
const BoundedTranscript = <T,>({
  items, itemKey, renderItem, footer, gap = 0, scopeKey,
}: VirtualTranscriptProps<T>) => {
  const [values] = useState(() => new Map<string, unknown>())
  return <div data-bounded-transcript={scopeKey}>
    {items.map((item, index) => <div key={itemKey(item, index)}
      style={{ paddingBottom: typeof gap === 'number' ? gap : gap(item, index) }}>
      <MemoTranscriptContent item={item} index={index} renderItem={renderItem}
        memoryKey={itemKey(item, index)} values={values} />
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
  const [{ root, owner, margin }, setElements] = useState<{
    root: HTMLElement | null; owner: HTMLElement | null; margin: number
  }>({ root: null, owner: null, margin: 0 })
  const setRoot = useCallback((node: HTMLElement | null) => {
    const scroller = node ? scrollOwner(node) : null
    const offset = node && scroller
      ? node.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop : 0
    setElements((current) => current.root === node && current.owner === scroller && current.margin === offset
      ? current : { root: node, owner: scroller, margin: offset })
  }, [])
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
  const count = items.length + (footer ? 1 : 0)
  const windowed = count > TRANSCRIPT_WINDOW_THRESHOLD
  const committedItems = useRef(items)
  const committedWindowed = useRef(windowed)
  const committedKeys = useRef<string[]>([])
  const transitionAnchor = useRef<string | null>(null)
  const prependAnchor = useRef<string | null>(null)
  const prependOffset = useRef<number | null>(null)
  const pendingView = useRef<TranscriptView | null>(null)
  const plainView = useRef<TranscriptView | null>(null)
  const readView = useCallback((): TranscriptView | null => {
    if (!root || !owner) return null
    const top = owner.getBoundingClientRect().top
    const first = [...root.querySelectorAll<HTMLElement>(':scope > [data-transcript-key]')]
      .find((row) => row.getBoundingClientRect().bottom > top)
    return { key: first?.dataset.transcriptKey ?? null,
      offset: first ? first.getBoundingClientRect().top - top : 0, top: owner.scrollTop, pinned: pinned.current }
  }, [owner, root])
  if (root && owner && initialScope.current === scopeKey
    && (committedItems.current !== items || committedWindowed.current !== windowed)
    && (!windowed || !committedWindowed.current)) {
    pendingView.current = readView()
    if (windowed !== committedWindowed.current) transitionAnchor.current = pendingView.current?.key ?? null
  }
  if (initialScope.current === scopeKey && committedItems.current !== items && windowed) {
    const view = readView()
    const previous = committedItems.current.findIndex((item, index) => itemKey(item, index) === view?.key)
    const next = view?.key ? keyIndex.get(view.key) : undefined
    // A date separator may stay first while messages are inserted before the
    // visible row. Its movement, rather than the first list key, detects prepend.
    if (previous >= 0 && next !== undefined && next > previous) {
      prependAnchor.current = view!.key
      prependOffset.current = null
    }
  }
  const retained = [...retainKeys, ...selectedKeys, ...activeRows.keys(), focusedKey, transitionAnchor.current]
    .flatMap((key) => key ? [key === '__tail__' && footer ? items.length : keyIndex.get(key)] : [])
    .filter((index): index is number => index !== undefined)
  const rowKey = (index: number) => index === items.length ? '__tail__' : keys[index]!
  const getItemKey = useCallback((index: number) => `${scopeKey}:${index === items.length ? '__tail__' : keys[index]}`,
    [items.length, keys, scopeKey])
  const virtualizer = useVirtualizer({
    count,
    enabled: windowed,
    initialRect: windowed && owner ? { width: owner.clientWidth, height: owner.clientHeight } : undefined,
    initialOffset: () => owner?.scrollTop ?? 0,
    getScrollElement: () => owner,
    getItemKey,
    estimateSize: () => 96,
    overscan: 6,
    scrollMargin: margin,
    anchorTo: 'end',
    followOnAppend: follow && (committedWindowed.current || pinned.current),
    scrollEndThreshold: 80,
    rangeExtractor: (range) => [...new Set([
      ...defaultRangeExtractor(range),
      ...retained,
    ])].sort((left, right) => left - right),
  })
  // Late iframe measurements before a prepend's surviving reading key also
  // cover a heading's lead-in. Ordinary growth compensates only above the fold;
  // growing content spanning it must stay still. Reader movement releases the key.
  virtualizer.shouldAdjustScrollPositionOnItemSizeChange = (item, delta) => {
    const offset = virtualizer.scrollOffset ?? owner?.scrollTop ?? 0
    const anchor = prependAnchor.current ? keyIndex.get(prependAnchor.current) : undefined
    const adjust = (anchor !== undefined && item.index < anchor)
      || (virtualizer.itemSizeCache.has(item.key) ? item.end <= offset : item.start < offset)
    if (prependAnchor.current && adjust) prependOffset.current = offset + delta
    return adjust
  }

  const scrollToEnd = useCallback(() => {
    if (!owner) return
    prependAnchor.current = null
    if (windowed) virtualizer.scrollToEnd()
    else owner.scrollTop = owner.scrollHeight
  }, [owner, virtualizer, windowed])
  const reveal = useCallback((index: number, align: 'auto' | 'center' = 'auto') => {
    prependAnchor.current = null
    if (windowed) { virtualizer.scrollToIndex(index, { align }); return }
    const row = root?.querySelector<HTMLElement>(`:scope > [data-transcript-index="${index}"]`)
    if (!row || !owner) return
    const rect = row.getBoundingClientRect()
    const viewport = owner.getBoundingClientRect()
    if (align === 'center') owner.scrollTop += rect.top - viewport.top - (owner.clientHeight - rect.height) / 2
    else if (rect.top < viewport.top) owner.scrollTop += rect.top - viewport.top
    else if (rect.bottom > viewport.bottom) owner.scrollTop += rect.bottom - viewport.bottom
  }, [owner, root, virtualizer, windowed])

  useLayoutEffect(() => {
    const view = pendingView.current
    const crossed = windowed !== committedWindowed.current
    committedItems.current = items
    committedWindowed.current = windowed
    pendingView.current = null
    if (!owner || !root || !view || initialScope.current !== scopeKey) {
      if (!windowed) plainView.current = readView()
      return
    }
    if (follow && view.pinned) scrollToEnd()
    else {
      const index = view.key === '__tail__' ? items.length : view.key ? keyIndex.get(view.key) : undefined
      const restore = () => {
        if (index === undefined) { owner.scrollTop = view.top; return }
        const row = root.querySelector<HTMLElement>(`:scope > [data-transcript-index="${index}"]`)
        if (row) owner.scrollTop += row.getBoundingClientRect().top - owner.getBoundingClientRect().top - view.offset
      }
      if (windowed && index !== undefined) virtualizer.scrollToIndex(index, { align: 'start' })
      restore()
      // The first measurement of a newly windowed row can mount its
      // overflow controls. Restore after that measurement has committed.
      if (crossed && windowed) {
        const settle = () => {
          if (root.isConnected && initialScope.current === scopeKey && transitionAnchor.current === view.key) restore()
        }
        requestAnimationFrame(() => {
          settle()
          requestAnimationFrame(() => {
            settle()
            if (transitionAnchor.current === view.key) transitionAnchor.current = null
          })
        })
      }
    }
    if (!windowed || view.pinned) transitionAnchor.current = null
    if (!windowed) {
      // A prepend can leave the end of a new row above the original reader
      // position. Keep the original key while those rows finish measuring
      // (for example, two new Show more buttons in a narrow mail reader).
      plainView.current = !view.pinned && view.key && keyIndex.has(view.key)
        ? { ...view, top: owner.scrollTop } : readView()
    }
  }, [follow, items, keyIndex, owner, readView, root, scopeKey, scrollToEnd, virtualizer, windowed])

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
  }, [owner, root, windowed])

  useLayoutEffect(() => {
    if (!root) return
    if (!owner || !windowed) return
    let previousMargin = margin
    const measureMargin = () => {
      const offset = root.getBoundingClientRect().top - owner.getBoundingClientRect().top + owner.scrollTop
      // The virtualizer accounts for new rows. A disappearing Earlier
      // messages control is outside the list and changes its origin too.
      const delta = offset - previousMargin
      previousMargin = offset
      const anchor = prependAnchor.current
      if (delta && anchor && !transitionAnchor.current) {
        requestAnimationFrame(() => {
          if (!root.isConnected || prependAnchor.current !== anchor) return
          owner.scrollTop += delta
          prependOffset.current = owner.scrollTop
        })
      }
      setElements((current) => current.margin === offset ? current : { ...current, margin: offset })
    }
    measureMargin()
    const observer = new ResizeObserver(measureMargin)
    observer.observe(owner)
    if (root.parentElement) observer.observe(root.parentElement)
    return () => observer.disconnect()
  }, [margin, owner, root, windowed])

  useLayoutEffect(() => {
    if (!owner) return
    return registerVirtualTranscript(owner, {
      scrollToEnd,
      scrollToKey: (key) => {
        const index = keyIndex.get(key)
        if (index === undefined) return false
        reveal(index, 'center')
        return true
      },
    }, root ?? undefined)
  }, [keyIndex, owner, reveal, root, scrollToEnd])

  useEffect(() => {
    if (!owner) return
    const release = () => { prependAnchor.current = null; prependOffset.current = null }
    const interact = () => { release(); transitionAnchor.current = null }
    const moved = () => {
      if (prependOffset.current !== null && Math.abs(owner.scrollTop - prependOffset.current) > 2) release()
      else if (prependAnchor.current) prependOffset.current = owner.scrollTop
    }
    owner.addEventListener('scroll', moved, { passive: true })
    const events = ['wheel', 'touchmove', 'pointerdown', 'keydown'] as const
    for (const event of events) owner.addEventListener(event, interact, { passive: true })
    return () => {
      owner.removeEventListener('scroll', moved)
      for (const event of events) owner.removeEventListener(event, interact)
    }
  }, [owner])

  // A keyboard/composer resize changes the viewport without changing any row.
  // Keep the prior pin through the unchanged-scrollTop event emitted by WebKit.
  useLayoutEffect(() => {
    if (!owner || (!follow && windowed)) return
    let previousTop = owner.scrollTop
    let previousHeight = owner.clientHeight
    const onScroll = () => {
      if (follow && owner.scrollHeight - owner.scrollTop - owner.clientHeight <= 80) pinned.current = true
      else if (owner.scrollTop < previousTop) pinned.current = false
      previousTop = owner.scrollTop
      // A scroll event from restoring our own anchor is not reader movement.
      if (!windowed && plainView.current?.top !== owner.scrollTop) plainView.current = readView()
    }
    const observer = new ResizeObserver(() => {
      const changed = owner.clientHeight !== previousHeight
      previousHeight = owner.clientHeight
      if (follow && (changed || !windowed) && pinned.current) scrollToEnd()
      else if (!windowed && plainView.current?.key && root) {
        const view = plainView.current
        const row = [...root.querySelectorAll<HTMLElement>(':scope > [data-transcript-key]')]
          .find((entry) => entry.dataset.transcriptKey === view.key)
        if (row) {
          owner.scrollTop += row.getBoundingClientRect().top - owner.getBoundingClientRect().top - view.offset
          plainView.current = { ...view, top: owner.scrollTop }
          return
        }
      }
      if (!windowed) plainView.current = readView()
    })
    observer.observe(owner)
    if (!windowed && root) observer.observe(root)
    owner.addEventListener('scroll', onScroll, { passive: true })
    return () => { observer.disconnect(); owner.removeEventListener('scroll', onScroll) }
  }, [follow, owner, readView, root, scrollToEnd, windowed])

  useLayoutEffect(() => {
    if (!owner || initialScope.current === scopeKey) return
    initialScope.current = scopeKey
    prependAnchor.current = null
    pinned.current = follow
    setFocusedKey(null)
    setSelectedKeys([])
    if (initialPosition === 'end') scrollToEnd()
    else if (initialPosition === 'start') owner.scrollTop = 0
  }, [follow, initialPosition, owner, scopeKey, scrollToEnd])

  const virtualRows = windowed ? virtualizer.getVirtualItems() : []
  const readyWindow = windowed && virtualRows.length > 0
  // A hidden viewport may not have a scroll rect yet. Keep existing/active rows
  // until the subscription is ready, so enabling never commits an empty tree.
  const fallback = [...new Set([...committedKeys.current.flatMap((key) => {
    const index = key === '__tail__' ? items.length : keyIndex.get(key)
    return index === undefined || index >= count ? [] : [index]
  }), ...retained])].sort((left, right) => left - right)
  const rows = readyWindow ? virtualRows
    : (windowed ? fallback : Array.from({ length: count }, (_, index) => index))
      .map((index) => ({ index, key: getItemKey(index), start: 0 }))
  useLayoutEffect(() => { committedKeys.current = rows.map((row) => rowKey(row.index)) })
  const Root = list ? 'ol' : 'div'
  const Row = list ? 'li' : 'div'
  return <Root ref={setRoot} data-virtual-transcript={scopeKey} data-transcript-windowed={windowed}
    style={{ height: windowed ? virtualizer.getTotalSize() : undefined, position: 'relative',
      width: '100%', flexShrink: 0, overflowAnchor: 'none' }}
    onKeyDown={(event) => transcriptKeyDown(event, {
      count, keyAt: rowKey, retain: setFocusedKey,
      reveal,
    })}
    onFocusCapture={(event) => {
      setFocusedKey((event.target as HTMLElement).closest<HTMLElement>('[data-transcript-key]')?.dataset.transcriptKey ?? null)
    }}
    onBlurCapture={(event) => {
      if (!event.currentTarget.contains(event.relatedTarget)) setFocusedKey(null)
    }}>
    {rows.map((row) => <Row key={`${scopeKey}:${row.key}`} data-index={row.index}
      aria-posinset={list ? row.index + 1 : undefined} aria-setsize={list ? count : undefined}
      onFocusCapture={() => setFocusedKey(rowKey(row.index))}
      data-transcript-index={row.index} data-transcript-key={rowKey(row.index)}
      ref={windowed ? virtualizer.measureElement : undefined}
      onPlayCapture={(event) => playback(event.target as HTMLMediaElement, rowKey(row.index), true)}
      onPauseCapture={(event) => playback(event.target as HTMLMediaElement, rowKey(row.index), false)}
      onEndedCapture={(event) => playback(event.target as HTMLMediaElement, rowKey(row.index), false)}
      style={{ position: readyWindow ? 'absolute' : undefined, top: 0, left: 0, width: '100%', paddingBottom: typeof gap === 'number' ? gap : row.index < items.length ? gap(items[row.index]!, row.index) : 0,
        transform: readyWindow ? `translateY(${row.start - margin}px)` : undefined }}>
      <MemoTranscriptContent item={items[row.index]!} index={row.index} renderItem={renderItem}
        memoryKey={rowKey(row.index)} values={memory.values} retain={retainRow}
        tail={row.index === items.length} footer={row.index === items.length ? footer : undefined} />
    </Row>)}
  </Root>
}
