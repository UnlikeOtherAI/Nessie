import { crashBeforeAck } from './weekly-publication-scheduler.mjs'

await crashBeforeAck(process.argv[2], new Date(process.argv[3]))
