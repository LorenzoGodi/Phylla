// Canonical JSON and hashing helpers shared by the branch-support pipeline.
// Pure: no I/O, no clock, no locale-dependent comparison.
import { createHash } from 'node:crypto';

/** Compares two strings by UTF-16 code unit (never `localeCompare`). */
export const compareCodeUnits = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

export const sha256 = (text) => createHash('sha256').update(text).digest('hex');

/**
 * Serializes `value` with object keys sorted by code unit and no whitespace.
 * Throws on values that JSON cannot represent faithfully: `undefined` inside arrays,
 * non-finite numbers, negative zero, BigInt, functions, symbols and cycles.
 * Object properties whose value is `undefined` are omitted, as in `JSON.stringify`.
 */
export function canonicalJson(value) {
  const seen = new Set();
  const encode = (v, where) => {
    if (v === null) return 'null';
    switch (typeof v) {
      case 'string':
        return JSON.stringify(v);
      case 'boolean':
        return v ? 'true' : 'false';
      case 'number':
        if (!Number.isFinite(v)) throw new TypeError(`canonicalJson: numero non finito in ${where}`);
        if (Object.is(v, -0)) throw new TypeError(`canonicalJson: -0 in ${where}`);
        return JSON.stringify(v);
      case 'bigint':
        throw new TypeError(`canonicalJson: BigInt in ${where}`);
      case 'undefined':
        throw new TypeError(`canonicalJson: undefined in ${where}`);
      case 'object':
        break;
      default:
        throw new TypeError(`canonicalJson: tipo ${typeof v} in ${where}`);
    }
    if (seen.has(v)) throw new TypeError(`canonicalJson: ciclo in ${where}`);
    seen.add(v);
    let out;
    if (Array.isArray(v)) {
      out = `[${v.map((item, index) => encode(item, `${where}[${index}]`)).join(',')}]`;
    } else {
      const keys = Object.keys(v)
        .filter((key) => v[key] !== undefined)
        .sort(compareCodeUnits);
      out = `{${keys.map((key) => `${JSON.stringify(key)}:${encode(v[key], `${where}.${key}`)}`).join(',')}}`;
    }
    seen.delete(v);
    return out;
  };
  return encode(value, '$');
}

export const sha256Canonical = (value) => sha256(canonicalJson(value));

/** `JSON.stringify` in insertion order, byte-compatible with `review-scientific-data.mjs` → `hash`. */
export const legacyHash = (value) => sha256(typeof value === 'string' ? value : JSON.stringify(value));

/** Seed topology hash, identical to `scientific-review.json → input.sha256`. */
export function seedTopologyHash(seed) {
  const active = seed.placements.filter(
    (placement) => placement.status === 'active' || placement.status === 'local_override'
  );
  return legacyHash({
    nodes: seed.nodes.map(({ id, kind, rank, canonicalName }) => ({ id, kind, rank, canonicalName })),
    placements: active.map(({ childId, parentId, order }) => ({ childId, parentId, order }))
  });
}

/** Sorted, de-duplicated copy of a list of strings (code-unit order). */
export const sortedUnique = (values) => [...new Set(values)].sort(compareCodeUnits);
