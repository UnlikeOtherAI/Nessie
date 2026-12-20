/** A held notification must be invisible to all three delivery paths (injection,
 * shell initialization and document replay) until the native editor closes. */
export class PushInbox {
  private held = false
  private waiting: string | null = null
  private sent: string | null = null

  hold(value: boolean): string | null {
    this.held = value
    if (value || !this.waiting) return null
    return this.receive(this.waiting)
  }

  receive(path: string): string | null {
    this.waiting = this.held ? path : null
    this.sent = this.held ? null : path
    return this.sent
  }

  replay(): string | null { return this.held ? null : this.sent }

  acknowledge(path: string): boolean {
    if (this.sent !== path) return false
    this.sent = null
    return true
  }
}
