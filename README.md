# Flowpocus

A real-time canvas that people and AI agents edit together. People work in the browser. Agents connect
through MCP, a CLI, or HTTP, and everyone on the canvas sees an agent's cursor move as it works.

[![CI](https://github.com/SweetRetry/flowpocus/actions/workflows/ci.yml/badge.svg)](https://github.com/SweetRetry/flowpocus/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./docs/images/canvas-dark.png">
  <img alt="A trip plan on the canvas. Bob's cursor is on one node while Claude's cursor is creating another." src="./docs/images/canvas-light.png">
</picture>

- Text, image, and video nodes, joined by edges.
- Live cursors and selections. Undo only takes back your own changes.
- Agents can create, read, update, and delete canvases, nodes, and edges.
- Every delete an agent asks for needs a second confirmation. The server enforces it and says what would be lost.
- Retrying an agent command with the same command ID is safe. It returns the first receipt.

Built on React Flow, Yjs, and Hocuspocus. The web app runs on TanStack Start, the backend on Elysia and
Bun, and canvases are stored in PostgreSQL.

## Run

Needs Node.js, Bun, and pnpm at the versions in `.node-version`, `.bun-version`, and `package.json`.

```bash
pnpm install
docker compose up -d   # PostgreSQL
pnpm db:migrate
pnpm dev               # http://localhost:3000/canvas
```

To see two people on one canvas, open http://localhost:3000/canvas?user=alice in one window and
http://localhost:3000/canvas?user=bob in another.

## Connect an agent

With `pnpm dev` running:

```bash
claude mcp add --transport http flowpocus http://localhost:3001/mcp
```

Then open a canvas and ask Claude to change it. When Claude wants to delete something, Claude Code shows you
the question and nothing is deleted until you agree. Clients that cannot show it get a confirmation code
to send back once you have agreed.

The CLI runs the same commands, and `pnpm dev:cli commands list` shows them. The HTTP API is documented at http://localhost:3001/docs.

## Before you deploy

The production build accepts no canvas connections yet: only development mock tokens exist, and it
rejects them. Add a token verifier in `apps/backend/src/collaboration/authentication.ts` first. The HTTP
API and `/mcp` have no authentication at all, so keep them off the public internet.

[ADR 0001](./docs/adr/0001-single-owner-placement.md) (in Chinese) covers running several backend instances.
