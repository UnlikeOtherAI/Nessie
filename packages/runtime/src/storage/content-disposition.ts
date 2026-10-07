/** One header for proxied bytes and signed object-store responses. */
export const fileContentDisposition = (
  disposition: 'attachment' | 'inline',
  filename: string,
): string => {
  const clean = filename.replace(/[\r\n]/g, '')
  const ascii = clean.replace(/[^\u0020-\u007e]|["\\]/g, '_')
  const encoded = encodeURIComponent(clean).replace(
    /['()*]/g, (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`,
  )
  return `${disposition}; filename="${ascii}"; filename*=UTF-8''${encoded}`
}
