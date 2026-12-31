import assert from "node:assert/strict"
import { describe, it } from "node:test"
import type { CanvasCommandRequest } from "@workspace/commands"
import * as Y from "yjs"
import type { AllowLoss } from "./approvals"
import { executeCanvasCommandInDocument } from "./canvas-command"
import { CanvasCommandError } from "./errors"

const execute = (document: Y.Doc, canvasId: string, request: CanvasCommandRequest) =>
  executeCanvasCommandInDocument(document, canvasId, request, () => undefined)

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

    const receipt = execute(document, "canvas-1", request)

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
    const first = execute(document, "canvas-1", request)

    const replay = execute(document, "canvas-1", request)

    assert.deepEqual(replay, { ...first, replayed: true })
    assert.equal(document.getMap("nodes").size, 1)
  })

  it("拒绝使用相同 commandId 提交不同 payload", () => {
    const document = new Y.Doc()
    execute(document, "canvas-1", request)

    assert.throws(
      () =>
        execute(document, "canvas-1", {
          ...request,
          input: { ...request.input, content: "Different" },
        }),
      (error) => error instanceof CanvasCommandError && error.code === "COMMAND_ID_CONFLICT"
    )
  })

  it("与 Object 内建属性同名的命令按未知命令拒绝", () => {
    assert.throws(
      () =>
        execute(new Y.Doc(), "canvas-1", {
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
  const run = (name: string, input: object, allowLoss: AllowLoss = () => undefined) =>
    executeCanvasCommandInDocument(
      document,
      "canvas-1",
      { commandId: `call-${calls++}`, name, input },
      allowLoss
    )
  const refusal = (name: string, input: object) => {
    try {
      run(name, input)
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

describe("删除", () => {
  it("先说明会失去什么，没有得到允许就什么都不改", () => {
    const { run, ids } = openCanvas()
    const questions: string[] = []
    const refuse: AllowLoss = ({ question }) => {
      questions.push(question)
      throw new Error("refused")
    }

    assert.throws(() => run("delete_nodes", { nodeIds: ["b"] }, refuse), /refused/)
    assert.throws(() => run("delete_edges", { edgeIds: ["ab"] }, refuse), /refused/)

    assert.deepEqual(questions, [
      'Delete 1 node ("b") and 2 connected edges from canvas canvas-1?',
      'Delete 1 edge ("a" to "b") from canvas canvas-1?',
    ])
    assert.deepEqual(ids("nodes"), ["a", "b", "c"])
    assert.deepEqual(ids("edges"), ["ab", "bc"])
  })

  it("删除节点会带走相连的边，删除连线会保留两端的节点", () => {
    const first = openCanvas()
    first.run("delete_nodes", { nodeIds: ["b"] })
    assert.deepEqual(first.ids("nodes"), ["a", "c"])
    assert.deepEqual(first.ids("edges"), [])

    const second = openCanvas()
    second.run("delete_edges", { edgeIds: ["ab"] })
    assert.deepEqual(second.ids("nodes"), ["a", "b", "c"])
    assert.deepEqual(second.ids("edges"), ["bc"])
  })
})
