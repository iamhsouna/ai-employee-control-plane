export function cx(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(' ')
}

export interface Employee {
  id: string
  name: string
  role: string
  title?: string | null
  status: string
  ctid?: number | null
  ip?: string | null
  model: string
  skills: any[]
  metrics?: any
  lastHeartbeat?: string | null
  currentTaskId?: string | null
  monthlyBudgetUsd?: number | null
  gpu?: boolean
  nodeId?: string | null
  config?: any
}
export interface Task {
  id: string
  objectiveId?: string | null
  projectId?: string | null
  title: string
  description: string
  role?: string | null
  kind: string
  state: string
  attempts: number
  maxRetries: number
  dependsOn: string[]
  assigneeId?: string | null
  output?: string | null
  error?: string | null
  cost: number
  tokens: number
  createdAt: string
  startedAt?: string | null
  finishedAt?: string | null
}
export interface Objective {
  id: string
  prompt: string
  status: string
  projectId?: string | null
  report?: string | null
  error?: string | null
  createdAt: string
  tasks?: Task[]
}
export interface Project {
  id: string
  name: string
  description?: string | null
  remoteUrl?: string | null
  autoPush?: boolean
  lastPushedAt?: string | null
  createdAt: string
}
export interface NodeInfo {
  id: string
  name: string
  pveNode?: string | null
  pveHost: string
  bridge: string
  gateway: string
  ipPrefix: string
  goldenCtid: number
  ctidBase: number
  ctidMax: number
  maxEmployees: number
  status: string
  gpuDevices?: string[]
  labels?: string[]
  _count?: { employees: number }
}
export interface Alert {
  id: string
  severity: string
  type: string
  title: string
  message: string
  acknowledged: boolean
  createdAt: string
}
export interface Event {
  id?: string
  type: string
  message: string
  employeeId?: string | null
  taskId?: string | null
  createdAt?: string
  at?: string
}
export interface Schedule {
  id: string
  name: string
  prompt: string
  cron: string
  description?: string
  projectId?: string | null
  enabled: boolean
  runs: number
  lastRunAt?: string | null
  nextRunAt?: string | null
}
export interface Template {
  id: string
  kind: string
  name: string
  role?: string | null
  description?: string | null
  model?: string | null
  instructions?: string | null
  files?: Record<string, string>
}
export interface UserRec {
  id: string
  email: string
  name?: string | null
  role: string
  provider: string
  lastLoginAt?: string | null
}
export interface AuditEntry {
  id: string
  actor: string
  role?: string | null
  action: string
  status?: number | null
  createdAt: string
}
export interface BackupRec {
  id: string
  kind: string
  target?: string | null
  sizeBytes: number
  status: string
  error?: string | null
  createdAt: string
}
export interface Bucket {
  key: string
  cost: number
  tokens: number
  requests: number
}
export interface UsageSummary {
  monthCost: number
  dayCost: number
  monthTokens: number
  dayTokens: number
  requests: number
  byModel: Bucket[]
  byEmployee: Bucket[]
  byProject: Bucket[]
  byDay: Bucket[]
  budgets: { monthlyUsd: number | null; dailyUsd: number | null; enforce: boolean }
}
export interface PerfStat {
  employeeId: string
  name: string
  role: string
  model: string
  done: number
  failed: number
  successRate: number
  avgSeconds: number
  cost: number
  tokens: number
}
export interface TreeNodeRec {
  name: string
  path: string
  type: 'file' | 'dir'
  size: number
}
export interface Commit {
  hash: string
  author: string
  date: string
  subject: string
}

export function timeAgo(iso?: string | null): string {
  if (!iso) return '—'
  const d = new Date(iso).getTime()
  const s = Math.max(0, Math.floor((Date.now() - d) / 1000))
  if (s < 60) return `${s}s ago`
  if (s < 3600) return `${Math.floor(s / 60)}m ago`
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`
  return `${Math.floor(s / 86400)}d ago`
}
export function clock(iso?: string | null): string {
  if (!iso) return ''
  return iso.slice(11, 19)
}
export function fmtBytes(n?: number): string {
  const b = n || 0
  if (b < 1024) return `${b} B`
  if (b < 1024 ** 2) return `${(b / 1024).toFixed(1)} KB`
  if (b < 1024 ** 3) return `${(b / 1024 ** 2).toFixed(1)} MB`
  return `${(b / 1024 ** 3).toFixed(2)} GB`
}
export function fmtDuration(sec?: number): string {
  const s = Math.round(sec || 0)
  if (s < 60) return `${s}s`
  if (s < 3600) return `${Math.floor(s / 60)}m ${s % 60}s`
  return `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`
}
export function fmtTokens(n?: number): string {
  const v = n || 0
  if (v < 1000) return String(v)
  if (v < 1e6) return `${(v / 1000).toFixed(1)}k`
  return `${(v / 1e6).toFixed(2)}M`
}

type Tone = 'success' | 'warn' | 'danger' | 'info' | 'neutral' | 'primary'
export function employeeTone(status: string): Tone {
  if (status === 'online') return 'success'
  if (status === 'busy') return 'info'
  if (status === 'provisioning' || status === 'recycling') return 'warn'
  if (status === 'error') return 'danger'
  return 'neutral'
}
export function taskTone(state: string): Tone {
  if (state === 'done') return 'success'
  if (state === 'running' || state === 'assigned') return 'info'
  if (state === 'failed') return 'danger'
  if (state === 'blocked') return 'warn'
  return 'neutral'
}
export function objectiveTone(status: string): Tone {
  if (status === 'done') return 'success'
  if (status === 'running' || status === 'planning') return 'info'
  if (status === 'failed') return 'danger'
  return 'neutral'
}
export function severityTone(s: string): Tone {
  if (s === 'critical') return 'danger'
  if (s === 'warning') return 'warn'
  return 'info'
}
