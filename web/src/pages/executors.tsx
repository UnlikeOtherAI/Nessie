// Remote executors. The prose is the `executors` catalog and the sections
// live in `executor-sections/`; the title, lede, route, sidebar entry and
// menu entry all come from `registry.ts`.
//
// Every claim here is checked against the repository it documents:
// docs/executor-protocol/overview.md and
// docs/executor-protocol/sandbox-forced-egress-and-credentials.md for the
// protocol and the sandbox, packages/schemas/src/executor{,-platform}.ts for
// the operation, scope and platform vocabulary, api/prisma/schema.prisma and
// api/src/routes/executor* for the control plane, executor/packaging and
// docs/running-the-apps/* for the install steps, and
// admin/src/pages/ComputersPage.tsx for what a person actually sees. Where the
// repository does not yet answer a question a reader would reasonably ask, the
// page says so in a dashed gap rather than filling it in.
import { ExecutorMechanism } from './executor-sections/mechanism'
import { ExecutorOperating } from './executor-sections/operating'
import { ExecutorOverview } from './executor-sections/overview'
import { ExecutorSecurity } from './executor-sections/security'
import { FactoryLink } from './factory-link'

export const ExecutorsPage = () => (
  <>
    <ExecutorOverview />
    <ExecutorMechanism />
    <ExecutorSecurity />
    <ExecutorOperating />
    <FactoryLink />
  </>
)
