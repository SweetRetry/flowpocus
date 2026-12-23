import type { Extension } from "@hocuspocus/server"
import type { SQL } from "drizzle-orm"

export const clusterModes = ["owner", "redis"] as const
export type ClusterMode = (typeof clusterModes)[number]

export interface Cluster {
  placement: CanvasPlacement
  extensions: Extension[]
}

export type CanvasLocation = { kind: "local" } | { kind: "remote"; url: string }

export interface CanvasPlacement {
  route(canvasId: string): Promise<CanvasLocation>
  acquire(canvasId: string): Promise<boolean>
  fence(canvasId: string): SQL | undefined
  release(canvasId: string): Promise<void>
  close(): Promise<void>
}
