export const nowOf = (deps: { now?: () => Date }): Date => deps.now?.() ?? new Date()
