/**
 * The sections an installed native shell can draw as tabs. A shell refuses the
 * whole `nessie:navigation-tabs` list when one entry names a section it was
 * built without (`mobile/src/lib/navigation-tabs.ts`), so a section added
 * after that build — Tables — would cost the person their whole saved tab
 * order. Each shell declares the sections it knows in `screenSections`; an
 * entry outside them stays in the web More menu. A shell that declares none
 * predates the list and receives it unchanged, as before.
 */
export const nativeTabsForShell = <T extends { id: string; section?: string }>(
  items: readonly T[], supportedSections: readonly string[] | undefined,
): T[] => supportedSections
  ? items.filter((item) => supportedSections.includes(item.section ?? item.id))
  : [...items]
