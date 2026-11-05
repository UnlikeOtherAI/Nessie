import { useState, type ReactNode } from 'react'
import { createMemoryRouter, Route, RouterProvider, Routes, useLocation } from 'react-router-dom'
import { KnowledgeProvider } from '../../src/components/features/knowledge/KnowledgeProvider'
import { KnowledgeBasePage } from '../../src/pages/KnowledgeBasePage'
import { ToastProvider } from '../../src/providers/ToastProvider'
import { useTrackLocationKey } from '../../src/navigation/redirect'

export const TaskDialogRouter = ({ children, initialEntries }: { children: ReactNode; initialEntries: string[] }) => {
  const [router] = useState(() => createMemoryRouter([{ path: '*', element: children }], { initialEntries }))
  return <RouterProvider router={router} />
}

/** Follow a ticket link through the real Documents route and reader. */
export const DocumentLinksNavigation = ({ children }: { children: ReactNode }) => {
  useTrackLocationKey()
  const location = useLocation()
  if (!location.pathname.startsWith('/knowledge-base')) return children
  const content = <ToastProvider><KnowledgeProvider>
    <div className="h-screen" data-testid="linked-document-destination"><KnowledgeBasePage /></div>
  </KnowledgeProvider></ToastProvider>
  return <Routes>
    <Route path="/knowledge-base/spaces/:spaceId/*" element={content} />
    <Route path="/knowledge-base/*" element={content} />
  </Routes>
}
