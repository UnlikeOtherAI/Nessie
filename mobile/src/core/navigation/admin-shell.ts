/** One transient message shown in the shell toast. */
export type ShellNotice = {
  title: string
  body: string
  actionLabel?: string
  open?: () => void
}

/** What services and the core call to show a notice. */
export type NoticeShell = {
  notice(notice: ShellNotice): void
}
