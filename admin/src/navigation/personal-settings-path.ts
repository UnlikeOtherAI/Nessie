/** The same personal pages have an Admin doorway and an account-menu doorway. */
export const personalSettingsPath = (path: string, contextPath: string): string =>
  contextPath.startsWith('/admin/personal/') && path.startsWith('/settings/')
    ? '/admin/personal/' + path.slice('/settings/'.length)
    : path
