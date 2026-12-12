type Term = { effectiveOn: Date; departmentId: string | null; currency: string; timeRates: unknown[] }
type Period = { startOn: Date; endOn: Date; employerId: string | null; currency: string }

/** Terms arrive newest first. Include the term active at the start and each change during the period. */
export function periodTimeTerms<T extends Term>(
  employee: { employerId: string | null; terms: T[] }, period: Period,
  departments: readonly string[] | null, hourlyOnly: boolean,
) {
  if (!period.employerId || employee.employerId !== period.employerId) return []
  const terms = employee.terms.filter(term => term.effectiveOn <= period.endOn)
  return terms.flatMap((term, index) => {
    const until = terms[index - 1]?.effectiveOn ?? null
    if ((until && until <= period.startOn) || term.currency !== period.currency ||
      (departments !== null && (term.departmentId === null || !departments.includes(term.departmentId))) ||
      (hourlyOnly && !term.timeRates.length)) return []
    return [{ ...term, until }]
  })
}

export function includesTimeDay(terms: { id: string; effectiveOn: Date; until: Date | null }[],
  day: { termId: string; workedOn: Date }) {
  return terms.some(t => t.id === day.termId && t.effectiveOn <= day.workedOn && (!t.until || day.workedOn < t.until))
}
