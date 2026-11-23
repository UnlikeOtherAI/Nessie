/**
 * Runs a command of the desktop shell. Tauri's bridge loads on the first call,
 * so a browser tab, which has no shell to call, never downloads it
 * (docs/standards/admin/first-load.md). Callers check `isDesktopApp()` first,
 * as they did before reaching for `invoke`.
 */
export const invokeDesktop = async <Result>(command: string, args?: Record<string, unknown>): Promise<Result> => {
  const { invoke } = await import('@tauri-apps/api/core')
  return invoke<Result>(command, args)
}
