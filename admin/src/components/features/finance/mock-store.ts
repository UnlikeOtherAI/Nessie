import { useSyncExternalStore } from 'react'
import { readTeamContentContext, subscribeTeamContent } from '../../../lib/team-content-context'
import manifest from './data/manifest.json'
import type { MockState } from './mock-types'

type Snapshot = { state: MockState; fields: Record<string, string>; epoch: number }
const defaults = manifest.defaults as MockState
const listeners = new Set<() => void>()
let generation = ''
let snapshot: Snapshot = { state: { ...defaults }, fields: {}, epoch: 0 }
const getSnapshot = (): Snapshot => {
  const next = readTeamContentContext().generation
  if (generation !== next) {
    generation = next
    snapshot = { state: { ...defaults }, fields: {}, epoch: snapshot.epoch + 1 }
  }
  return snapshot
}
const subscribe = (listener: () => void) => {
  listeners.add(listener)
  const retire = subscribeTeamContent(listener)
  return () => { listeners.delete(listener); retire() }
}
export const updateFinanceMock = (update: (current: Snapshot) => Snapshot): void => {
  snapshot = update(getSnapshot())
  listeners.forEach(listener => listener())
}
export const resetFinanceMock = (): void => updateFinanceMock(current => ({
  state: { ...defaults }, fields: {}, epoch: current.epoch + 1,
}))
export const useFinanceMock = (): Snapshot => useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
