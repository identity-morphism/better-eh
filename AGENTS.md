# Agent instructions

This repository has one canonical document per domain. Read them instead of
re-deriving facts, and update the canonical document when behaviour changes:

- Usage and controls: [README.md](README.md)
- Module map and domain vocabulary: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)
- Setup, checks, CI, releases, reporting and pull requests:
  [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md)
- Security reporting and data handling: [SECURITY.md](SECURITY.md)
- Sleazy Fork listing copy (English and Chinese), synced to the store listing by hand:
  [docs/listing/en.md](docs/listing/en.md) and [docs/listing/zh-CN.md](docs/listing/zh-CN.md)

Hard invariants:

- `version` in `package.json` belongs to releases (`bun run release`); never
  bump it by hand, and never commit `dist/`.
- Docs and comments describe the present system only. No changelogs, dated
  status notes or superseded plans in the tree; git history keeps the past.
- Verify flags, paths, keys and versions against live code and manifests
  (`package.json`, `bunfig.toml`, `.github/workflows/`) before writing them down.
- Run the checks in [Development](docs/DEVELOPMENT.md#static-checks) before finishing a
  change; the browser gate needs `bun run build` first.
