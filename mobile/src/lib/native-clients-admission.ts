type Destination = { key: string; address: string; generation: string; kind: string }
type Grant = { owner: string; routeKey?: string; generation: string; path: string; revision?: number }

/** One document epoch. Only the latest ledger publication can issue or renew an owner. */
export class ClientsAdmission {
  private revision = 0
  private location?: Destination
  private owner?: string
  private readonly retired = new Set<string>()
  private closed = false

  constructor(private readonly release: (owner: string) => void) {}

  private remember(id: string) {
    // A document with exhausted retirement history falls back to its web pages until reload.
    if (this.retired.size < 4096) {
      this.retired.add(id)
      return
    }
    this.closed = true
    if (this.owner) this.release(this.owner)
    this.owner = undefined
  }

  retireOwner(owner: string) {
    this.remember(owner)
    if (this.owner === owner) {
      this.owner = undefined
      this.release(owner)
    }
  }

  retireScope(generation: string, permanent: boolean) {
    if (permanent) this.remember(generation)
    if (this.location?.generation !== generation) return
    if (this.owner) this.retireOwner(this.owner)
    this.location = undefined
  }

  publish(location: Destination, revision?: number): boolean {
    if (!revision || !Number.isSafeInteger(revision) || revision < this.revision
      || this.retired.has(location.generation)) return false
    const previous = this.location
    if (revision === this.revision) return previous?.key === location.key && previous.address === location.address
      && previous.generation === location.generation && previous.kind === location.kind
    if (previous && previous.generation !== location.generation) this.retireScope(previous.generation, true)
    if (this.owner && (!previous || location.key !== previous.key || location.address !== previous.address
      || location.kind !== previous.kind)) this.retireOwner(this.owner)
    this.revision = revision
    this.location = location
    return true
  }

  admit(grant: Grant): boolean {
    const route = this.location
    if (this.closed || !route || (route.kind !== 'clients' && route.kind !== 'clients-column')
      || grant.revision !== this.revision || grant.routeKey !== route.key || grant.path !== route.address
      || grant.generation !== route.generation || this.retired.has(grant.owner)
      || (this.owner !== undefined && this.owner !== grant.owner)) return false
    this.owner = grant.owner
    return true
  }

  action(owner: string) {
    return !this.closed && owner === this.owner && this.location
      ? { generation: this.location.generation, routeKey: this.location.key,
        address: this.location.address, revision: this.revision } : null
  }
}
