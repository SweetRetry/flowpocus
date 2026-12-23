# AGENTS.md

The code is the source of truth. Do not add prose documentation; put a rule in a type, a test, or a lint, and
only a hard-to-reverse decision in `docs/adr`.

- A canvas changes from outside the browser only through `packages/commands` (contract) and `apps/backend/src/commands` (executor). HTTP, MCP, and the CLI are transports and discover commands from `canvasCommandDefinitions`.
- Theme React Flow through the non-default `--xy-*` variables in `packages/ui/src/styles/globals.css`.
- Loosen `.oxlintrc.json` or `scripts/check-source.mjs` only when the user asks for that.

## Verify

The checks CI runs. Tests need PostgreSQL at `DATABASE_URL` (`docker compose up -d`):

```bash
pnpm verify
```

- Behaviour changes: also `pnpm verify:canvas`, which drives the real app in a browser.
- Performance changes: `pnpm bench:canvas` before and after; `--app <worktree>` measures another checkout. Never run two at once, both build into `apps/web/dist`.
