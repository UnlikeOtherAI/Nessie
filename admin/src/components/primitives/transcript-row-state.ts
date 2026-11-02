import { createContext, useContext, useLayoutEffect, useState, type SetStateAction } from 'react'

type RowMemory = { key: string; values: Map<string, unknown>; retain?: (key: string, active: boolean) => void }
export const TranscriptRowMemory = createContext<RowMemory | null>(null)

/** Reader choices survive a measured row leaving the viewport. */
export const useTranscriptRowState = <T,>(name: string, initial: T) => {
  const memory = useContext(TranscriptRowMemory)
  const key = `${memory?.key}:${name}`
  const [value, setValue] = useState<T>(() => {
    if (memory?.values.has(key)) return memory.values.get(key) as T
    memory?.values.set(key, initial)
    return initial
  })
  const update = (next: SetStateAction<T>) => setValue((current) => {
    const resolved = next instanceof Function ? next(current) : next
    memory?.values.set(key, resolved)
    return resolved
  })
  return [value, update] as const
}

/** Open overlays, unfinished forms and active embeds keep their actual row alive. */
export const useTranscriptRowRetention = (active: boolean) => {
  const memory = useContext(TranscriptRowMemory)
  const key = memory?.key
  const retain = memory?.retain
  useLayoutEffect(() => {
    if (!active || !key || !retain) return
    retain(key, true)
    return () => retain(key, false)
  }, [active, key, retain])
}
