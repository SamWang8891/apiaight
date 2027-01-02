// The labels every kind of object has, as APISIX takes them. Pure.
import { isLuaObject } from '../api/lua';

// label_value_def (schema_def.lua 98–105): ^\S+$ of 1–256 characters, in PCRE's words: \S leaves out only
// ASCII white space (a no-break space passes), $ lets one line break end the text, and a character is
// a code point.
const LABEL_VALUE = /^[^ \t\n\v\f\r]+\n?$/;
const MAX = 256;

/** Whether APISIX refuses these labels (labels_def, schema_def.lua 108–115). */
export function labelsRefused(labels: unknown): boolean {
  if (labels === undefined) return false;
  // An empty table is an object to APISIX (`labels: []` is stored): isLuaObject.
  return !(isLuaObject(labels) && Object.values(labels as object).every((v) => typeof v === 'string' && LABEL_VALUE.test(v) && [...v].length <= MAX));
}
