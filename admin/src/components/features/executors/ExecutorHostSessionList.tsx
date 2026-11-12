import type { ReactNode } from 'react'
import { PageBody } from '../../shared/PageBody'
import { ExecutorSessionCatalog } from './ExecutorSessionCatalog'

/** One entitled catalog reused by every session-list host. */
export const ExecutorHostSessionList = ({ children, executorId, home = 'admin' }: {
  children?: ReactNode; executorId?: string; home?: 'admin' | 'dev'
}) => <PageBody className="gap-6">
  {children}
  <ExecutorSessionCatalog executorId={executorId} home={home} />
</PageBody>
