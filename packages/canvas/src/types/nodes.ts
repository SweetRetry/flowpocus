export interface TextNodeData extends Record<string, unknown> {
  label?: string
  content?: string
}

export interface ImageNodeData extends Record<string, unknown> {
  label?: string
  imageUrl?: string
  width?: number
  height?: number
}

export interface VideoNodeData extends Record<string, unknown> {
  label?: string
  videoUrl?: string
  width?: number
  height?: number
}
