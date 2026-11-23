import {
  applyNewsletterDesignerOperation, findNewsletterBlock, locateNewsletterBlock, newNewsletterBlock,
  NEWSLETTER_BLOCK_TYPES, NEWSLETTER_COLUMN_SIDES, NewsletterEmailDocumentSchema, newsletterBlocks,
  newsletterHtmlToMarkup, newsletterMarkupToHtml, newsletterRichTextAlign, type NewsletterBlock,
  type NewsletterBlockPlaceholders,
  type NewsletterColumnSide, type NewsletterDesignerPlace, type NewsletterEmailDocument,
} from '@nessie/schemas'
import { validateSiteAgentCapabilityInput, type SiteAgentCapabilityDefinition } from '@nessie/site-agent-browser'

import {
  changedProps, editableSettings, newsletterChangeProperties, shownSettings, textAlignOf,
} from './newsletter-agent-settings'

const object = (properties: Record<string, unknown>, required: string[] = []) => ({
  type: 'object', additionalProperties: false, properties, required,
})
const ref = { type: 'string', minLength: 1, maxLength: 80 }
const text = (maxLength: number) => ({ type: 'string', maxLength })
const color = { type: 'string', pattern: '^#[0-9a-fA-F]{6}$' }
/** A style setting a person can set back to "same as the text" or the default, which the agent names `null`. */
const unset = (schema: Record<string, unknown>) => ('enum' in schema
  ? { enum: [...schema.enum as unknown[], null] } : { ...schema, type: [schema.type, 'null'] })
const location = {
  target: ref, placement: { enum: ['before', 'after', 'inside', 'first'] }, side: { enum: [...NEWSLETTER_COLUMN_SIDES] },
}
// Every block's settings, from the builder's own declared table; which belong to which kind the contract decides.
const changes = object(newsletterChangeProperties())
const schemas = {
  inspect: object({}),
  select: object({ observation: ref, block: ref }, ['observation', 'block']),
  edit: object({ observation: ref, block: ref, changes: { ...changes, minProperties: 1 } },
    ['observation', 'block', 'changes']),
  order: object({ observation: ref, block: ref, ...location }, ['observation', 'block', 'placement']),
  insert: object({ observation: ref, type: { enum: [...NEWSLETTER_BLOCK_TYPES] }, ...location },
    ['observation', 'type', 'placement']),
  remove: object({ observation: ref, block: ref }, ['observation', 'block']),
  duplicate: object({ observation: ref, block: ref }, ['observation', 'block']),
  style: object({ observation: ref, changes: { ...object({ accentColor: color, backgroundColor: color,
    textColor: color, cardColor: unset(color), fontFamily: text(120), headingFontFamily: unset(text(120)),
    buttonShape: unset({ enum: ['square', 'rounded', 'pill'] }) }), minProperties: 1 } }, ['observation', 'changes']),
}
/** The blocks that hold others, and so are places an inserted or moved block can go `inside`. */
const HOLDERS = new Set<NewsletterBlock['type']>(['Section', 'Card', 'Columns'])
class Refusal extends Error { constructor(readonly code: string) { super(code) } }
const refuse = (code: string): never => { throw new Refusal(code) }
/** Every string the inventory carries, cut to a length a turn can hold, in a list as much as alone. */
const bytes = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).length
/** A short opaque reference: the outline lists up to the email's 200 blocks within one answer. */
const shortRef = () => crypto.randomUUID().replaceAll('-', '').slice(0, 12)
/** The most an inspection spends on the outline of the whole email. */
const OUTLINE_BYTES = 14_000
const bound = (value: unknown): unknown => (typeof value === 'string' ? value.slice(0, 1200)
  : Array.isArray(value) ? value.map(bound)
    : value && typeof value === 'object'
      ? Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, bound(entry)])) : value)

export type NewsletterVisibleBlock = { id: string; geometry: string }
export type NewsletterAgentAction = 'edit' | 'drag' | 'delete' | 'insert' | 'duplicate'
export type NewsletterAgentOwner = {
  available: () => boolean
  canEdit: () => boolean
  editing: () => boolean
  read: () => NewsletterEmailDocument
  visible: () => NewsletterVisibleBlock[]
  selected: () => string | null
  /** Selects a block, scrolling it into the preview, as choosing it in the Outline does. */
  select: (id: string | null) => boolean | Promise<boolean>
  permitted: (action: NewsletterAgentAction, block?: NewsletterBlock) => boolean
  apply: (document: NewsletterEmailDocument) => void | Promise<void>
  /** What the selected block's Duplicate button does; false when the builder could not. */
  duplicate: (id: string) => boolean | Promise<boolean>
  placeholders: NewsletterBlockPlaceholders
  saveState: () => string
}
/** `blocks`: every outlined block's ref, to its id; `visible`: the ids whose settings the inspection read. */
type Observation = { id: string; version: string; blocks: Map<string, string>; visible: Set<string> }

/**
 * Only explicitly published preview blocks are read; the rest of the email is
 * an outline of kinds and places, as the builder's Outline shows it, so a
 * block anywhere can be selected — which scrolls it into the preview — and
 * then read. References are opaque and last one observation.
 */
export const createNewsletterSiteAgentCapabilities = (owner: NewsletterAgentOwner): SiteAgentCapabilityDefinition[] => {
  let observed: Observation | null = null
  const version = () => JSON.stringify([owner.read(), owner.selected(), owner.visible(), owner.saveState()])
  const ready = (write = false) => {
    if (!owner.available()) refuse('newsletter_unavailable')
    if (owner.editing()) refuse('newsletter_edit_in_progress')
    if (write && !owner.canEdit()) refuse('newsletter_read_only')
  }
  const lease = (input: Record<string, unknown>) => {
    if (!observed || input.observation !== observed.id || observed.version !== version()) {
      refuse('newsletter_observation_expired')
    }
    return observed!
  }
  /** An observed block; `read` asks for one whose settings the inspection read, not only outlined. */
  const blockOf = (input: Record<string, unknown>, key = 'block', read = true) => {
    const observation = lease(input)
    const id = observation.blocks.get(String(input[key]))
    const block = id ? findNewsletterBlock(owner.read(), id) : null
    if (!block || (read && !observation.visible.has(id!))) {
      refuse(block ? 'newsletter_select_to_read_first' : 'newsletter_block_not_observed')
    }
    return block!
  }
  /** A block carrying others is moved or removed only when the outline named every one of them. */
  const complete = (input: Record<string, unknown>, block: NewsletterBlock) => {
    const known = new Set(lease(input).blocks.values())
    if (newsletterBlocks({ ...owner.read(), content: [block] }).some((entry) => !known.has(entry.props.id))) {
      refuse('newsletter_children_not_observed')
    }
  }
  const selected = (block: NewsletterBlock) => {
    if (owner.selected() !== block.props.id) refuse('newsletter_select_block_first')
  }
  const permitted = (action: NewsletterAgentAction, block?: NewsletterBlock) => {
    if (!owner.permitted(action, block)) refuse('newsletter_operation_not_permitted')
  }
  const place = (input: Record<string, unknown>): NewsletterDesignerPlace => {
    if (input.placement === 'first') {
      if (input.target || input.side || owner.read().content.length) refuse('newsletter_visible_target_required')
      return { at: 'end' }
    }
    const target = blockOf(input, 'target', false)
    if (input.placement !== 'inside') {
      if (input.side) refuse('newsletter_invalid_destination')
      return input.placement === 'before' ? { before: target.props.id } : { after: target.props.id }
    }
    if (!HOLDERS.has(target.type)) refuse('newsletter_invalid_destination')
    if (target.type !== 'Columns' && input.side) refuse('newsletter_invalid_destination')
    return { into: { block: target.props.id, ...(input.side ? { side: input.side as NewsletterColumnSide } : {}) } }
  }
  const apply = async (operation: Parameters<typeof applyNewsletterDesignerOperation>[1]) => {
    const result = applyNewsletterDesignerOperation({ document: owner.read(), subject: '', previewText: '' }, operation)
    if (!result.ok || !NewsletterEmailDocumentSchema.safeParse(result.state.document).success) {
      refuse('newsletter_invalid_change')
    }
    observed = null
    await owner.apply(result.ok ? result.state.document : owner.read())
    return { status: 'applied_locally', persisted: false }
  }
  const definition = (name: keyof typeof schemas, description: string, write: boolean,
    execute: (input: Record<string, unknown>) => unknown): SiteAgentCapabilityDefinition => ({
    name: `newsletter_${name}`, description, inputSchema: schemas[name],
    annotations: { readOnlyHint: !write, untrustedContentHint: true, consequentialHint: write },
    execute: async (input, { signal }) => {
      try {
        if (signal.aborted) refuse('newsletter_cancelled')
        if (!validateSiteAgentCapabilityInput(schemas[name], input)) refuse('newsletter_invalid_arguments')
        ready(write)
        if (name !== 'inspect') lease(input)
        return await execute(input)
      } catch (error) {
        if (error instanceof Refusal) return { status: 'refused', reason: error.code }
        throw error
      }
    },
  })
  return [
    definition('inspect', 'Inspect the open email: the settings of the blocks the preview shows in full (or that fill '
      + 'it), and an outline of every block\'s kind and place. To read an outlined block, select it: that scrolls it '
      + 'into view. References expire when the email, selection or preview changes. Pictures use the picker.', false,
    () => {
      const document = owner.read()
      const blocks = new Map<string, string>()
      const refOf = new Map<string, string>()
      const all = newsletterBlocks(document)
      for (const block of all) {
        const ref = shortRef()
        blocks.set(ref, block.props.id)
        refOf.set(block.props.id, ref)
      }
      const visible = new Set<string>()
      let budget = 10_000
      const inventory = owner.visible().slice(0, 40).flatMap(({ id }) => {
        const block = findNewsletterBlock(document, id)
        if (!block) return []
        const props = shownSettings(block)
        if (block.type === 'Text') props.markup = newsletterHtmlToMarkup(block.props.html)
        const bounded = bound(props) as Record<string, unknown>
        const cost = bytes(bounded)
        if (cost > budget) return []
        budget -= cost
        visible.add(id)
        return [{ ref: refOf.get(id)!, type: block.type, selected: owner.selected() === id, props: bounded,
          editableFields: editableSettings(block.type),
          truncated: JSON.stringify(props) !== JSON.stringify(bounded) }]
      })
      const placeOf = (id: string) => {
        const at = locateNewsletterBlock(document, id)!
        return { index: at.index, container: at.slot.container,
          parent: 'id' in at.slot ? refOf.get(at.slot.id) ?? null : null,
          ...(at.slot.container === 'column' ? { side: at.slot.side } : {}) }
      }
      let outlineBudget = OUTLINE_BYTES
      const outline = all.flatMap((block) => {
        const read = visible.has(block.props.id)
        const entry = { ref: refOf.get(block.props.id)!, type: block.type, ...placeOf(block.props.id),
          ...(read ? { read } : {}) }
        const cost = bytes(entry)
        // A block whose settings were read is always outlined; past the budget, others are left out.
        if (!read && cost > outlineBudget) return []
        outlineBudget -= cost
        return [entry]
      })
      // What the outline could not list is no reference at all.
      const listed = new Set(outline.map((entry) => entry.ref))
      for (const ref of [...blocks.keys()]) if (!listed.has(ref)) blocks.delete(ref)
      const withLocations = inventory.map((entry) => ({ ...entry, location: placeOf(blocks.get(entry.ref)!) }))
      observed = { id: crypto.randomUUID(), version: version(), blocks, visible }
      return { observation: observed.id, blocks: withLocations, outline, canEdit: owner.canEdit(),
        saveState: owner.saveState(), style: document.root.props, empty: document.content.length === 0,
        truncated: owner.visible().length > inventory.length, outlineTruncated: outline.length < all.length }
    }),
    definition('select', 'Select an observed or outlined block, as the Outline does: it scrolls into the preview, '
      + 'and the next inspection reads it.', false, async (input) => {
      const block = blockOf(input, 'block', false)
      if (!await owner.select(block.props.id)) refuse('newsletter_block_unavailable')
      observed = null
      return { status: 'selected' }
    }),
    definition('edit', 'Edit the selected read block\'s editableFields. Text takes markup (**bold**, *italic*, '
      + '__underline__, ~~struck~~, [link](address), lists) and align. Each list item is read with an item handle: '
      + 'give it to keep that item, with its picture and link, wherever you place it; an entry without one is a new '
      + 'item; leave one out to remove it. Raw HTML, pictures and held children are unavailable; autosave persists.',
    true, (input) => {
      const block = blockOf(input)
      selected(block)
      permitted('edit', block)
      const changes = input.changes as Record<string, unknown>
      const allowed = new Set(editableSettings(block.type))
      if (Object.keys(changes).some((key) => !allowed.has(key))) refuse('newsletter_invalid_change')
      if (block.type === 'Columns' && changes.layout !== undefined) complete(input, block)
      const { markup, align, ...rest } = changes
      const props = changedProps(block, block.type === 'Text' ? rest : changes)
      if (!props) refuse('newsletter_unknown_list_item')
      if (block.type === 'Text' && (markup !== undefined || align !== undefined)) {
        const at = align === undefined ? newsletterRichTextAlign(block.props.html) ?? 'left' : textAlignOf(align)
        if (!at) refuse('newsletter_invalid_change')
        props!.html = newsletterMarkupToHtml(typeof markup === 'string' ? markup
          : newsletterHtmlToMarkup(block.props.html), at!)
      }
      return apply({ op: 'update', id: block.props.id, props: props! })
    }),
    definition('order', 'Move the selected read block before, after or inside an observed or outlined block.', true,
      (input) => {
      const block = blockOf(input)
      selected(block)
      permitted('drag', block)
      complete(input, block)
      const destination = place(input)
      const targetId = 'into' in destination ? destination.into.block
        : 'before' in destination ? destination.before : 'after' in destination ? destination.after : null
      if (targetId && newsletterBlocks({ ...owner.read(), content: [block] })
        .some((entry) => entry.props.id === targetId)) refuse('newsletter_invalid_destination')
      return apply({ op: 'move', id: block.props.id, place: destination })
    }),
    definition('insert', 'Insert a new block beside or inside an observed or outlined block. Use first only for an '
      + 'empty email. The builder assigns its ID and default text.', true, (input) => {
      permitted('insert')
      const destination = place(input)
      const block = newNewsletterBlock(input.type as NewsletterBlock['type'], owner.placeholders)
      permitted('insert', block)
      return apply({ op: 'insert', block, place: destination })
    }),
    definition('remove', 'Remove the selected read block, and the blocks it holds.', true, (input) => {
      const block = blockOf(input)
      selected(block)
      permitted('delete', block)
      complete(input, block)
      return apply({ op: 'remove', id: block.props.id })
    }),
    definition('duplicate', 'Duplicate the selected read block, and the blocks it holds, as its Duplicate button '
      + 'does: the copy goes after it and is selected.', true, async (input) => {
      const block = blockOf(input)
      selected(block)
      permitted('duplicate', block)
      observed = null
      if (!await owner.duplicate(block.props.id)) refuse('newsletter_block_unavailable')
      return { status: 'applied_locally', persisted: false }
    }),
    definition('style', 'Edit the open email style through the builder. Fonts must belong to its font catalogue; '
      + 'the normal autosave owns persistence.', true, (input) => {
      permitted('edit')
      return apply({ op: 'style', style: input.changes as Partial<NewsletterEmailDocument['root']['props']> })
    }),
  ]
}
