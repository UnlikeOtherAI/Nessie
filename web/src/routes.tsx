// The site's routes.
//
// `web/public` is served by nginx with `try_files $uri $uri/ /index.html`
// (infrastructure/docker/web-nginx.conf), so a deep link to a documentation
// page is served the bundle and resolved here — no server change was needed to
// add pages, and none is needed to add more.
import { Component, type PropsWithChildren } from 'react'
import { BrowserRouter, Route, Routes } from 'react-router-dom'

import { App } from './App'
import { LandingTeamsProvider } from './signed-in-teams/use-landing-teams'
import { NotFound } from './pages/not-found'
import { pages } from './pages/registry'
import { PageShell, ScrollToTop } from './pages/shell'

// Where the signed-in team list is read from. Production builds take the
// default; a local run points it at its own API.
const apiOrigin = import.meta.env.VITE_NESSIE_API_ORIGIN ?? 'https://api.nessie.works'

class SiteErrorBoundary extends Component<PropsWithChildren, { failed: boolean }> {
  state = { failed: false }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  render() {
    if (!this.state.failed) return this.props.children
    return (
      <main className="n-page">
        <div className="n-page-inner">
          <article className="n-prose">
            <h1>Something went wrong</h1>
            <button className="n-btn" type="button" onClick={() => window.location.reload()}>Reload</button>
          </article>
        </div>
      </main>
    )
  }
}

export const SiteRoutes = () => (
  <SiteErrorBoundary>
    <SiteContent />
  </SiteErrorBoundary>
)

const SiteContent = () => (
  <LandingTeamsProvider apiOrigin={apiOrigin}>
    <BrowserRouter>
      <ScrollToTop />
      <Routes>
        <Route element={<App />} path="/" />
        {pages.map((page) => (
          <Route element={<PageShell page={page} />} key={page.path} path={page.path} />
        ))}
        <Route element={<NotFound />} path="*" />
      </Routes>
    </BrowserRouter>
  </LandingTeamsProvider>
)
