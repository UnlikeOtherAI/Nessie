declare module 'zip-stream' {
  import { Transform } from 'node:stream'
  export default class ZipStream extends Transform {
    entry(source: Buffer, metadata: { name: string; date: Date }, done: (error?: Error | null) => void): void
    finalize(): void
  }
}
