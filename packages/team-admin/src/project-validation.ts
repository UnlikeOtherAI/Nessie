export class ProjectValidationError extends Error {}

export const requireStructureName = (value: string | undefined, what: string): string => {
  const name = value?.trim()
  if (!name || name.length > 200) throw new ProjectValidationError(`${what} name must contain 1 to 200 characters`)
  return name
}
