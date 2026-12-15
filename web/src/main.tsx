import './lib/install-error-reporting'
import React from 'react'
import ReactDOM from 'react-dom/client'
import '@fontsource-variable/geist'
import '@nessie/sign-in-surface/tokens.css'
import '@nessie/sign-in-surface/styles.css'
import { reportWebFault } from './lib/error-reporting'
import { SiteRoutes } from './routes'
import './styles.css'

ReactDOM.createRoot(document.getElementById('root')!, {
  onUncaughtError: (error) => reportWebFault(error, 'react'),
  onCaughtError: (error) => reportWebFault(error, 'react-caught'),
  onRecoverableError: (error) => reportWebFault(error, 'react-recoverable'),
}).render(
  <React.StrictMode>
    <SiteRoutes />
  </React.StrictMode>,
)
