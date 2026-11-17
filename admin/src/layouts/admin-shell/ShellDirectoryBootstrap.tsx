import type { QueryClient } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { ShellReadsProvider } from '../../facades/realtime/shell-reads'

export const ShellDirectoryBootstrap = ({ children, sessionClient }: {
  children: ReactNode; sessionClient: QueryClient
}) =>
  <ShellReadsProvider sessionClient={sessionClient}>{children}</ShellReadsProvider>
