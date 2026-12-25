import { WireframeAuthoringContextSchema } from '@nessie/schemas'
import { Icon } from '../../primitives/icons'
import { Pill } from '../../primitives/Pill'

/**
 * Over a message to the designer: the part of the page “this” meant in it, and
 * the pictures that came with it. The message box said so before it was sent.
 */
export const DesignSubjectNote = ({ metadata }: { metadata: Record<string, unknown> | undefined }) => {
  if (!metadata?.wireframeContext) return null
  const context = WireframeAuthoringContextSchema.safeParse(metadata.wireframeContext)
  if (!context.success) return null
  const { pictures = [], target } = context.data
  if (!target && pictures.length === 0) return null
  const subjects = [
    ...(target ? [{ icon: 'pointer' as const, label: target.label }] : []),
    ...pictures.map((label) => ({ icon: 'image' as const, label })),
  ]
  return <div className="mb-1 flex flex-wrap gap-1" data-testid="design-subject-note">
    {subjects.map(({ icon, label }) => (
      <Pill className="max-w-full gap-1" key={`${icon}:${label}`} size="sm" title={label} tone="outline" uppercase={false}>
        <Icon name={icon} size="xs" />
        <span className="min-w-0 truncate">{label}</span>
      </Pill>
    ))}
  </div>
}
