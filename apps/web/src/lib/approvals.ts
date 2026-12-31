import { API_URL, authClient } from "./auth"

export interface Approval {
  id: string
  agentName: string
  canvasId: string
  question: string
  status: "pending" | "approved" | "declined" | "used"
}

export type Decision = "approved" | "declined"

const url = `${API_URL}/api/approvals`

export async function listPendingApprovals(): Promise<Approval[]> {
  const { data } = await authClient.$fetch<{ data: Approval[] }>(url)
  return data?.data ?? []
}

export async function getApproval(id: string): Promise<Approval | null> {
  const { data } = await authClient.$fetch<Approval>(`${url}/${encodeURIComponent(id)}`)
  return data
}

export async function decideApproval(id: string, decision: Decision): Promise<Approval | null> {
  const { data } = await authClient.$fetch<Approval>(`${url}/${encodeURIComponent(id)}`, {
    method: "POST",
    body: { decision },
  })
  return data ?? getApproval(id)
}
