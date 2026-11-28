/**
 * Shared domain error classes, Zod parsing/schema primitives, and Postgres
 * conflict mapping for workspace-scoped domain modules.
 */
import { z } from 'zod';

export class ValidationError extends Error {}
export class ConflictError extends Error {}
export class ImmutableFieldError extends ValidationError {}

// ── helpers ─────────────────────────────────────────────────────────────────

export function parse<S extends z.ZodType>(schema: S, input: unknown): z.output<S> {
  const r = schema.safeParse(input);
  if (!r.success) {
    throw new ValidationError(r.error.issues.map((i) => `${i.path.join('.') || 'input'}: ${i.message}`).join('; '));
  }
  return r.data;
}

function pgCode(e: unknown): string | undefined {
  const err = e as { code?: string; cause?: { code?: string } } | null;
  return err?.code ?? err?.cause?.code;
}

/** Map unique violations to a clean ConflictError; rethrow everything else. */
export async function mapConflicts<T>(what: string, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (pgCode(e) === '23505') throw new ConflictError(`${what} already exists`);
    throw e;
  }
}

export const uuid = z.uuid();
export const trimmed = (max: number) => z.string().trim().min(1).max(max);
export const optText = (max: number) =>
  z.string().trim().max(max).transform((s) => (s === '' ? null : s)).nullable().optional();
export const idOnly = z.strictObject({ id: uuid });
