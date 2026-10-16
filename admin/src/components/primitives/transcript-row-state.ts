import { createContext, useContext, useState, type SetStateAction } from 'react'

type RowMemory = { key: string; values: Map<string, unknown> }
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
