/** An insertion marker in the root track, without moving its collision targets. */
export const KanbanRootDropIndicator = ({ columnId, edge, dense }: {
  columnId: string
  edge: 'before' | 'after' | 'empty'
  dense: boolean
}) => (
  <div
    aria-hidden="true"
    data-kanban-root-drop={columnId}
    className={edge === 'empty'
      ? 'pointer-events-none h-11 shrink-0 rounded-lg border-2 border-dashed border-[color:var(--accent)] bg-[color:var(--overlay-weak)]'
      : [
        'pointer-events-none absolute inset-x-0 z-10 h-1 rounded-full bg-[color:var(--accent)]',
        edge === 'before' ? dense ? '-top-1' : '-top-1.5' : dense ? '-bottom-1' : '-bottom-1.5',
      ].join(' ')}
  >
    {edge !== 'empty' ? <>
      <span className="absolute -left-0.5 -top-0.5 h-2 w-2 rounded-full bg-[color:var(--accent)]" />
      <span className="absolute -right-0.5 -top-0.5 h-2 w-2 rounded-full bg-[color:var(--accent)]" />
    </> : null}
  </div>
)
