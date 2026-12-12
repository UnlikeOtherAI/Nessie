import { useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronDown, Check, Folder } from 'lucide-react'
import type { ProjectRecord } from '@nessie/schemas'
import { Dialog } from '../../../components/shared/Dialog'
import { Popover } from '../../../components/overlays/Popover'
import { Input } from '../../../components/shared/FormControls'
import { ProjectAvatar } from '../../../components/shared/ProjectAvatar'
import { useAuthSession } from '../../../providers/AuthSessionProvider'

export const ProjectShortcutDialog = ({ projects, onAdd, onClose }: {
  projects: ProjectRecord[]; onAdd: (id: string) => void; onClose: () => void
}) => {
  const { t } = useTranslation('settings')
  const { token } = useAuthSession()
  const [selected, setSelected] = useState('')
  const [open, setOpen] = useState(false)
  const [search, setSearch] = useState('')
  const [highlight, setHighlight] = useState(0)
  const trigger = useRef<HTMLButtonElement>(null)
  const listId = useId()
  const options = projects.filter(project => project.name.toLocaleLowerCase().includes(search.toLocaleLowerCase()))
  const chosen = projects.find(project => project.id === selected)
  return <Dialog open onClose={onClose} title={t('appearance.sections.addProject')}
    footer={<button className="admin-button admin-button-primary" disabled={!selected} onClick={() => onAdd(selected)} type="button">
      {t('appearance.sections.addShortcut')}
    </button>}>
    <button aria-controls={listId} aria-expanded={open} aria-haspopup="listbox"
      className="admin-input flex w-full items-center gap-3 text-left" onClick={() => setOpen(!open)} ref={trigger} type="button">
      {chosen ? <ProjectAvatar {...chosen} size={20} token={token} /> : <Folder aria-hidden="true" size={20} />}
      <span className="flex-1 truncate">{projects.find(project => project.id === selected)?.name ?? t('appearance.sections.chooseProject')}</span>
      <ChevronDown aria-hidden="true" size={18} />
    </button>
    <Popover anchorRef={trigger} className="overflow-hidden rounded-lg border border-[color:var(--sep)] bg-[color:var(--panel)] shadow-lg"
      label={t('appearance.sections.chooseProject')} matchAnchorWidth onClose={() => setOpen(false)} open={open} role="dialog">
      <div className="p-2">
        <Input aria-activedescendant={options[highlight] ? `${listId}-${highlight}` : undefined} aria-controls={listId}
          aria-expanded aria-autocomplete="list" aria-label={t('appearance.sections.searchProjects')} autoFocus role="combobox"
          onChange={event => { setSearch(event.target.value); setHighlight(0) }} value={search}
          onKeyDown={event => {
            if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
              event.preventDefault()
              setHighlight(index => Math.max(0, Math.min(options.length - 1, index + (event.key === 'ArrowDown' ? 1 : -1))))
            }
            if (event.key === 'Enter' && options[highlight]) {
              event.preventDefault(); setSelected(options[highlight].id); setOpen(false)
            }
          }} placeholder={t('appearance.sections.searchProjects')} />
      </div>
      <div aria-label={t('appearance.sections.chooseProject')} className="max-h-64 overflow-y-auto p-1" id={listId} role="listbox">
        {options.map((project, index) => <button aria-selected={selected === project.id}
          className={`flex min-h-11 w-full items-center gap-3 rounded px-3 text-left text-sm ${highlight === index ? 'bg-[color:var(--main-hover)]' : ''}`}
          id={`${listId}-${index}`} key={project.id} onClick={() => { setSelected(project.id); setOpen(false) }}
          onMouseEnter={() => setHighlight(index)} role="option" type="button">
          <ProjectAvatar {...project} size={20} token={token} /><span className="min-w-0 flex-1 truncate">{project.name}</span>
          {selected === project.id ? <Check aria-hidden="true" size={18} /> : null}
        </button>)}
        {options.length === 0 ? <p className="p-3 text-sm text-[color:var(--tx3)]">{t('appearance.sections.noProjects')}</p> : null}
      </div>
    </Popover>
  </Dialog>
}
