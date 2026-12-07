/** A sibling shares its folder, so its address differs from this one in the last segment only. */
export const siblingDocumentPath = (pathname: string, packageId: string, siblingId: string): string | undefined => {
  const suffix = `/${encodeURIComponent(packageId)}`
  return pathname.endsWith(suffix) ? `${pathname.slice(0, -suffix.length)}/${encodeURIComponent(siblingId)}` : undefined
}
