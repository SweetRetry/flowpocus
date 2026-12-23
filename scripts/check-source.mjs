import { execFileSync } from "node:child_process"
import { existsSync, readFileSync } from "node:fs"
import { parseSync, Visitor } from "oxc-parser"

const CSS = /\.css$/
const SOURCE = /\.(ts|tsx|mts|cts|js|jsx|mjs|cjs)$/
const GENERATED = /(^|\/)routeTree\.gen\.ts$/

const NO_COMMENT =
  "Comments are not allowed, including lint and type suppressions. Say it with a name, a type, or a test. A reason the code cannot show gets one line in the matching decision in docs/adr."
const NO_TYPE_PREDICATE =
  "Type predicates are unchecked assertions. Parse with a Zod schema, look the value up, or narrow it inline."
const NO_DEFINITE =
  "Definite assignment (!:) is an unchecked assertion. Initialize the value or type it as possibly undefined."
const NO_UNDECLARED_ENV =
  "Turborepo hides environment variables it does not know. Add this one to turbo.json (dev passThroughEnv, and test env if tests read it)."

const { dev, test } = JSON.parse(readFileSync("turbo.json", "utf8")).tasks
const DECLARED_ENV = new Set(["NODE_ENV", ...dev.passThroughEnv, ...test.env])

const requested = process.argv.slice(2)
const tracked = () =>
  execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard"], {
    encoding: "utf8",
  }).split("\n")

const files = (requested.length > 0 ? requested : tracked()).filter(
  (file) => (SOURCE.test(file) || CSS.test(file)) && !GENERATED.test(file) && existsSync(file)
)

function inspectCss(source) {
  const withoutStrings = source.replace(/"[^"\n]*"|'[^'\n]*'/g, (text) => " ".repeat(text.length))
  return Array.from(withoutStrings.matchAll(/\/\*/g), ({ index }) => ({
    start: index,
    message: NO_COMMENT,
  }))
}

function inspectScript(file, source) {
  const { program, comments, errors } = parseSync(file, source)
  if (errors.length > 0) throw new Error(`${file} does not parse: ${errors[0].message}`)
  const found = comments.map(({ start }) => ({ start, message: NO_COMMENT }))
  const written = new Set()
  const reject = (message) => (node) => found.push({ start: node.start, message })
  new Visitor({
    AssignmentExpression: ({ left }) => written.add(left.start),
    MemberExpression: (node) => {
      const isEnv = source.slice(node.object.start, node.object.end) === "process.env"
      if (!isEnv || written.has(node.start)) return
      if (!DECLARED_ENV.has(node.computed ? node.property.value : node.property.name)) {
        reject(NO_UNDECLARED_ENV)(node)
      }
    },
    TSTypePredicate: reject(NO_TYPE_PREDICATE),
    VariableDeclarator: (node) => node.definite && reject(NO_DEFINITE)(node),
    PropertyDefinition: (node) => node.definite && reject(NO_DEFINITE)(node),
  }).visit(program)
  return found
}

const findings = files.flatMap((file) => {
  const source = readFileSync(file, "utf8")
  const found = CSS.test(file) ? inspectCss(source) : inspectScript(file, source)
  return found.map(({ start, message }) => {
    const before = source.slice(0, start).split("\n")
    return `${file}:${before.length}:${before.at(-1).length + 1} ${message}`
  })
})

if (findings.length > 0) {
  console.error(findings.join("\n"))
  process.exit(1)
}
