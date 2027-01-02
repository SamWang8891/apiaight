// The nodes the analysis produces (analyze.ts): what the schema form renders for each part of a schema.
import type { Obj } from '../api/types';

export interface Prop {
  key: string;
  node: Node;
  /** Required by the schema's own `required` list (conditions can add more; see model.ts). */
  required: boolean;
  title?: string;
  description?: string;
  /** Present only when the schema has a default (which may itself be falsy) that APISIX fills in. */
  default?: unknown;
  /** The default of one that is refused when it is missing all the same (schema/ajv.ts propertiesOf): what is usual there, no more. */
  usual?: unknown;
}

/** `oneOf`/`anyOf` lists of `required` sets on an object: "count + time_window, or rules". */
export interface Alternatives {
  mode: 'oneOf' | 'anyOf';
  sets: string[][];
}

/** `if`/`then`/`else`, or a dependency, or a discriminated `oneOf`: parts shown while `when` holds. */
export interface Conditional {
  /** A schema checked against the object (defaults applied); null when it cannot be decided. */
  when: Obj | null;
  then?: ObjectPart;
  else?: ObjectPart;
}

export interface ObjectPart {
  props: Prop[];
  /** What a condition's part requires of the object's fields declared outside it (data-mask: `value` when the action is "replace"). */
  requires?: string[];
  alternatives: Alternatives[];
  /** `dependencies` in array form (or `{required}`): when the key is set, these are required too. */
  dependents: Record<string, string[]>;
  conditionals: Conditional[];
}

export interface StringNode {
  kind: 'string';
  enum?: string[];
  multiline: boolean;
  secret: boolean;
  /** A secret no view shows, not even on request (schema/secrets.ts isNeverShownName: a client_key). */
  neverShown?: boolean;
  /** Hosts, URIs, IDs, addresses, code: shown in monospace. */
  mono: boolean;
  pattern?: string;
  minLength?: number;
  maxLength?: number;
  /** What an `anyOf` of strings accepts, by title or format (ip-restriction: IPv4, IPv4/CIDR, …). */
  accepts?: string[];
  /** Empty text does something of its own where the text is required (response-rewrite's `replace`), or is a value like any other (a map's: an empty header), so an empty box stands for it. */
  mayBeEmpty?: boolean;
}

export interface NumberNode {
  kind: 'number';
  integer: boolean;
  min?: number;
  max?: number;
  exclusiveMin?: boolean;
  exclusiveMax?: boolean;
  /** Also takes a string (`["string","integer"]`, or `oneOf` integer | string): text that reads back as it was typed is emitted as a number (model.ts typedNumber). */
  orText?: boolean;
  /** One that takes a string too and is the ID of an object: what is typed stays text, as APISIX's own IDs are (it finds no proto by a number). */
  id?: boolean;
  /** One that takes a string too and is a secret (a header's value under Authorization): masked, and what is typed stays text. */
  secret?: boolean;
  /** One that takes a string too, where empty text is a value like any other (StringNode). */
  mayBeEmpty?: boolean;
}

export interface ArrayBounds {
  minItems?: number;
  maxItems?: number;
  unique?: boolean;
}

export interface VariantOption {
  label: string;
  node: Node;
  /** Whether a value is of this option's form (by JSON type, a discriminating property, or its keys). */
  matches(v: unknown): boolean;
  /** For a discriminating property: the key and the value an option switched to writes. */
  discriminant?: { key: string; value: unknown };
}

export type Node =
  | StringNode
  | NumberNode
  | { kind: 'boolean' }
  /** An enum or const whose values are not all strings. */
  | { kind: 'enum'; values: unknown[] }
  | ({ kind: 'object'; allowsExtra: boolean; minProperties?: number } & ObjectPart)
  /** `freeText`: the items are text that may hold commas and spaces (patterns, user agents, sentences), so neither separates two of them. */
  | ({ kind: 'array-scalar'; item: Node; freeText?: true } & ArrayBounds)
  | ({ kind: 'array-object'; item: Node } & ArrayBounds)
  | { kind: 'map'; value: Node; patterns: string[]; minProperties?: number }
  /** `schema` is the whole combinator, for the JSON editor shown when a value matches no option. */
  | { kind: 'variant'; options: VariantOption[]; schema: Obj }
  | { kind: 'json'; schema: Obj };

export type ObjectNode = Extract<Node, { kind: 'object' }>;
export type MapNode = Extract<Node, { kind: 'map' }>;
export type VariantNode = Extract<Node, { kind: 'variant' }>;
export type JsonNode = Extract<Node, { kind: 'json' }>;
export type ArrayNode = Extract<Node, { kind: 'array-scalar' | 'array-object' }>;

/** The schema of a value that can be anything (a free-form object's entries, `true`). */
export const ANY_SCHEMA: Obj = {};

/** The JSON type of a value, with whole numbers as 'integer'. */
export function jsonType(v: unknown): string {
  if (v === null) return 'null';
  if (Array.isArray(v)) return 'array';
  if (typeof v === 'number') return Number.isInteger(v) ? 'integer' : 'number';
  return typeof v;
}

/**
 * Whether a field that takes a number or text is a limit (limit-count's count): a whole number the schema
 * bounds. APISIX reads its text (a variable) as a number too, but only when a request comes, and answers
 * each with a 500 when that is none it takes.
 */
export const isLimit = (node: NumberNode): boolean => node.orText === true && node.integer && !node.id && (node.min !== undefined || node.max !== undefined);

/** Fields that take the full width of the form: groups, lists, maps, variants, JSON and multi-line text. */
export function isWide(node: Node): boolean {
  return (
    node.kind === 'object' ||
    node.kind === 'array-object' ||
    node.kind === 'map' ||
    node.kind === 'variant' ||
    node.kind === 'json' ||
    (node.kind === 'string' && node.multiline)
  );
}
