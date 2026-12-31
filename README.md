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
- An agent can only ask to delete. The person it acts for approves in the browser, on the canvas or on a page the
  agent links to. An agent cannot approve its own request, and an approval works once, for exactly what was shown.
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

Create an account when it asks. To see two people on one canvas, open it again in a private window with a second
account.

## Connect an agent

With `pnpm dev` running:

```bash
claude mcp add --transport http flowpocus http://localhost:3001/mcp
```

Run `/mcp` in Claude Code to sign in. Then open a canvas and ask Claude to change it. When it wants to delete
something, a card appears on your canvas and Claude Code offers to open the same question in your browser.

The CLI runs the same commands after `pnpm dev:cli login`, and `pnpm dev:cli commands list` shows them. The HTTP
API is documented at http://localhost:3001/docs.

## Before you deploy

This is a demo. Everyone who signs in can open and change every canvas, email addresses are not verified, and any
program can register itself as an agent.

Set `BETTER_AUTH_SECRET`, `PUBLIC_URL` (the backend), and `WEB_URL` (the web app) on the backend, and
`VITE_API_URL` when building the web app. Several backend instances share one `PUBLIC_URL`.

[ADR 0001](./docs/adr/0001-single-owner-placement.md) (in Chinese) covers running several backend instances.
