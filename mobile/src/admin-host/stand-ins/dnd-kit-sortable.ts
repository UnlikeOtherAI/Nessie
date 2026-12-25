/** The one function of the drag library that a hook uses. The rest needs pointer events and elements. */
export const arrayMove = <Item>(list: readonly Item[], from: number, to: number): Item[] => {
  const moved = [...list]
  const [item] = moved.splice(from < 0 ? moved.length + from : from, 1)
  if (item !== undefined) moved.splice(to < 0 ? moved.length + to + 1 : to, 0, item)
  return moved
}
