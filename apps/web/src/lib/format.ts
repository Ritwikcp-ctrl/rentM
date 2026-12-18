/**
 * Format integer cents (number or numeric string) into a USD currency display string.
 */
export function formatCents(cents: number | string): string {
  const numeric = typeof cents === 'string' ? Number(cents) : cents;
  if (!Number.isFinite(numeric)) {
    return '$0.00';
  }
  return `$${(numeric / 100).toFixed(2)}`;
}

/**
 * Format megabytes into a concise GB/MB label.
 */
export function formatRamMb(ramMb: number): string {
  if (ramMb >= 1024) {
    const gb = ramMb / 1024;
    return `${Number.isInteger(gb) ? gb : gb.toFixed(1)} GB`;
  }
  return `${ramMb} MB`;
}

/**
 * Format an ISO timestamp for compact UI display.
 */
export function formatTimestamp(iso: string | null): string {
  if (!iso) {
    return '—';
  }
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return '—';
  }
  return date.toLocaleString();
}

/**
 * Tokenize a CLI command string respecting single/double quotes and backslash escapes.
 */
export function parseCommandLine(input: string): string[] {
  const tokens: string[] = [];
  let current = '';
  let quote: '"' | "'" | null = null;
  let escaping = false;
  let hasToken = false;

  for (const ch of input.trim()) {
    if (escaping) {
      current += ch;
      escaping = false;
      hasToken = true;
      continue;
    }

    if (ch === '\\' && quote !== "'") {
      escaping = true;
      hasToken = true;
      continue;
    }

    if (quote) {
      if (ch === quote) {
        quote = null;
      } else {
        current += ch;
      }
      hasToken = true;
      continue;
    }

    if (ch === '"' || ch === "'") {
      quote = ch;
      hasToken = true;
      continue;
    }

    if (/\s/.test(ch)) {
      if (hasToken) {
        tokens.push(current);
        current = '';
        hasToken = false;
      }
      continue;
    }

    current += ch;
    hasToken = true;
  }

  if (hasToken) {
    tokens.push(current);
  }
  return tokens;
}
