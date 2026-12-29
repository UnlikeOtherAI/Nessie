import type { NewsletterSocialLink } from '@nessie/schemas'

export type PageRow = { id: number; link: NewsletterSocialLink; invalid?: boolean; refusal?: string }
type PageEdit = { set: PageRow } | { remove: number } | { replace: PageRow[] }

/**
 * Settings replaces the whole list. Apply each finished edit to the last
 * accepted list, in order, so a draft in another row can never delete a link.
 * Row ids follow insertion order and stay local, including for duplicate networks.
 */
export const socialPageWrites = (initial: PageRow[]) => {
  let saved = initial
  let pending = Promise.resolve(true)
  return (edit: PageEdit, write: (links: NewsletterSocialLink[]) => Promise<boolean>) => {
    const apply = async () => {
      let next: PageRow[]
      if ('replace' in edit) next = edit.replace
      else if ('remove' in edit) next = saved.filter(row => row.id !== edit.remove)
      else next = [...saved.filter(row => row.id !== edit.set.id), edit.set].sort((a, b) => a.id - b.id)
      const unchanged = next.length === saved.length && next.every(({ id, link }, i) => {
        const previous = saved[i]
        return previous !== undefined && id === previous.id &&
          link.network === previous.link.network && link.url === previous.link.url
      })
      if (unchanged) return true
      if (!await write(next.map(row => row.link))) return false
      saved = next
      return true
    }
    pending = pending.then(apply, apply)
    return pending
  }
}
