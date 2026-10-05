import React from 'react'
import ReactDOM from 'react-dom/client'
import '@fontsource-variable/geist'
import '@nessie/sign-in-surface/tokens.css'
import '@nessie/sign-in-surface/styles.css'
import '@nessie/sign-in-surface/story.css'
import { SiteRoutes } from './routes'
import './styles.css'

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <SiteRoutes />
  </React.StrictMode>,
)
