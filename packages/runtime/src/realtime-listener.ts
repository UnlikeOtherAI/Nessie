import { Client, type Notification } from 'pg'
import { withoutTeamAuthority } from './team-authority-context.js'
import { parseRealtimeNotification, REALTIME_CHANNEL, type RealtimeNotificationEnvelope } from './realtime-publish.js'

type ListenOptions = { onListenRecovered?: () => void | Promise<void> }

/** One private metadata connection. It never queries a product row. */
export class RealtimeMetadataListener {
  private client: Client | null = null
  private connecting: Promise<void> | null = null
  private timer: ReturnType<typeof setTimeout> | null = null
  private closed = false
  private hasListened = false
  private options: ListenOptions = {}
  private handler: ((reference: RealtimeNotificationEnvelope) => void | Promise<void>) | undefined

  async listen(
    handler: (reference: RealtimeNotificationEnvelope) => void | Promise<void>, options: ListenOptions = {},
  ): Promise<void> {
    this.closed = false
    this.handler = handler
    if (options.onListenRecovered) this.options = options
    if (this.client) return
    if (this.connecting) return this.connecting
    this.connecting = this.connect()
    try { await this.connecting } finally { this.connecting = null }
  }

  private async connect(): Promise<void> {
    const url = process.env.DISPATCH_CONTROL_DATABASE_URL
    if (!url) throw new Error('The realtime metadata listener requires the dedicated dispatch credential.')
    const client = new Client({ connectionString: url, connectionTimeoutMillis: 5_000, query_timeout: 5_000 })
    const disconnected = () => {
      if (this.client !== client) return
      this.client = null
      client.removeAllListeners()
      void client.end().catch(() => undefined)
      this.scheduleReconnect()
    }
    client.on('error', disconnected)
    client.on('end', disconnected)
    client.on('notification', (notification: Notification) => {
      if (notification.channel !== REALTIME_CHANNEL || !notification.payload) return
      const reference = parseRealtimeNotification(notification.payload)
      if (!reference) return
      // Detached LISTEN callbacks carry no producer/request admission.
      withoutTeamAuthority(() => {
        void Promise.resolve(this.handler?.(reference)).catch(() => undefined)
      })
    })
    try {
      await client.connect()
      const role = await client.query<{ safe: boolean }>(
        "SELECT security.check_closed_catalogue('nessie_dispatch_control') AS safe",
      )
      if (!role.rows[0]?.safe) throw new Error('The metadata listener credential is unsafe.')
      await client.query('LISTEN nessie_realtime')
      if (this.closed) { await client.end(); return }
      this.client = client
      const recovered = this.hasListened
      this.hasListened = true
      if (recovered) await withoutTeamAuthority(async () => this.options.onListenRecovered?.())
    } catch {
      client.removeAllListeners()
      await client.end().catch(() => undefined)
      throw new Error('The scoped metadata listener could not start.')
    }
  }

  private scheduleReconnect(): void {
    if (this.closed || this.timer || !this.handler) return
    withoutTeamAuthority(() => {
      this.timer = setTimeout(() => {
        this.timer = null
        if (this.handler) void this.listen(this.handler).catch(() => this.scheduleReconnect())
      }, 1_000)
    })
  }

  async close(): Promise<void> {
    this.closed = true
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    await this.connecting?.catch(() => undefined)
    const client = this.client
    this.client = null
    client?.removeAllListeners()
    await client?.end().catch(() => undefined)
  }
}
