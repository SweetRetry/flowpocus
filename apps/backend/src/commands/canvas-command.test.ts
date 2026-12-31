import assert from "node:assert/strict"
import { describe, it } from "node:test"
import { confirmationDetailsSchema } from "@workspace/commands"
import * as Y from "yjs"
import { executeCanvasCommandInDocument } from "./canvas-command"
import { CanvasCommandError } from "./errors"

const request = {
  commandId: "command-1",
  name: "create_node",
  input: {
    type: "text",
    position: { x: 10, y: 20 },
    label: "Agent note",
    content: "Created through the server command path",
  },
}

describe("executeCanvasCommandInDocument", () => {
  it("创建节点并在同一份 Y.Doc 中记录 receipt", () => {
    const document = new Y.Doc()

    const receipt = executeCanvasCommandInDocument(document, "canvas-1", request)

    const { nodeId } = receipt.result
    assert.ok(typeof nodeId === "string")
    assert.equal(receipt.replayed, false)
    assert.match(nodeId, /^[0-9A-Za-z]{8}$/)
    assert.deepEqual(document.getMap("nodes").get(nodeId), {
      id: nodeId,
      type: "text",
      position: { x: 10, y: 20 },
      width: 240,
      height: 160,
      data: {
        label: "Agent note",
        content: "Created through the server command path",
      },
    })
    assert.equal(document.getMap("_serverCommands").has("command-1"), true)
  })

  it("相同 commandId 与 payload 重放时不重复创建", () => {
    const document = new Y.Doc()
    const first = executeCanvasCommandInDocument(document, "canvas-1", request)

    const replay = executeCanvasCommandInDocument(document, "canvas-1", request)

    assert.deepEqual(replay, { ...first, replayed: true })
    assert.equal(document.getMap("nodes").size, 1)
  })

  it("拒绝使用相同 commandId 提交不同 payload", () => {
    const document = new Y.Doc()
    executeCanvasCommandInDocument(document, "canvas-1", request)

    assert.throws(
      () =>
        executeCanvasCommandInDocument(document, "canvas-1", {
          ...request,
          input: { ...request.input, content: "Different" },
        }),
      (error) => error instanceof CanvasCommandError && error.code === "COMMAND_ID_CONFLICT"
    )
  })

  it("与 Object 内建属性同名的命令按未知命令拒绝", () => {
    assert.throws(
      () =>
        executeCanvasCommandInDocument(new Y.Doc(), "canvas-1", {
          ...request,
          name: "constructor",
        }),
      (error) => error instanceof CanvasCommandError && error.code === "COMMAND_NOT_FOUND"
    )
  })
})

function openCanvas() {
  const document = new Y.Doc()
  let calls = 0
  const run = (name: string, input: object, confirmation?: string) =>
    executeCanvasCommandInDocument(document, "canvas-1", {
      commandId: `call-${calls++}`,
      name,
      input,
      confirmation,
    })
  const refusal = (name: string, input: object, confirmation?: string) => {
    try {
      run(name, input, confirmation)
    } catch (error) {
      if (error instanceof CanvasCommandError) return error
      throw error
    }
    throw new Error(`${name} was not refused`)
  }
  const ids = (kind: "nodes" | "edges") => Array.from(document.getMap(kind).keys()).sort()

  for (const id of ["a", "b", "c"]) {
    run("create_node", { type: "text", id, position: { x: 0, y: 0 }, label: id, content: id })
  }
  run("create_edge", { id: "ab", source: "a", target: "b" })
  run("create_edge", { id: "bc", source: "b", target: "c" })
  return { document, run, refusal, ids }
}

const confirmationIn = (error: CanvasCommandError) =>
  confirmationDetailsSchema.parse(error.details).confirmation

describe("编辑节点和连线", () => {
  it("只改传入的字段，其余内容保留", () => {
    const { document, run } = openCanvas()

    run("update_node", { nodeId: "a", position: { x: 5, y: 6 }, content: "new" })
    run("update_edge", { edgeId: "ab", label: "then" })

    assert.deepEqual(document.getMap("nodes").get("a"), {
      id: "a",
      type: "text",
      position: { x: 5, y: 6 },
      width: 240,
      height: 160,
      data: { label: "a", content: "new" },
    })
    assert.deepEqual(document.getMap("edges").get("ab"), {
      id: "ab",
      source: "a",
      target: "b",
      label: "then",
    })
  })

  it("拒绝会留下坏数据的改动", () => {
    const { refusal } = openCanvas()

    assert.equal(
      refusal("update_node", { nodeId: "a", imageUrl: "https://example.com/a.png" }).code,
      "INVALID_COMMAND_INPUT"
    )
    assert.equal(refusal("update_node", { nodeId: "gone", label: "x" }).code, "NODE_NOT_FOUND")
    assert.equal(refusal("create_edge", { source: "a", target: "gone" }).code, "NODE_NOT_FOUND")
    assert.equal(refusal("create_edge", { source: "a", target: "b" }).code, "EDGE_EXISTS")
    assert.equal(refusal("update_edge", { edgeId: "ab", target: "gone" }).code, "NODE_NOT_FOUND")
  })
})

describe("删除需要确认", () => {
  it("第一次只说明会删什么，带上确认码后才连同相连的边一起删除", () => {
    const { run, refusal, ids } = openCanvas()

    const asked = refusal("delete_nodes", { nodeIds: ["b"] })

    assert.equal(asked.code, "CONFIRMATION_REQUIRED")
    assert.equal(
      asked.message,
      'Delete 1 node ("b") and 2 connected edges from canvas canvas-1? This cannot be undone.'
    )
    assert.deepEqual(ids("nodes"), ["a", "b", "c"])

    run("delete_nodes", { nodeIds: ["b"] }, confirmationIn(asked))

    assert.deepEqual(ids("nodes"), ["a", "c"])
    assert.deepEqual(ids("edges"), [])
  })

  it("确认后内容又变了，或者拿去删别的节点，确认码作废", () => {
    const { run, refusal, ids } = openCanvas()
    const confirmation = confirmationIn(refusal("delete_nodes", { nodeIds: ["a"] }))

    assert.equal(
      refusal("delete_nodes", { nodeIds: ["c"] }, confirmation).code,
      "CONFIRMATION_REQUIRED"
    )
    run("update_node", { nodeId: "a", content: "someone kept writing" })
    assert.equal(
      refusal("delete_nodes", { nodeIds: ["a"] }, confirmation).code,
      "CONFIRMATION_REQUIRED"
    )
    assert.deepEqual(ids("nodes"), ["a", "b", "c"])
  })

  it("删除连线也要确认，并保留两端的节点", () => {
    const { run, refusal, ids } = openCanvas()

    const asked = refusal("delete_edges", { edgeIds: ["ab"] })
    assert.equal(asked.code, "CONFIRMATION_REQUIRED")
    run("delete_edges", { edgeIds: ["ab"] }, confirmationIn(asked))

    assert.deepEqual(ids("edges"), ["bc"])
    assert.deepEqual(ids("nodes"), ["a", "b", "c"])
  })
})
