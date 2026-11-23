import { Suspense, type ReactNode } from 'react'

import { lazyDoorway } from '../../hooks/lazy-doorway'

/**
 * The Documents section's provider, loaded when the section is reached
 * (docs/standards/admin/first-load.md). Every reader of its context is a
 * Documents screen, so the section's content waits inside the provider and
 * mounts once, with the context already there.
 */
export const KnowledgeProviderDoorway = lazyDoorway(() =>
  import('../../components/features/knowledge/KnowledgeProvider').then((module) => module.KnowledgeProvider))

export const ShellKnowledgeProvider = ({ children }: { children: ReactNode }) => (
  // The work surface, empty, in the room the section's content takes: the
  // frame around it does not move when the provider arrives.
  <Suspense fallback={<div aria-hidden="true" className="min-w-0 flex-1 bg-[color:var(--main)]" />}>
    <KnowledgeProviderDoorway>{children}</KnowledgeProviderDoorway>
  </Suspense>
)
