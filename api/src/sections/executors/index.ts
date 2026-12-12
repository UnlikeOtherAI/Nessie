import { registerBrowserCloudRoutes } from '../../routes/browser-cloud.js'
import { registerBrowserCookieImportRoutes } from '../../routes/browser-cookie-imports.js'
import { registerDevRoutes } from '../../routes/dev.js'
import { registerExecutionEnvironmentRoutes } from '../../routes/execution-environments.js'
import { registerExecutorFolderSyncRoutes } from '../../routes/executor-folder-sync.js'
import { registerExecutorRoutes } from '../../routes/executors.js'
import { registerGitHubCiRoutes } from '../../routes/github-ci.js'
import { createT3SessionGatewayIngress, registerT3SessionGateway } from '../../services/t3-session-gateway/index.js'
import type { FastifyInstance } from 'fastify'
import type { SectionContext } from '../context.js'

type Context = Pick<SectionContext, 'deps' | 'spreadsheetContext' | 'dashboardCredentials'>

export function registerSection(app: FastifyInstance, context: Context): void {
  const { deps, spreadsheetContext, dashboardCredentials } = context
  registerExecutionEnvironmentRoutes(app, deps)
  registerExecutorRoutes(app, deps, spreadsheetContext)
  registerT3SessionGateway(app, createT3SessionGatewayIngress(deps))
  registerExecutorFolderSyncRoutes(app, deps)
  registerBrowserCookieImportRoutes(app, deps)
  registerGitHubCiRoutes(app, deps)
  registerBrowserCloudRoutes(app, { ...deps, dashboardCredentials })
  registerDevRoutes(app, deps)
}
