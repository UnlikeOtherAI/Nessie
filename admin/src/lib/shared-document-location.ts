/** Public capability URLs have no selected-team path segment. */
export const isSharedDocumentLocation = (pathname: string): boolean => /^\/shared\/[^/]+\/?$/.test(pathname)
