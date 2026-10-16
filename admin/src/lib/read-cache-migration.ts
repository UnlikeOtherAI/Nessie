/** Remove identity-bearing v1 snapshots without touching drafts or preferences. */
export const retireIdentityReadSnapshots = (storage: Pick<Storage, 'length' | 'key' | 'removeItem'>): void => {
  const obsolete: string[] = []
  for (let i = 0; i < storage.length; i += 1) {
    const key = storage.key(i)
    if (key === 'nessie.read-cache.v1'
      || (key?.startsWith('nessie.content.v1:') && key.endsWith(':nessie.read-cache.v1'))) obsolete.push(key)
  }
  for (const key of obsolete) storage.removeItem(key)
}
