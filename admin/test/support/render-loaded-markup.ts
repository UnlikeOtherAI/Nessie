import type { ReactNode } from 'react'
import { prerender } from 'react-dom/static'

/**
 * Static markup of a tree once every part that loads on demand has arrived
 * (docs/standards/admin/first-load.md). `renderToStaticMarkup` cannot wait, so
 * for a lazy part it prints the placeholder that holds its place, not the part.
 */
export const renderLoadedMarkup = async (node: ReactNode): Promise<string> => {
  const { prelude } = await prerender(node)
  return new Response(prelude).text()
}
