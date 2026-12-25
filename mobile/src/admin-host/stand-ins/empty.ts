/** A stylesheet, or a desktop package that is only loaded inside the desktop app. */
export {}

/** Three shared files import this by name. Each asks first whether it runs in the desktop app. */
export const invoke = (command: string): Promise<never> =>
  Promise.reject(new Error(`${command} exists only in the desktop app`))
