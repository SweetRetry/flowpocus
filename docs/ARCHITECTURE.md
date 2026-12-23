# Flowpocus 实时协同架构

## 技术栈

| 层级 | 技术选型 |
|------|----------|
| **前端框架** | TanStack Start (Vite) + React 19 |
| **图形编辑器** | @xyflow/react (React Flow) |
| **CRDT 算法** | Yjs |
| **WebSocket 客户端** | @hocuspocus/provider |
| **后端框架** | Elysia on Bun（原生 WebSocket） |
| **协同服务器** | Hocuspocus 4 |
| **数据库** | PostgreSQL (node-postgres) + Drizzle ORM |
| **多实例** | 默认每个画布单一 owner（数据库租约 + 实例间转发），可选 Redis Pub/Sub |
| **构建** | Turborepo；web 用 `vite build`，产物由 srvx 在 Node 上运行，backend 用 `bun build`，CLI 用 tsdown 打包 |
| **类型检查** | tsrs（TypeScript 7 的 Rust 移植） |
| **Redis 客户端** | ioredis，版本范围跟随 `@hocuspocus/extension-redis` 的依赖，不单独升级 |

## 目录结构

```
flowpocus/
├── apps/
│   ├── backend/                     # Elysia (Bun) + Hocuspocus 后端
│   │   └── src/
│   │       ├── index.ts             # 入口 (HTTP + WebSocket 接入)
│   │       ├── commands/            # Server-owned Canvas Commands
│   │       │   ├── canvas-command.ts # Executor、mutation 与幂等 receipt
│   │       │   └── service.ts       # Hocuspocus direct connection 生命周期
│   │       ├── collaboration/
│   │       │   ├── authentication.ts # 令牌校验，生产环境未接入校验器前一律拒绝
│   │       │   └── hocuspocus.ts    # routeCanvas、owner 租约、Database extension、持久化
│   │       ├── mcp/
│   │       │   └── server.ts        # 由 command contract 生成 MCP tools
│   │       ├── routes/              # Elysia API 路由
│   │       │   ├── health.ts
│   │       │   ├── canvases.ts      # Canvas CRUD
│   │       │   ├── commands.ts      # Command discovery/execute HTTP adapter
│   │       │   └── mcp.ts           # Streamable HTTP MCP 入口
│   │       ├── placement/           # 多实例模式: owner 租约 / Redis (见 docs/adr/0001)
│   │       └── lib/
│   │           └── logger.ts
│   ├── cli/                         # 只调用 server contract 的 agent CLI
│   └── web/                         # TanStack Start 前端
│       └── src/
│           ├── router.tsx           # 路由配置，查询参数按纯字符串读写（?user=1 不会变成数字）
│           ├── routeTree.gen.ts     # 由 Vite 插件生成并提交，不手改
│           ├── routes/
│           │   ├── __root.tsx       # HTML 外壳、主题、404
│           │   ├── index.tsx        # 首页
│           │   ├── canvas.index.tsx # 重定向到 /canvas/showcase
│           │   └── canvas.$canvasId.tsx # 画布页
│           ├── styles/app.css       # 引入 packages/ui 的主题并设定字体
│           ├── components/canvas/
│           │   └── canvas-editor.tsx
│           ├── hooks/collaboration/ # Yjs 协同 hook
│           │   ├── use-yjs-collaboration.ts # 订阅 canvas session 的 React hook
│           │   ├── canvas-session.ts # 一张画布的连接、本地 state 与撤销，有订阅者才连接
│           │   ├── shared-elements.ts # 共享数据与本地视图状态的划分
│           │   └── types.ts
│           └── lib/auth.ts          # 开发用 mock token
└── packages/
    ├── canvas/                      # React Flow 节点、插件与 hooks
    │   └── src/
    │       ├── components/nodes/    # text / image / video 节点
    │       ├── components/plugins/  # toolbar、user-cursors、connection-status、focus overlay
    │       ├── hooks/               # 快捷键、focus mode
    │       └── lib/node-factory.ts
    ├── commands/                    # 共享 Zod command contracts
    │   └── src/
    │       ├── canvas.ts            # Input、request、receipt 与 metadata
    │       └── ids.ts               # base62 短 ID
    ├── database/                    # Drizzle + PostgreSQL
    │   └── src/
    │       ├── client.ts
    │       └── schema/canvases.ts
    └── ui/                          # shadcn/ui (Base UI) 组件与主题 token
```

## 核心设计模式

### 1. 双向同步与循环阻断

```
React Flow onNodesChange / onEdgesChange
        │ update = (current) => changes.applyTo(current)
        ▼
updateNodes(update) / updateEdges(update)
  ├─ setState                  (对 canvas session 的本地 state 执行 update)
  ▼
Y.Doc.transact(fn, origin: clientId)
  ├─ 对 Y.Doc 当前内容再执行一次 update
  ├─ 去掉 selected / dragging / resizing / measured 等本地视图状态
  ├─ JSON 比较，跳过未变化的节点和边
  └─ 删除被 update 移除的 id
        │
        ▼
Y.Map.observe(transaction)
  └─ origin === clientId 时跳过，只把远端变更写回本地 state
```

**关键点**：
- 写入接收更新函数，不接收数组。本地 state 会落后于 Y.Doc，把它的数组整份写回，会替所有人删掉刚到达的节点
- 同一个更新函数先作用于本地 state，再同步作用于 Y.Doc，没有额外的防抖层
- 共享数据与本地视图状态由 `shared-elements.ts` 划分：写入时剔除本地视图状态，读回远端变更时保留自己的那份。`measured` 若进入共享文档，别人的浏览器测量一次就会覆盖作者的写入，作者便撤销不了自己的节点
- 选中状态另走 awareness，让其他人看到
- 逐项 JSON 比较，未变化的条目不产生 Yjs update
- Yjs 事务标记 `origin: clientId`，`observe` 回调据此跳过自身产生的变更，阻断循环

### 2. 隔离的撤销/重做 (Scoped Undo)

```typescript
const undoManager = new Y.UndoManager([nodesMap, edgesMap], {
  trackedOrigins: new Set([clientId]),  // 只追踪当前用户
})
```

用户 A 的 Undo 不会影响用户 B 的修改。

### 3. 双写存储策略 (CQRS-Lite)

| 字段 | 类型 | 用途 |
|------|------|------|
| `nodes/edges` | JSON | **读模型** - HTTP API 快速查询、首屏渲染 |
| `yjsUpdate` | BLOB | **写模型** - CRDT 二进制状态 (Source of Truth) |

```typescript
// store 回调中同时写入两套数据
await db.update(canvases).set({
  nodes: Array.from(nodesMap.values()),    // JSON 读模型
  edges: Array.from(edgesMap.values()),
  yjsUpdate: Buffer.from(state),            // 二进制写模型
  version: sql`${canvases.version} + 1`,    // 单调修订号，原子自增
})
```

### 4. WebSocket 接入

后端跑在 Bun 上，`/collaboration/:canvasId` 由 Elysia 的 `.ws()` 直接使用 Bun 原生
WebSocket，不经过 `ws` 兼容层。Hocuspocus 4 的 `handleConnection` 只要求 socket 具备
`send`/`close`/`readyState`，Bun 的 `ServerWebSocket` 原样满足；它接收 web 标准 `Request`，
并把消息与关闭事件交给集成方转发。

Elysia 的 ws handler 被所有连接共享，所以每条连接的状态挂在 `ws.raw` 上（`WeakMap`）。
定位 owner 是异步的，帧先排在一个 `Promise<Peer>` 后面，保证顺序：

```typescript
.ws("/collaboration/:canvasId", {
  open(ws) {
    // 本地 owner → hocuspocus.handleConnection(ws.raw, request, ...)；远端 owner → relayToOwner
    peers.set(ws.raw, openPeer(ws.raw, ws.data.request, ws.data.params.canvasId, token))
  },
  message(ws, message) {
    forward(ws.raw, (peer) => peer.send(message))
  },
  close(ws, code, reason) {
    forward(ws.raw, (peer) => peer.close(code, reason))
  },
})
```

Hocuspocus 3 只接受 `ws` 库的 socket，这是早期在 Bun 上跑不起来的原因；Hocuspocus 4 去掉了这个限制。

Hocuspocus 4 不再发送 WebSocket 层 ping，连接靠入站消息保活。客户端 awareness 约每 15 秒
续期一次，低于服务端 30 秒的空闲超时。

### 5. Server-owned Canvas Commands

Canvas command 的 Zod schema 与 request/receipt type 维护在 `packages/commands`；executor、业务
校验、幂等和 mutation 只维护在 server。HTTP 与 `apps/cli` 都是 transport adapter，不接收任意
Y.Doc updater，也不复制 command 实现。

| 层 | 所有权 |
|---|---|
| `packages/commands` | command name、Zod input/request/receipt schema、description |
| `apps/backend/src/commands` | executor、业务状态变更、幂等、direct connection 生命周期、agent 光标 |
| `apps/backend/src/routes/commands.ts` | HTTP decoding、错误到 status code 的映射 |
| `apps/backend/src/mcp/server.ts` | 由 command contract 生成 MCP tool，错误映射为 `isError` tool result |
| `apps/cli` | Commander UX（含 `--agent-name`/`--agent-color`）、transport-level Zod validation、HTTP 调用与 JSON 输出 |

实现见 `apps/backend/src/commands/service.ts`。它先用 `routeCanvas` 占住画布：owner 在远端就调用 owner 的 HTTP 接口，
在本地就通过 Hocuspocus `openDirectConnection` 写入当前 Y.Doc，因此在线浏览器会收到相同的
协同更新，Database extension 也沿同一生命周期持久化。`commandId` 记录在 Y.Doc：相同请求可
安全重放，不同 payload 复用同一 ID 会被拒绝。

```text
Local Agent -> apps/cli -> HTTP command route -> server command registry
                                               -> Hocuspocus direct connection
                                               -> Y.Doc -> broadcast + persistence
```

### 6. 在场感知 (Awareness) 与 Agent 光标

用户光标、选中状态都走 Yjs awareness，不进入共享文档。状态形如
`{ user: { id, name, color, kind }, cursor, selection, activity }`，`cursor` 是 flow 坐标，
`kind` 区分真人 (`user`) 与 agent。

- 浏览器端：鼠标位置用 `screenToFlowPosition` 转成 flow 坐标，最多每 40ms 发一次；离开画布时立即发 `null`。
- 渲染：`UserCursors` 放在 React Flow 的 `ViewportPortal` 里，用 flow 坐标定位并按 `1 / zoom` 反向缩放，平移缩放时光标不漂移。
- Agent 光标：命令没有浏览器连接，所以由 server 在 `document.awareness` 上为一个没有 socket 的 client ID 写状态（`apps/backend/src/commands/presence.ts`）。
  client ID 由 `canvasId + agent name` 哈希得到，同名 agent 复用同一个光标；调用方通过请求里可选的 `agent: { name, color, model, avatarUrl }` 认领自己的身份，缺省为 `Agent`。
  身份由 agent 自报，server 无法验证。`model` 会显示在光标标签上，并在没给 `color` 时按型号家族取色；`avatarUrl` 必须是 HTTPS，加载失败回退为首字母头像。
  浏览器会直接请求这个 URL（带 `no-referrer`），所以它能向所有观看者暴露其 IP，部署到不可信调用方时应改为白名单或代理。MCP 工具的参数说明会要求模型填写自己的名字和型号。
- 动作编排：有人在看时，命令先把光标从入场点滑到目标位置并显示 `activity`（约 1 秒），再执行 mutation，完成后选中新节点，停留 4 秒后离场。
  滑动动画由浏览器 CSS transition 完成，server 只发起点和终点。
- 不增加无观众的延迟：没有任何 WebSocket 连接时直接跳过；重放的 `commandId` 也不做动作。
- Agent 光标不是 Canvas Command：它不写 `_serverCommands`，也不进入 Y.Doc 持久化，状态过期后自然消失（awareness 另有 30 秒超时兜底）。

## API 端点

| 方法 | 路径 | 描述 |
|------|------|------|
| GET | `/health` | 健康检查 |
| GET | `/docs` | Swagger UI |
| GET | `/openapi.json` | OpenAPI 描述 |
| GET | `/api/canvases` | 列出所有画布 |
| POST | `/api/canvases` | 创建画布 |
| GET | `/api/canvases/:id` | 获取画布详情 (JSON 读模型，可能滞后) |
| GET | `/api/canvases/:id/document` | 从 owner 读取 live nodes/edges |
| PATCH | `/api/canvases/:id` | 更新画布元数据 |
| DELETE | `/api/canvases/:id` | 删除画布 |
| GET | `/api/commands` | 查询 server command 及其 input schema |
| POST | `/api/commands/:canvasId` | 执行 typed Canvas Command |
| POST | `/mcp` | MCP Streamable HTTP 入口 (stateless, JSON response) |
| WS | `/collaboration/:canvasId` | WebSocket 协同入口 |

## 运行

```bash
# 安装依赖，启动 PostgreSQL 并执行 migration
pnpm install
docker compose up -d
pnpm db:migrate

# 开发模式
pnpm dev

# 访问
# - 前端: http://localhost:3000
# - 后端: http://localhost:3001
# - 画布: http://localhost:3000/canvas/{canvasId}
```

本地 Agent 可先发现 schema，再用 CLI 创建与协同客户端等价的节点：

```bash
pnpm dev:cli commands list
pnpm dev:cli commands execute create_node \
  --canvas-id <canvasId> \
  --command-id <stable-command-id> \
  --input '{"type":"text","position":{"x":120,"y":80},"content":"Agent note"}'
```

远程 Agent 也可以通过 MCP 连接同一条 server command 路径。`/mcp` 暴露 `list_canvases`、
`get_canvas` (读取 live Y.Doc) 以及 `packages/commands` 中每个 command 对应的 tool：

```bash
claude mcp add --transport http flowpocus http://localhost:3001/mcp
```

## 多实例

`CLUSTER_MODE` 选择多实例模式，默认 `owner`。

**owner 模式。** 每个画布同一时刻只在一个实例（owner）上加载。owner 在 `canvas_leases` 表里持有租约，每 10 秒续约一次，30 秒不续即过期。其他实例收到该画布的 WebSocket 时原样转发到 owner；收到 Canvas Command 或 live 读时调用 owner 的 HTTP 接口。决策与回退到 Redis 的条件见 `docs/adr/0001-single-owner-placement.md`。

**路由即占位，卸载不删租约。** 打开文档前先调用 `route`：画布没有存活的 owner 时，它用一条 UPSERT 原子地把租约占给本实例，所以两个实例同时打开同一个画布只会有一个在本地加载。文档卸载后只停止续约，租约在 TTL 内自然过期，期间到达任何实例的连接仍然转发到原 owner。如果改成卸载时删除租约，这条 DELETE 会和同实例重新加载时的占位竞争，可能在加载途中把画布让给别的实例。实例优雅退出时 `close()` 仍会立即删除自己的全部租约。

每个实例需要唯一的 `INSTANCE_ID`，以及其他实例可访问的 `INSTANCE_URL`：

```bash
PORT=3001 INSTANCE_ID=a INSTANCE_URL=http://10.0.0.5:3001 pnpm dev:backend
PORT=3001 INSTANCE_ID=b INSTANCE_URL=http://10.0.0.6:3001 pnpm dev:backend
```

负载均衡可选择按 `/collaboration/:canvasId` 路径做一致性哈希，减少转发；正确性不依赖它。

**redis 模式。** 每个实例都直接加载收到的画布，副本之间通过 Redis Pub/Sub 同步，`store` 由 Redis 扩展的锁串行化。适合单个画布超出一个实例容量、或实例之间网络不通的部署。

```bash
CLUSTER_MODE=redis REDIS_URL=redis://localhost:6379 pnpm dev:backend
```

同一集群内所有实例必须使用同一种模式。

## 代码里看不出的约束

源码不写注释，这里每条一行，只收名称、类型和测试都表达不了的理由。

- `ownershipExtension` 排在 Database extension 之前：加载时必须先占到租约，再从数据库读状态。
- 实例关闭时先断开连接并等文档存盘卸载，最后才释放租约；顺序反过来，存盘会因为租约已不在而被跳过。
- 租约丢失后存盘匹配不到行，只记告警不报错：仍连着的客户端重连后会把这些编辑带给新 owner。
- Agent 光标的 awareness clock 取墙上时间：后端重启后，新状态仍要比浏览器记住的旧状态新。
- `createTestDatabase` 要在第一次查询之前调用：node-postgres 在建立每条连接时才读取 `PGOPTIONS`。
- CLI 打包设 `fixedExtension: false`，产物才叫 `dist/index.js`，与 `bin` 路径一致。
- 首页的 GitHub 图标取自 Simple Icons（CC0），因为 lucide-react 1.0 去掉了品牌图标。
