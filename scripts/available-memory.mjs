import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { freemem } from 'node:os'

/**
 * Memory the operating system can hand to a new process now, in bytes.
 *
 * `os.freemem()` reports only completely unused pages. On macOS that is close to
 * zero on any machine that has run for a while: the kernel keeps released memory as
 * inactive and purgeable pages and reclaims them on demand. Linux reports the
 * reclaimable figure itself as `MemAvailable`. Elsewhere `freemem()` is used.
 */
export const availableMemoryBytes = ({ platform = process.platform, readVmStat, readMeminfo } = {}) => {
  if (platform === 'darwin') {
    return availableFromVmStat((readVmStat ?? (() => execFileSync('vm_stat', { encoding: 'utf8' })))())
  }
  if (platform === 'linux') {
    const meminfo = (readMeminfo ?? (() => readFileSync('/proc/meminfo', 'utf8')))()
    const kib = /^MemAvailable:\s+(\d+)\s+kB$/m.exec(meminfo)?.[1]
    if (kib) return Number(kib) * 1024
  }
  return freemem()
}

/** Free, inactive, speculative and purgeable pages: what macOS reclaims without swapping. */
export const availableFromVmStat = (text) => {
  const pageSize = Number(/page size of (\d+) bytes/.exec(text)?.[1])
  if (!Number.isSafeInteger(pageSize) || pageSize <= 0) throw new Error('vm_stat did not report its page size')
  const pages = (label) => {
    const value = new RegExp(`^Pages ${label}:\\s+(\\d+)\\.`, 'm').exec(text)?.[1]
    if (value === undefined) throw new Error(`vm_stat did not report "Pages ${label}"`)
    return Number(value)
  }
  return (pages('free') + pages('inactive') + pages('speculative') + pages('purgeable')) * pageSize
}
