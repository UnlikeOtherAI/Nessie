import { lazy, Suspense, useState } from 'react'
import { createBrowserRouter, RouterProvider } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { SharedDocumentFailure, SharedDocumentLoading } from './components/shared/SharedDocumentState'

const SharedDocumentPage = lazy(() =>
  import('./pages/SharedDocumentPage').then((module) => ({ default: module.SharedDocumentPage })),
)

export const SharedDocumentEntry = () => {
  const [client] = useState(() => new QueryClient({ defaultOptions: { queries: { refetchOnWindowFocus: false } } }))
  const [router] = useState(() => createBrowserRouter([
    { path: '/shared/:token', element: <Suspense fallback={<SharedDocumentLoading />}>
      <SharedDocumentPage />
    </Suspense>, errorElement: <main>
      <meta name="robots" content="noindex" />
      <meta name="referrer" content="no-referrer" />
      <SharedDocumentFailure retry={() => window.location.reload()} />
    </main> },
  ]))
  return <QueryClientProvider client={client}><RouterProvider router={router} /></QueryClientProvider>
}
