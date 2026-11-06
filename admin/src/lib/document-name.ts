/** Wireframe packages keep their editable title; the file suffix is presentation. */
export const documentDisplayName = (title: string, kind?: string): string =>
  kind === 'package' ? `${title.replace(/(?:\.wf)?(?:\.zip)?$/iu, '')}.wf` : title
