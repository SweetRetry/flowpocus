import { defineConfig } from "tsdown"

export default defineConfig({
  entry: ["src/index.ts"],
  fixedExtension: false,
  dts: false,
  deps: { alwaysBundle: ["@workspace/commands"] },
})
