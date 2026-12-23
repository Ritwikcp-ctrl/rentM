# `apps/web/src/lib/format.ts` Guide

**File:** [`apps/web/src/lib/format.ts`](../../../../../../apps/web/src/lib/format.ts)

## Purpose
Pure formatting and CLI tokenization helpers shared by the UI and unit tests:
- `formatCents`: Formats integer cents (`250` -> `"$2.50"`).
- `formatRamMb`: Formats MB into MB/GB (`8192` -> `"8 GB"`).
- `formatBytes`: Formats raw byte strings/numbers into `B`, `KB`, `MB`, or `GB` (`"1073741824"` -> `"1.00 GB"`) for disk-slice usage vs. quota displays.
- `formatTimestamp`: Formats ISO dates cleanly.
- `parseCommandLine`: Splits quoted CLI arguments safely without `eval`.

## Further Learning (Docs & Video)
- **MDN `Number.prototype.toFixed` & `Date`**: https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Number/toFixed
