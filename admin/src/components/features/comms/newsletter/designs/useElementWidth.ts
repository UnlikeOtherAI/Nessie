import { useCallback, useEffect, useRef, useState } from 'react'

/**
 * An element's width as it changes: the store draws its emails at pixel sizes
 * (a frame scaled to its card), so it has to know the room it was given rather
 * than guess it from the window. Zero until the element is measured.
 */
export const useElementWidth = <T extends HTMLElement>(): [(element: T | null) => void, number] => {
  const [width, setWidth] = useState(0)
  const observer = useRef<ResizeObserver | null>(null)
  const ref = useCallback((element: T | null) => {
    observer.current?.disconnect()
    observer.current = null
    if (!element) return
    setWidth(element.clientWidth)
    if (typeof ResizeObserver === 'undefined') return
    observer.current = new ResizeObserver(() => setWidth(element.clientWidth))
    observer.current.observe(element)
  }, [])
  useEffect(() => () => observer.current?.disconnect(), [])
  return [ref, width]
}
