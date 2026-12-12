export { runRefreshCredentialSweep } from '../sections/identity/index.js'

/** All maintenance sweeps now live inside their owning API sections. */
export const startApiMaintenance = (): (() => void) => () => {}
