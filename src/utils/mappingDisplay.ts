import type { FieldConfig } from "../types";
import { nameIdentity, namesOf } from "./dataProcessing";

/** ALL CAPS or snake_case headers read better in monospace. */
export function headerLooksLikeCode(header: string): boolean {
  const h = header.trim();
  if (!h) return false;
  if (h.includes("_")) return true;
  return /[A-Z]/.test(h) && !/[a-z]/.test(h);
}

/** Header equals one of the names of the field once punctuation and case are ignored. */
export function isExactHeaderMatch(header: string, field: FieldConfig): boolean {
  const h = nameIdentity(header);
  return h.length > 0 && namesOf(field).some((n) => nameIdentity(n) === h);
}
