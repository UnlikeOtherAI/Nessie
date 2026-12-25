/** One type role: how big its letters and its lines are, and how heavy. */
export type TypeRole = {
  fontSize: number
  lineHeight: number
  fontWeight: '400' | '600' | '700'
  fontFamily?: string
}

/** The type roles at the person's own text size. The device's size comes on top, from React Native itself. */
export function scaleType<Name extends string>(
  type: Readonly<Record<Name, TypeRole>>, scale: number,
): Readonly<Record<Name, TypeRole>> {
  if (scale === 1) return type
  const roles = Object.entries<TypeRole>(type).map(([name, role]) =>
    [name, { ...role, fontSize: role.fontSize * scale, lineHeight: role.lineHeight * scale }])
  return Object.fromEntries(roles) as Record<Name, TypeRole>
}
