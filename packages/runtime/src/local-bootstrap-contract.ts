export type LocalBootstrapState = Readonly<{ token: string; expiresAt: Date }>

/** The opaque setup token is internal to local startup; public /me returns only availability. */
export type LocalBootstrapControl = Readonly<{ resolveState(): Promise<LocalBootstrapState | null> }>
