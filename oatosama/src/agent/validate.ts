// Tiny validator for the JSON-schema subset our tools use. Pure TS, no dependencies.
import type { JsonSchema } from './types'

export type Validated<T = unknown> = { ok: true; value: T } | { ok: false; error: string }

function check(schema: JsonSchema, v: unknown, path: string): string | null {
  switch (schema.type) {
    case 'string':
      if (typeof v !== 'string') return `${path} must be a string`
      if (schema.minLength !== undefined && v.trim().length < schema.minLength) return `${path} is too short`
      if (schema.maxLength !== undefined && v.length > schema.maxLength) return `${path} must be at most ${schema.maxLength} characters`
      if (schema.enum && !schema.enum.includes(v)) return `${path} must be one of ${schema.enum.join(', ')}`
      return null
    case 'integer':
    case 'number':
      if (typeof v !== 'number' || !Number.isFinite(v) || (schema.type === 'integer' && !Number.isInteger(v))) return `${path} must be a ${schema.type}`
      return null
    case 'boolean':
      return typeof v === 'boolean' ? null : `${path} must be a boolean`
    case 'array': {
      if (!Array.isArray(v)) return `${path} must be an array`
      if (schema.minItems !== undefined && v.length < schema.minItems) return `${path} needs at least ${schema.minItems} item(s)`
      if (schema.maxItems !== undefined && v.length > schema.maxItems) return `${path} allows at most ${schema.maxItems} item(s)`
      if (schema.items) for (let i = 0; i < v.length; i++) { const e = check(schema.items, v[i], `${path}[${i}]`); if (e) return e }
      return null
    }
    case 'object': {
      if (!v || typeof v !== 'object' || Array.isArray(v)) return `${path} must be an object`
      const o = v as Record<string, unknown>
      for (const r of schema.required ?? []) if (o[r] === undefined) return `${path}.${r} is required`
      for (const [k, val] of Object.entries(o)) {
        const sub = schema.properties?.[k]
        if (!sub) {
          if (schema.additionalProperties === false) return `${path}.${k} is not allowed`
          continue
        }
        if (val === undefined || val === null) continue
        const e = check(sub, val, `${path}.${k}`)
        if (e) return e
      }
      return null
    }
  }
}

/** Parse a tool-call `arguments` string (or object) and validate it against the schema. Never throws. */
export function validateArgs<T = Record<string, unknown>>(schema: JsonSchema, raw: unknown): Validated<T> {
  let v: unknown = raw
  if (typeof raw === 'string') {
    if (raw.length > 6000) return { ok: false, error: 'arguments too long' }
    try {
      v = raw.trim() ? JSON.parse(raw) : {}
    } catch {
      return { ok: false, error: 'arguments are not valid JSON' }
    }
  }
  const e = check(schema, v, 'args')
  return e ? { ok: false, error: e } : { ok: true, value: v as T }
}
