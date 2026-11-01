// Small pure helpers for the merges. Everything here is deterministic and never mutates its inputs.

export type Obj = Record<string, unknown>

export const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v)
export const isStr = (v: unknown): v is string => typeof v === 'string'
export const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined)

/** Keys that must never be copied into a merged object. */
export const isUnsafeKey = (k: string): boolean => k === '__proto__'

/** Deep copy of JSON-like data (drops unsafe keys). */
export function clone<T>(v: T): T {
  if (Array.isArray(v)) return v.map(clone) as T
  if (isObj(v)) {
    const out: Obj = {}
    for (const k of Object.keys(v)) if (!isUnsafeKey(k)) out[k] = clone(v[k])
    return out as T
  }
  return v
}

/** JSON with sorted keys: equal data gives equal text whatever the key order. */
export function canon(v: unknown): string {
  if (Array.isArray(v)) return '[' + v.map(canon).join(',') + ']'
  if (isObj(v)) {
    return '{' + Object.keys(v).filter((k) => v[k] !== undefined).sort().map((k) => JSON.stringify(k) + ':' + canon(v[k])).join(',') + '}'
  }
  return JSON.stringify(v) ?? 'null'
}

export const cmpNum = (a: number, b: number): number => (a < b ? -1 : a > b ? 1 : 0)
export const cmpStr = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)

/** Larger number, ignoring non-numbers. */
export function maxNum(a: unknown, b: unknown): number | undefined {
  const x = num(a), y = num(b)
  return x === undefined ? y : y === undefined ? x : Math.max(x, y)
}

/** Total order over JSON values: numbers by value, and above everything else; the rest by canonical text. */
export function cmpAny(a: unknown, b: unknown): number {
  const x = num(a), y = num(b)
  if (x !== undefined && y !== undefined) return cmpNum(x, y)
  if (x !== undefined) return 1
  if (y !== undefined) return -1
  return cmpStr(canon(a), canon(b))
}

/** Sorted unique strings of two arrays (non-strings are dropped). */
export function unionStrings(a: unknown, b: unknown): string[] {
  const set = new Set<string>()
  for (const x of [a, b]) if (Array.isArray(x)) for (const s of x) if (isStr(s)) set.add(s)
  return [...set].sort(cmpStr)
}

/** Max per key of two `Record<string, number>` maps (non-numeric entries are dropped). Undefined when neither is an object. */
export function maxMaps(a: unknown, b: unknown): Record<string, number> | undefined {
  if (!isObj(a) && !isObj(b)) return undefined
  const out: Record<string, number> = {}
  for (const m of [a, b]) {
    if (!isObj(m)) continue
    for (const k of Object.keys(m)) {
      if (isUnsafeKey(k)) continue
      const v = num(m[k])
      if (v === undefined) continue
      out[k] = k in out ? Math.max(out[k], v) : v
    }
  }
  return out
}

/** A map `{ key: record }` from untrusted input: own, safe keys with object values. */
export function entries(v: unknown): [string, Obj][] {
  if (!isObj(v)) return []
  return Object.keys(v).filter((k) => !isUnsafeKey(k) && isObj(v[k])).sort().map((k) => [k, v[k] as Obj])
}

/**
 * Copies the keys outside `known` from both rows into `out`. A key in both rows keeps the larger value (cmpAny), so
 * the result does not depend on the argument order.
 */
export function mergeExtras(known: ReadonlySet<string>, a: Obj, b: Obj, out: Obj): void {
  for (const row of [a, b]) {
    for (const k of Object.keys(row)) {
      if (known.has(k) || isUnsafeKey(k) || row[k] === undefined) continue
      out[k] = k in out && out[k] !== undefined ? (cmpAny(out[k], row[k]) >= 0 ? out[k] : clone(row[k])) : clone(row[k])
    }
  }
}

/** Page schema after a merge: the larger one, else the default. */
export function mergedSchema(a: unknown, b: unknown, dflt: number): number {
  return maxNum(isObj(a) ? a.schema : undefined, isObj(b) ? b.schema : undefined) ?? dflt
}

/** Merges two `{key: record}` maps with `one`, record by record; a key in only one map is normalised through `one(x, {})`. */
export function mergeMaps(a: unknown, b: unknown, one: (x: Obj, y: Obj) => Obj): Record<string, Obj> {
  const ea = new Map(entries(a)), eb = new Map(entries(b))
  const out: Record<string, Obj> = {}
  for (const k of [...new Set([...ea.keys(), ...eb.keys()])].sort()) out[k] = one(ea.get(k) ?? {}, eb.get(k) ?? {})
  return out
}
