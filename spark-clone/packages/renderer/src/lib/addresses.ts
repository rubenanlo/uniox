import type { Address } from '@app/shared';

/** `Name <a@b.c>, d@e.f` → addresses (anything without an @ is dropped). */
export function parseAddresses(raw: string): Address[] {
  return raw
    .split(/[,;]/)
    .map((s) => s.trim())
    .filter(Boolean)
    .map((part) => {
      const m = part.match(/^(.*?)\s*<([^>]+)>$/);
      if (m) return { name: m[1]?.replace(/^"|"$/g, '') || undefined, email: m[2]! };
      return { email: part };
    })
    .filter((a) => a.email.includes('@'));
}

/**
 * The name worth showing for an address, or undefined when there is none: a
 * "name" that is just an email (`a@b.c <a@b.c>`) counts as no name.
 */
export function displayName(a: Address): string | undefined {
  const name = a.name?.trim();
  return name && !name.includes('@') ? name : undefined;
}

/** One address as a field holds it: `Name <a@b.c>`, or the bare email. */
export function formatAddress(a: Address): string {
  const name = displayName(a);
  return name ? `${name} <${a.email}>` : a.email;
}

/** Addresses → `Name <a@b.c>, d@e.f`, the way the composer's fields hold them. */
export function formatAddresses(list: Address[] | undefined): string {
  return (list ?? []).map(formatAddress).join(', ');
}
