// A project's documents, as the Projects menu shows them under the project's
// Docs row.
//
// In Tree view a project's Docs tab draws no tree of its own: the section's
// menu already has a Docs row for the project, and a second navy column
// beside it listing the same documents was a second menu. The Finder is the
// only thing that knows what the tree holds and what is open in it, and it
// lives inside the project page, under that page's `KnowledgeProvider`; the
// menu lives in the shell. So the Finder publishes the rows here, keyed by
// project, and the menu reads them for the project it draws — the same shape
// as `navigation/screen.ts`, where the header publishes a title the shell
// reads.
//
// Only the publisher that still owns an entry retires it: a Docs tab leaving
// and the next one arriving can overlap for a render, and the leaving one
// must not delete what the arriving one published.

import { useEffect, useRef, useSyncExternalStore } from 'react'

import type { SidebarMenuChildren } from '../../../shared/sidebar-menu'

export type ProjectDocumentsMenu = {
  /** The project's documents, as the rows under its Docs row. */
  children: SidebarMenuChildren
  /** A folder or document of the project is the row on screen. */
  holdsSelection: boolean
  /** A folder is open in the menu. */
  isPageExpanded: (pageId: string) => boolean
  togglePage: (pageId: string) => void
}

type Entry = { menu: ProjectDocumentsMenu; owner: object }

const entries = new Map<string, Entry>()
const listeners = new Set<() => void>()
let revision = 0

const notify = (): void => {
  revision += 1
  for (const listener of listeners) listener()
}

export const publishProjectDocumentsMenu = (
  projectId: string,
  owner: object,
  menu: ProjectDocumentsMenu,
): void => {
  const current = entries.get(projectId)
  if (current?.owner === owner && current.menu === menu) return
  entries.set(projectId, { menu, owner })
  notify()
}

export const retireProjectDocumentsMenu = (projectId: string, owner: object): void => {
  if (entries.get(projectId)?.owner !== owner) return
  entries.delete(projectId)
  notify()
}

export const projectDocumentsMenuFor = (projectId: string | undefined): ProjectDocumentsMenu | undefined =>
  (projectId ? entries.get(projectId)?.menu : undefined)

const subscribe = (listener: () => void): (() => void) => {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

const snapshot = (): number => revision

/** What the project's Docs tab has published, while it shows its documents in Tree view. */
export const useProjectDocumentsMenu = (projectId: string | undefined): ProjectDocumentsMenu | undefined => {
  useSyncExternalStore(subscribe, snapshot, snapshot)
  return projectDocumentsMenuFor(projectId)
}

/** Publishes `menu` for `projectId` while mounted; `null` publishes nothing. */
export const usePublishProjectDocumentsMenu = (projectId: string, menu: ProjectDocumentsMenu | null): void => {
  const owner = useRef({}).current

  useEffect(() => {
    if (menu) publishProjectDocumentsMenu(projectId, owner, menu)
    else retireProjectDocumentsMenu(projectId, owner)
  }, [menu, owner, projectId])

  // Retired when the Docs tab goes, or moves to another project — not between
  // two publishes, which would blank the menu for a frame.
  useEffect(() => () => retireProjectDocumentsMenu(projectId, owner), [owner, projectId])
}

// Test seam only: the store is module state shared by every Docs tab.
export const resetProjectDocumentsMenus = (): void => {
  entries.clear()
  notify()
}
