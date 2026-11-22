/** Public capability URLs have no selected-team path segment. */
export const isSharedDocumentLocation = (pathname: string): boolean => /^\/shared\/[A-Za-z0-9_-]{43}\/?$/.test(pathname)
