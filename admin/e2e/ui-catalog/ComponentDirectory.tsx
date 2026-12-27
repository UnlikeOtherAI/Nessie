import { useState } from 'react'
import entries from 'virtual:admin-component-index'
import { Input } from '../../src/components/shared/FormControls'
import { FormField } from '../../src/components/shared/FormField'
import { PaginationFooter } from '../../src/components/shared/PaginationFooter'

export const sourceRoot = 'https://github.com/UnlikeOtherAI/Nessie/blob/main/admin/src/'

export const ComponentDirectory = () => {
  const [query, setQuery] = useState('')
  const [page, setPage] = useState(0)
  const [size, setSize] = useState(25)
  const term = query.trim().toLowerCase()
  const matches = entries.filter(({ name, file }) => (name + ' ' + file).toLowerCase().includes(term))
  const pageCount = Math.ceil(matches.length / size)
  return <section className="grid gap-3" data-family="directory">
    <FormField label="Find a component by name or source path">
      <Input type="search" value={query} onChange={(event) => { setQuery(event.target.value); setPage(0) }} />
    </FormField>
    <p role="status">{matches.length} component {matches.length === 1 ? 'definition' : 'definitions'}</p>
    <ul className="divide-y divide-[color:var(--sep)]">
      {matches.slice(page * size, (page + 1) * size).map(({ file, line, name }) => (
        <li key={file + ':' + line} className="py-2">
          <a className="underline" href={`${sourceRoot}${file}#L${line}`}>{name}</a>
          <div className="break-all text-sm text-[color:var(--tx3)]">{file}</div>
        </li>
      ))}
    </ul>
    <PaginationFooter page={page} pageSize={size} pageCount={pageCount}
      canPrevious={page > 0} canNext={page + 1 < pageCount}
      label={`${matches.length} definitions`} onPageChange={setPage} onPageSizeChange={(next) => { setSize(next); setPage(0) }} />
  </section>
}
