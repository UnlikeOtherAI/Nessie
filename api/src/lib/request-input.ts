import { z } from 'zod'

// Fastify may give us several values for a repeated query key. A scalar
// contract must reject that array before it reaches a service or a DB filter.
export const scalarQuery = z.record(z.string())
export const requestRecord = z.record(z.unknown())
const pathValues = z.record(z.string().optional())
const requiredValue = z.string().min(1)

/** Validate the required keys while retaining optional route segments. */
export function routeParams<K extends string = never>(input: unknown, ...keys: K[]) {
  const values = pathValues.parse(input ?? {})
  for (const key of keys) {
    requiredValue.parse(Object.hasOwn(values, key) ? values[key] : undefined, { path: [key] })
  }
  return values as typeof values & Record<K, string>
}
