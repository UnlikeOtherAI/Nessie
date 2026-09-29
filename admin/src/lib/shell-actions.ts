export type CreateChannelTarget = {
  projectName?: string
  projectId?: string
  scope?: 'standalone'
  teamId?: string
}
// The shell actions a routed or seeded page may call — named for what it is
// now, not for the `useOutletContext` mechanism it replaced (the shell
// renders a captured route element, not a live `<Outlet>`; see
// `AdminShellLayout.tsx`'s own `useOutlet()`).
export type ShellActions = {
  onCreateAgent: () => void
  onCreateChannel: (target?: CreateChannelTarget) => void
  onSelectAgent: (agentId: string) => void
}
