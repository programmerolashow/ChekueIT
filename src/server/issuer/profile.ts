/**
 * Validation for issuer profile definitions. Rules are typed data, never code:
 * nothing an organisation submits is executed, and regular expressions are
 * length-capped and screened for catastrophic-backtracking shapes.
 */
import type { IssuerDefinition, IssuerField, IssuerRule, IssuerVariant, RuleSeverity } from '../../types/issuer.ts';

export class ProfileValidationError extends Error {
  constructor(message: string, public field: string) {
    super(message);
  }
}

const SEVERITIES: RuleSeverity[] = ['info', 'warning', 'critical'];
const KEY_RE = /^[a-z][a-z0-9_]{0,39}$/;

function str(v: unknown, field: string, min: number, max: number): string {
  if (typeof v !== 'string') throw new ProfileValidationError(`${field} is required.`, field);
  const s = v.trim().replace(/\s+/g, ' ');
  if (s.length < min || s.length > max) throw new ProfileValidationError(`${field} must be ${min}–${max} characters.`, field);
  return s;
}

function list(v: unknown, field: string, maxItems: number, maxLen: number): string[] {
  if (v == null) return [];
  if (!Array.isArray(v)) throw new ProfileValidationError(`${field} must be a list.`, field);
  const out = Array.from(new Set(v.filter((x) => typeof x === 'string').map((x) => x.trim()).filter(Boolean)));
  if (out.length > maxItems) throw new ProfileValidationError(`${field} allows at most ${maxItems} entries.`, field);
  for (const s of out) if (s.length > maxLen) throw new ProfileValidationError(`Entries in ${field} must be at most ${maxLen} characters.`, field);
  return out;
}

/** Rejects patterns that are too long, invalid, or have nested quantifiers like (a+)+. */
export function checkPattern(pattern: string, field: string): string {
  if (pattern.length < 1 || pattern.length > 120) throw new ProfileValidationError('Patterns must be 1–120 characters.', field);
  if (/\((?:[^()\\]|\\.)*[+*}](?:[^()\\]|\\.)*\)\s*[+*{]/.test(pattern) || /\\[1-9]/.test(pattern)) {
    throw new ProfileValidationError('This pattern repeats a repeated group or uses back-references. Use a simpler pattern.', field);
  }
  try {
    new RegExp(pattern);
  } catch {
    throw new ProfileValidationError('This is not a valid pattern.', field);
  }
  return pattern;
}

const DOMAIN_RE = /^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

export function validateDefinition(raw: unknown): IssuerDefinition {
  const d = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;

  const aliases = list(d.aliases, 'aliases', 10, 100);
  if (!aliases.length) throw new ProfileValidationError('Add at least one name the issuer appears under on its documents.', 'aliases');
  for (const a of aliases) if (a.length < 3) throw new ProfileValidationError('Issuer names must be at least 3 characters.', 'aliases');

  const domains = list(d.domains, 'domains', 10, 253).map((x) => x.toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, ''));
  for (const dom of domains) if (!DOMAIN_RE.test(dom)) throw new ProfileValidationError(`"${dom}" is not a valid domain.`, 'domains');

  if (d.fields != null && !Array.isArray(d.fields)) throw new ProfileValidationError('fields must be a list.', 'fields');
  const rawFields = (d.fields as unknown[] | undefined) ?? [];
  if (rawFields.length > 25) throw new ProfileValidationError('A profile can define at most 25 fields.', 'fields');
  const fields: IssuerField[] = rawFields.map((f, i) => {
    const o = (f ?? {}) as Record<string, unknown>;
    const key = str(o.key, `fields[${i}].key`, 1, 40).toLowerCase();
    if (!KEY_RE.test(key)) throw new ProfileValidationError('Field keys use lowercase letters, digits and underscores, starting with a letter.', `fields[${i}].key`);
    const signedClaim = typeof o.signedClaim === 'string' && o.signedClaim.trim() ? o.signedClaim.trim() : undefined;
    if (signedClaim && !/^[A-Za-z][A-Za-z0-9_]{0,39}$/.test(signedClaim)) {
      throw new ProfileValidationError('Signed claim names use letters, digits and underscores.', `fields[${i}].signedClaim`);
    }
    return {
      key,
      label: str(o.label, `fields[${i}].label`, 1, 60),
      aliases: list(o.aliases, `fields[${i}].aliases`, 6, 60),
      required: o.required === true,
      ...(signedClaim ? { signedClaim } : {}),
    };
  });
  const keys = new Set<string>();
  for (const f of fields) {
    if (keys.has(f.key)) throw new ProfileValidationError(`Field key "${f.key}" is used twice.`, 'fields');
    keys.add(f.key);
  }

  if (d.variants != null && !Array.isArray(d.variants)) throw new ProfileValidationError('variants must be a list.', 'variants');
  const rawVariants = (d.variants as unknown[] | undefined) ?? [];
  if (rawVariants.length > 10) throw new ProfileValidationError('A profile can list at most 10 layout variants.', 'variants');
  const variants: IssuerVariant[] = rawVariants.map((v, i) => {
    const o = (v ?? {}) as Record<string, unknown>;
    return { name: str(o.name, `variants[${i}].name`, 2, 60), marker: str(o.marker, `variants[${i}].marker`, 3, 80) };
  });

  if (d.rules != null && !Array.isArray(d.rules)) throw new ProfileValidationError('rules must be a list.', 'rules');
  const rawRules = (d.rules as unknown[] | undefined) ?? [];
  if (rawRules.length > 40) throw new ProfileValidationError('A profile can have at most 40 rules.', 'rules');
  const rules: IssuerRule[] = rawRules.map((r, i) => {
    const o = (r ?? {}) as Record<string, unknown>;
    const at = `rules[${i}]`;
    const severity = SEVERITIES.includes(o.severity as RuleSeverity) ? (o.severity as RuleSeverity) : 'warning';
    const id = typeof o.id === 'string' && /^[a-z0-9_-]{1,40}$/i.test(o.id) ? o.id : `r${i + 1}`;
    const description = typeof o.description === 'string' ? o.description.trim().slice(0, 200) : '';
    const needField = () => {
      const f = str(o.field, `${at}.field`, 1, 40).toLowerCase();
      if (!keys.has(f)) throw new ProfileValidationError(`Rule ${i + 1} refers to an unknown field "${f}".`, `${at}.field`);
      return f;
    };
    switch (o.kind) {
      case 'field_pattern':
        return { id, kind: 'field_pattern', field: needField(), pattern: checkPattern(String(o.pattern ?? ''), `${at}.pattern`), severity, description };
      case 'value_in_list': {
        const values = list(o.values, `${at}.values`, 30, 80);
        if (!values.length) throw new ProfileValidationError(`Rule ${i + 1} needs at least one accepted value.`, `${at}.values`);
        return { id, kind: 'value_in_list', field: needField(), values, severity, description };
      }
      case 'text_present':
        return { id, kind: 'text_present', text: str(o.text, `${at}.text`, 3, 100), severity, description };
      case 'signed_qr_required':
        return { id, kind: 'signed_qr_required', severity, description };
      default:
        throw new ProfileValidationError(`Rule ${i + 1} has an unsupported type.`, `${at}.kind`);
    }
  });
  if (rules.some((r) => r.kind === 'signed_qr_required') && !fields.some((f) => f.signedClaim)) {
    throw new ProfileValidationError('A signed-QR rule needs at least one field linked to a signed claim.', 'rules');
  }

  return { aliases, domains, fields, variants, rules };
}

export function emptyDefinition(): IssuerDefinition {
  return { aliases: [], domains: [], fields: [], variants: [], rules: [] };
}
