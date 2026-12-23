# Flowpocus

Real-time collaborative canvas that humans and AI agents edit together. People work in the browser; agents
connect through an MCP server, a CLI, or HTTP, and every change goes through the same typed, server-owned
canvas commands. Built on React Flow, Yjs, and Hocuspocus.

[![CI](https://github.com/SweetRetry/flowpocus/actions/workflows/ci.yml/badge.svg)](https://github.com/SweetRetry/flowpocus/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)

## Run

Needs Node.js, Bun, and pnpm at the versions in `.node-version`, `.bun-version`, and `package.json`.

```bash
pnpm install
docker compose up -d   # PostgreSQL
pnpm db:migrate
pnpm dev               # http://localhost:3000/canvas
```

## Connect an agent

```bash
claude mcp add --transport http flowpocus http://localhost:3001/mcp
pnpm dev:cli --help
```

## Before you deploy

The production build accepts no canvas connections yet: only development mock tokens exist, and it
rejects them. Add a token verifier in `apps/backend/src/collaboration/authentication.ts` first. The HTTP
API and `/mcp` have no authentication at all, so keep them off the public internet.

[ADR 0001](./docs/adr/0001-single-owner-placement.md) covers running several backend instances.
