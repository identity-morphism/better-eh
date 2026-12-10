# ADR 0001 — Sixth audit pass: replace inherited mechanisms, keep earned seams

Status: accepted (supersedes the fifth-pass decisions it names; all other fifth-pass
supersessions stand). The module map and the full decision log live in
[`../ARCHITECTURE.md`](../ARCHITECTURE.md); this record is the durable summary of what was
challenged and why.

## Context

Core problem: one image-first reskin of the routes `e-hentai.org`/`exhentai.org` already serve,
with everything else left native. Hard external constraints (not open to redesign): the
userscript sandbox with exactly four GM grants, one unminified IIFE bundle (Sleazy Fork),
uncontrolled site HTML with a native escape hatch, the pinned Bun canary toolchain, the
1024 KiB raw / 256 KiB gzip budget, and no defeating login, rate limits or paid access. There
are no production users and no backwards-compatibility obligations, so every internal mechanism
had to re-earn its place from that problem.

## Superseded

- Binary tag codecs (front-coded index, 40-bit hashed counts, shared codec header, base64) →
  one gzipped text codec joining counts by exact namespace+key identity. Measured on the shipped
  assets the binary layer bought ~4.5% on the wire for ~430 hand-written lines and a lossy join.
- Opaque numeric `Priority` + predicate purge → `PriorityClass` literals and `purgeBelow`.
- Headers-only timeouts → bodies materialised inside the queued run (timeout, abort and slot
  cover the transfer).
- Divergent GET/POST throttle handling → one `classifyResponse` for both paths; a throttle phrase
  on a 2xx page purges speculation without rejecting the page (legitimate pages quote it), and
  only a non-2xx throttle rejects.
- Four compounding prefetch adaptations (EWMA direction/dwell, twice-applied link factor) →
  configured depth, last-step-sign asymmetry, one factor applied to the byte budget.
- Pair-keyed LRU aliasing, generation snapshots, routes stale set → plain LRU, in-flight dedup
  for documents, stale flags.
- Store shape-guard casts → per-store `decode` normalizers; scattered `eh:*` literals → the one
  `storage-keys` table (strings unchanged except the two tag caches, whose payload format changed).
- `ParseMismatchError.route`, optional route sanity, any-scheme hrefs, unchecked script
  credentials, fabricated `"Untitled"` titles → removed or gated at the parse edge;
  `TagGroup.ns` became a known/raw sum type and `PageData.imgSrc` became `string | null`.
- Settings panel standalone draft (test-only) and the continuous reader's delegation stack →
  deleted; one draft owner and one adapter remain.

## Kept, deliberately

Separate sanity module (wiring made required, module kept); hand-rolled abort linking (side
effects signal composition cannot express; caller abort reasons now preserved); injected shell
environment (lifecycle deps defaulted instead); single/spread reader adapters (unification waits
for direct seam tests); Tailwind ordered sheets (selector scoping is now test-gated); snapshot
policy, mirror shape, version gates, hand-rolled watch/serve, and the `publish-data` token dance
(only its polling became `gh pr checks --watch`).

## Verification

`bun run build`, `bun run check` (format, lint, typecheck), `bun test --isolate`,
`bun run test:coverage`, `bun run check:size`, `bun run check:header`,
`bun run check:generated`, and `bun run test:browser` (Chromium + axe) all pass. The browser
gate caught one fixture inconsistency the credential cross-check exposed (the gallery-api
fixture named a different gallery than its URL); the fixture was made self-consistent.
