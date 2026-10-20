const refuse = (code) => { throw Object.assign(new Error(code), { code }) }

/** Exact displayed record identity, never a name-only or origin-prefix match. */
export const uniqueInstallationIndex = (rows, name, origin) => {
  const matches = []
  rows.forEach((row, index) => {
    if (typeof row.name !== 'string' || !row.name || typeof row.origin !== 'string' || !row.origin) {
      refuse('INSTALLATION_TABLE_INVALID')
    }
    if (row.name === name && row.origin === origin) matches.push(index)
  })
  if (matches.length > 1) refuse('AMBIGUOUS_INSTALLATION')
  return matches[0] ?? null
}

/** Read the actual DataTable value text beside its responsive heading span. */
export const findInstallationRow = async (table, { name, origin, nameHeader, originHeader }) => {
  const headers = (await table.locator('thead > tr > th').allTextContents()).map((text) => text.trim())
  const column = (label) => {
    const matches = headers.flatMap((text, index) => (typeof label === 'string' ? text === label : label.test(text))
      ? [index] : [])
    if (matches.length !== 1) refuse('INSTALLATION_TABLE_INVALID')
    return matches[0]
  }
  const columns = [column(nameHeader), column(originHeader)]
  const rows = table.locator('tbody > tr')
  const values = []
  for (const row of await rows.all()) {
    const cells = row.locator(':scope > td')
    const value = []
    for (const index of columns) {
      const cell = cells.nth(index)
      if (!await cell.isVisible()) refuse('INSTALLATION_TABLE_INVALID')
      // These two owning columns render plain strings. A markup change must
      // fail closed instead of being mistaken for an absent installation.
      value.push(await cell.evaluate((element) => [...element.childNodes]
        .filter((node) => node.nodeType === Node.TEXT_NODE).map((node) => node.textContent).join('').trim()))
    }
    values.push({ name: value[0], origin: value[1] })
  }
  const index = uniqueInstallationIndex(values, name, origin)
  return index === null ? null : rows.nth(index)
}
