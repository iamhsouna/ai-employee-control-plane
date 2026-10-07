import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { api, getToken, login, setToken } from './api'

/* ---------------------------------- types --------------------------------- */
interface Employee {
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
  config?: any
}
interface Task {
  id: string
  objectiveId?: string | null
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
  createdAt: string
  startedAt?: string | null
  finishedAt?: string | null
}
interface Objective {
  id: string
  prompt: string
  status: string
  report?: string | null
  error?: string | null
  createdAt: string
  tasks?: Task[]
  projectId?: string | null
}
interface Ev {
  type: string
  message: string
  employeeId?: string | null
  taskId?: string | null
  createdAt?: string
  at?: string
}
interface Project {
  id: string
  name: string
  description?: string | null
  remoteUrl?: string | null
  autoPush?: boolean
  lastPushedAt?: string | null
  createdAt: string
}
interface NodeInfo {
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
  labels?: string[]
  _count?: { employees: number }
}
interface Alert {
  id: string
  severity: string
  type: string
  title: string
  message: string
  acknowledged: boolean
  createdAt: string
}
interface Bucket {
  key: string
  cost: number
  tokens: number
  requests: number
}
interface UsageSummary {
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
interface Stat {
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
interface Schedule {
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
  lastObjectiveId?: string | null
  createdAt: string
}
interface UserRec {
  id: string
  email: string
  name?: string | null
  role: string
  provider: string
  lastLoginAt?: string | null
}
interface AuditEntry {
  id: string
  actor: string
  role?: string | null
  action: string
  targetId?: string | null
  status?: number | null
  detail?: any
  createdAt: string
}
interface TemplateRec {
  id: string
  kind: string
  name: string
  role?: string | null
  description?: string | null
  model?: string | null
  instructions?: string | null
  skills?: any[]
  files?: Record<string, string>
}
interface BackupRec {
  id: string
  kind: string
  target?: string | null
  path?: string | null
  sizeBytes: number
  status: string
  error?: string | null
  createdAt: string
}
interface TreeNode {
  name: string
  path: string
  type: 'file' | 'dir'
  size: number
}
interface Commit {
  hash: string
  author: string
  date: string
  subject: string
}

const STATE_COLORS: Record<string, string> = {
  online: 'text-emerald-400 border-emerald-400/40 bg-emerald-400/10',
  busy: 'text-cyan-300 border-cyan-400/40 bg-cyan-400/10',
  provisioning: 'text-amber-300 border-amber-400/40 bg-amber-400/10',
  recycling: 'text-violet-300 border-violet-400/40 bg-violet-400/10',
  error: 'text-rose-400 border-rose-400/40 bg-rose-400/10',
  offline: 'text-slate-400 border-slate-400/40 bg-slate-400/10',
}

const TASK_COLORS: Record<string, string> = {
  done: 'border-emerald-400/50 text-emerald-300 bg-emerald-400/10',
  running: 'border-cyan-400/50 text-cyan-300 bg-cyan-400/10',
  assigned: 'border-sky-400/50 text-sky-300 bg-sky-400/10',
  pending: 'border-slate-500/50 text-slate-300 bg-slate-500/10',
  failed: 'border-rose-400/50 text-rose-300 bg-rose-400/10',
  blocked: 'border-amber-400/50 text-amber-300 bg-amber-400/10',
}

function Badge({ text, cls }: { text: string; cls: string }) {
  return <span className={`rounded-md border px-2 py-0.5 text-[11px] font-mono uppercase tracking-wide ${cls}`}>{text}</span>
}

/* ---------------------------------- login --------------------------------- */
function Login({ onDone }: { onDone: () => void }) {
  const [pw, setPw] = useState('')
  const [err, setErr] = useState('')
  const [sso, setSso] = useState<{ enabled: boolean; issuer?: string }>({ enabled: false })
  useEffect(() => {
    fetch('/api/auth/oidc/config')
      .then((r) => r.json())
      .then(setSso)
      .catch(() => {})
  }, [])
  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    try {
      const t = await login(pw)
      setToken(t)
      onDone()
    } catch {
      setErr('Invalid password')
    }
  }
  return (
    <div className="flex h-full items-center justify-center">
      <form onSubmit={submit} className="card scanlines relative w-96 space-y-4 p-8 shadow-neon">
        <div className="text-center">
          <div className="text-2xl font-semibold tracking-tight text-neon">AI EMPLOYEE</div>
          <div className="text-xs font-mono uppercase tracking-[0.35em] text-slate-400">control plane</div>
        </div>
        <input
          type="password"
          autoFocus
          placeholder="admin password"
          value={pw}
          onChange={(e) => setPw(e.target.value)}
          className="w-full rounded-lg border border-edge bg-ink px-3 py-2 text-sm outline-none focus:border-neon"
        />
        {err && <div className="text-xs text-rose-400">{err}</div>}
        <button className="w-full rounded-lg border border-neon/50 bg-neon/10 py-2 text-sm font-medium text-neon hover:bg-neon/20">
          Authenticate
        </button>
        {sso.enabled && (
          <>
            <div className="text-center text-[10px] font-mono uppercase tracking-widest text-slate-600">or</div>
            <a
              href="/api/auth/oidc/login"
              className="block w-full rounded-lg border border-violet/50 bg-violet/10 py-2 text-center text-sm font-medium text-violet-200 hover:bg-violet/20"
            >
              Sign in with SSO
            </a>
          </>
        )}
      </form>
    </div>
  )
}

/* --------------------------------- metrics -------------------------------- */
function MetricBar({ label, pct, tone = 'neon' }: { label: string; pct: number; tone?: string }) {
  const p = Math.max(0, Math.min(100, pct))
  const color = tone === 'violet' ? 'bg-violet' : 'bg-neon'
  return (
    <div>
      <div className="flex justify-between text-[10px] font-mono text-slate-400">
        <span>{label}</span>
        <span>{p.toFixed(0)}%</span>
      </div>
      <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-edge">
        <div className={`h-full ${color}`} style={{ width: `${p}%` }} />
      </div>
    </div>
  )
}

function BarList({ items }: { items: { label: string; value: number; sub?: string }[] }) {
  const max = Math.max(1, ...items.map((i) => i.value))
  if (!items.length) return <div className="text-[11px] text-slate-600">no data yet</div>
  return (
    <div className="space-y-2">
      {items.map((it, i) => (
        <div key={i}>
          <div className="flex justify-between text-[11px] font-mono text-slate-400">
            <span className="truncate">{it.label}</span>
            <span className="shrink-0">
              {it.value.toLocaleString()} tok {it.sub ? `· ${it.sub}` : ''}
            </span>
          </div>
          <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-edge">
            <div className="h-full bg-gradient-to-r from-neon to-violet" style={{ width: `${(it.value / max) * 100}%` }} />
          </div>
        </div>
      ))}
    </div>
  )
}

function BudgetEditor({
  budgets,
  onSave,
}: {
  budgets: { monthlyUsd: number | null; dailyUsd: number | null; enforce: boolean }
  onSave: (b: any) => void
}) {
  const [monthly, setMonthly] = useState(budgets.monthlyUsd?.toString() ?? '')
  const [daily, setDaily] = useState(budgets.dailyUsd?.toString() ?? '')
  const [enforce, setEnforce] = useState(budgets.enforce)
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        onSave({ monthlyBudgetUsd: monthly === '' ? null : Number(monthly), dailyBudgetUsd: daily === '' ? null : Number(daily), enforce })
      }}
      className="card flex flex-wrap items-end gap-4 p-4"
    >
      <div className="flex flex-col gap-1">
        <span className="text-[10px] font-mono uppercase text-slate-500">monthly budget (usd)</span>
        <input value={monthly} onChange={(e) => setMonthly(e.target.value)} placeholder="unlimited" className="w-40 rounded border border-edge bg-ink px-2 py-1.5 text-sm outline-none focus:border-neon" />
      </div>
      <div className="flex flex-col gap-1">
        <span className="text-[10px] font-mono uppercase text-slate-500">daily budget (usd)</span>
        <input value={daily} onChange={(e) => setDaily(e.target.value)} placeholder="unlimited" className="w-40 rounded border border-edge bg-ink px-2 py-1.5 text-sm outline-none focus:border-neon" />
      </div>
      <label className="flex items-center gap-2 text-[12px] text-slate-300">
        <input type="checkbox" checked={enforce} onChange={(e) => setEnforce(e.target.checked)} className="accent-neon" /> enforce (pause dispatch over budget)
      </label>
      <button className="rounded-lg border border-neon/50 bg-neon/10 px-4 py-2 text-sm text-neon hover:bg-neon/20">Save budgets</button>
    </form>
  )
}

function severityCls(s: string) {
  return s === 'critical'
    ? 'text-rose-300 border-rose-400/40 bg-rose-400/10'
    : s === 'warning'
      ? 'text-amber-300 border-amber-400/40 bg-amber-400/10'
      : 'text-sky-300 border-sky-400/40 bg-sky-400/10'
}

function EmployeeCard({ e, onRecycle, onDestroy, onOpen, canAdmin }: { e: Employee; onRecycle: () => void; onDestroy: () => void; onOpen: () => void; canAdmin?: boolean }) {
  const m = e.metrics || {}
  const cpu = m.cpus ? Math.min(100, ((m.load1 || 0) / m.cpus) * 100) : 0
  const mem = m.memPct || 0
  const active = e.status === 'online' || e.status === 'busy'
  return (
    <div className="card scanlines relative p-4 transition hover:border-neon/40 hover:shadow-neon">
      <div className="flex items-start justify-between">
        <div>
          <button onClick={onOpen} className="text-left">
            <div className="font-semibold text-slate-100 hover:text-neon">{e.name}</div>
            <div className="text-[11px] font-mono uppercase tracking-wide text-slate-400">{e.role}</div>
          </button>
        </div>
        <div className="flex items-center gap-2">
          {active && <span className="pulse h-2 w-2 rounded-full bg-emerald-400 shadow-[0_0_8px_#34d399]" />}
          <Badge text={e.status} cls={STATE_COLORS[e.status] || STATE_COLORS.offline} />
        </div>
      </div>

      <div className="mt-3 grid grid-cols-2 gap-x-3 gap-y-1 text-[11px] font-mono text-slate-400">
        <span>model</span>
        <span className="truncate text-slate-300" title={e.model}>{e.model.replace('opencode/', '')}</span>
        <span>addr</span>
        <span className="text-slate-300">{e.ip}{e.ctid ? ` · ct${e.ctid}` : ''}</span>
      </div>

      <div className="mt-3 space-y-2">
        <MetricBar label="CPU" pct={cpu} />
        <MetricBar label="MEM" pct={mem} tone="violet" />
      </div>

      <div className="mt-3 flex items-center justify-between">
        <div className="truncate text-[11px] text-slate-500">
          {e.currentTaskId ? <span className="text-cyan-300">▶ executing task…</span> : <span>idle</span>}
        </div>
        <div className="flex gap-2">
          <button onClick={onRecycle} title="Recycle (fresh container)" className="rounded border border-edge px-2 py-1 text-[11px] text-slate-300 hover:border-violet/50 hover:text-violet-300">↻</button>
          {canAdmin && <button onClick={onDestroy} title="Destroy" className="rounded border border-edge px-2 py-1 text-[11px] text-slate-300 hover:border-rose-400/50 hover:text-rose-300">✕</button>}
        </div>
      </div>
    </div>
  )
}

/* ------------------------------- task graph ------------------------------- */
function TaskGraph({ tasks }: { tasks: Task[] }) {
  const levels = useMemo(() => {
    const byId = new Map(tasks.map((t) => [t.id, t]))
    const depth = new Map<string, number>()
    const calc = (t: Task, seen: Set<string>): number => {
      if (depth.has(t.id)) return depth.get(t.id)!
      if (seen.has(t.id)) return 0
      seen.add(t.id)
      let d = 0
      for (const dep of t.dependsOn || []) {
        const dt = byId.get(dep)
        if (dt) d = Math.max(d, calc(dt, seen) + 1)
      }
      depth.set(t.id, d)
      return d
    }
    tasks.forEach((t) => calc(t, new Set()))
    const cols: Task[][] = []
    for (const t of tasks) {
      const d = depth.get(t.id) || 0
      ;(cols[d] ||= []).push(t)
    }
    return cols
  }, [tasks])

  return (
    <div className="flex gap-4 overflow-x-auto pb-2">
      {levels.map((col, i) => (
        <div key={i} className="min-w-[220px] flex-1 space-y-2">
          <div className="text-[10px] font-mono uppercase tracking-widest text-slate-500">stage {i + 1}</div>
          {col.map((t) => (
            <div key={t.id} className={`rounded-lg border p-2 text-xs ${TASK_COLORS[t.state] || TASK_COLORS.pending}`}>
              <div className="flex items-center justify-between gap-2">
                <span className="truncate font-medium" title={t.title}>{t.title}</span>
                <span className="shrink-0 font-mono text-[10px] uppercase">{t.kind}</span>
              </div>
              <div className="mt-1 flex items-center gap-2 text-[10px] opacity-80">
                <span className="font-mono">{t.state}</span>
                {t.role && <span>· {t.role}</span>}
                {t.attempts > 0 && <span>· try {t.attempts}</span>}
              </div>
            </div>
          ))}
        </div>
      ))}
    </div>
  )
}

/* ------------------------------ employee form ----------------------------- */
function EmployeeForm({ onCreated, templates }: { onCreated: () => void; templates: TemplateRec[] }) {
  const [name, setName] = useState('')
  const [role, setRole] = useState('developer')
  const [model, setModel] = useState('opencode/big-pickle')
  const [budget, setBudget] = useState('')
  const [gpu, setGpu] = useState(false)
  const [instructions, setInstructions] = useState('')
  const [busy, setBusy] = useState(false)
  const roleTemplates = templates.filter((t) => t.kind === 'role')
  const applyTemplate = (id: string) => {
    const t = roleTemplates.find((x) => x.id === id)
    if (t) {
      if (t.role) setRole(t.role)
      if (t.model) setModel(t.model)
      setInstructions(t.instructions ?? '')
    }
  }
  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!name) return
    setBusy(true)
    try {
      await api('/employees', {
        method: 'POST',
        body: JSON.stringify({
          name,
          role,
          model,
          monthlyBudgetUsd: budget === '' ? null : Number(budget),
          gpu,
          instructions: instructions || null,
        }),
      })
      setName('')
      onCreated()
    } finally {
      setBusy(false)
    }
  }
  return (
    <form onSubmit={submit} className="card flex flex-wrap items-end gap-3 p-4">
      <div className="flex flex-col gap-1">
        <label className="text-[10px] font-mono uppercase text-slate-500">name</label>
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="dev-3" className="w-40 rounded border border-edge bg-ink px-2 py-1.5 text-sm outline-none focus:border-neon" />
      </div>
      <div className="flex flex-col gap-1">
        <label className="text-[10px] font-mono uppercase text-slate-500">role</label>
        <select value={role} onChange={(e) => setRole(e.target.value)} className="rounded border border-edge bg-ink px-2 py-1.5 text-sm outline-none focus:border-neon">
          {['developer', 'reviewer', 'researcher', 'designer', 'devops', 'ceo', 'generalist'].map((r) => (
            <option key={r}>{r}</option>
          ))}
        </select>
      </div>
      <div className="flex flex-col gap-1">
        <label className="text-[10px] font-mono uppercase text-slate-500">model</label>
        <select value={model} onChange={(e) => setModel(e.target.value)} className="rounded border border-edge bg-ink px-2 py-1.5 text-sm outline-none focus:border-neon">
          {['opencode/big-pickle', 'opencode/space-bunny-free', 'opencode/longcat-2.5-preview-free', 'opencode/fledge-alpha-free', 'opencode/nemotron-3.5-lightning-free', 'opencode/ling-3.1-flash-free'].map((m) => (
            <option key={m}>{m}</option>
          ))}
        </select>
      </div>
      <div className="flex flex-col gap-1">
        <label className="text-[10px] font-mono uppercase text-slate-500">monthly budget $</label>
        <input value={budget} onChange={(e) => setBudget(e.target.value)} placeholder="∞" className="w-24 rounded border border-edge bg-ink px-2 py-1.5 text-sm outline-none focus:border-neon" />
      </div>
      <div className="flex flex-col gap-1">
        <label className="text-[10px] font-mono uppercase text-slate-500">role template</label>
        <select onChange={(e) => applyTemplate(e.target.value)} defaultValue="" className="rounded border border-edge bg-ink px-2 py-1.5 text-sm outline-none focus:border-neon">
          <option value="">— none —</option>
          {roleTemplates.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name.replace('role:', '')}
            </option>
          ))}
        </select>
      </div>
      <label className="flex items-center gap-2 text-[12px] text-slate-300">
        <input type="checkbox" checked={gpu} onChange={(e) => setGpu(e.target.checked)} className="accent-neon" /> GPU
      </label>
      <button disabled={busy} className="rounded-lg border border-neon/50 bg-neon/10 px-4 py-2 text-sm text-neon hover:bg-neon/20 disabled:opacity-40">
        {busy ? 'Provisioning…' : '+ Provision employee'}
      </button>
    </form>
  )
}

/* ------------------------------ project form ------------------------------ */
function ProjectForm({ onCreate, templates }: { onCreate: (name: string, description: string, templateId: string) => void; templates: TemplateRec[] }) {
  const [name, setName] = useState('')
  const [desc, setDesc] = useState('')
  const [tplId, setTplId] = useState('')
  const projectTemplates = templates.filter((t) => t.kind === 'project')
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        if (!name) return
        onCreate(name, desc, tplId)
        setName('')
        setDesc('')
      }}
      className="card flex flex-wrap items-end gap-3 p-4"
    >
      <div className="flex flex-col gap-1">
        <label className="text-[10px] font-mono uppercase text-slate-500">project name</label>
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="wordcount" className="w-48 rounded border border-edge bg-ink px-2 py-1.5 text-sm outline-none focus:border-neon" />
      </div>
      <div className="flex flex-1 flex-col gap-1">
        <label className="text-[10px] font-mono uppercase text-slate-500">description</label>
        <input value={desc} onChange={(e) => setDesc(e.target.value)} placeholder="what the fleet should build" className="w-full rounded border border-edge bg-ink px-2 py-1.5 text-sm outline-none focus:border-neon" />
      </div>
      <div className="flex flex-col gap-1">
        <label className="text-[10px] font-mono uppercase text-slate-500">template</label>
        <select value={tplId} onChange={(e) => setTplId(e.target.value)} className="rounded border border-edge bg-ink px-2 py-1.5 text-sm outline-none focus:border-neon">
          <option value="">— none —</option>
          {projectTemplates.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name.replace('project:', '')}
            </option>
          ))}
        </select>
      </div>
      <button className="rounded-lg border border-violet/50 bg-violet/10 px-4 py-2 text-sm text-violet-200 hover:bg-violet/20">+ Create project</button>
    </form>
  )
}

/* -------------------------------- node form ------------------------------- */
function NodeForm({ onCreate }: { onCreate: (p: any) => void }) {
  const [open, setOpen] = useState(false)
  const [f, setF] = useState({ name: '', pveNode: '', pveHost: 'https://192.168.0.50:8006', pveTokenId: '', pveTokenSecret: '', ipPrefix: '10.10.0', ctidBase: '320', ctidMax: '399', maxEmployees: '50', gpuDevices: '/dev/dri/renderD128' })
  const set = (k: string) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value })
  if (!open)
    return (
      <button onClick={() => setOpen(true)} className="rounded-lg border border-violet/50 bg-violet/10 px-4 py-2 text-sm text-violet-200 hover:bg-violet/20">
        + Register Proxmox node
      </button>
    )
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        onCreate({
          name: f.name,
          pveNode: f.pveNode || f.name,
          pveHost: f.pveHost,
          pveTokenId: f.pveTokenId || undefined,
          pveTokenSecret: f.pveTokenSecret || undefined,
          ipPrefix: f.ipPrefix,
          ctidBase: Number(f.ctidBase),
          ctidMax: Number(f.ctidMax),
          maxEmployees: Number(f.maxEmployees),
          gpuDevices: f.gpuDevices ? f.gpuDevices.split(',').map((s) => s.trim()).filter(Boolean) : [],
        })
        setF({ ...f, name: '', pveNode: '' })
        setOpen(false)
      }}
      className="card grid gap-3 p-4 sm:grid-cols-3"
    >
      {(
        [
          ['name', 'registry name', 'macmini-b'],
          ['pveNode', 'pve node name', 'macmini'],
          ['pveHost', 'api url', 'https://host:8006'],
          ['pveTokenId', 'token id (optional)', 'opencode@pve!provisioning'],
          ['pveTokenSecret', 'token secret (optional)', ''],
          ['ipPrefix', 'worker ip prefix', '10.10.0'],
          ['ctidBase', 'ctid base', '320'],
          ['ctidMax', 'ctid max', '399'],
          ['maxEmployees', 'max employees', '50'],
          ['gpuDevices', 'gpu devices (comma)', '/dev/dri/renderD128'],
        ] as const
      ).map(([k, label, ph]) => (
        <label key={k} className="flex flex-col gap-1">
          <span className="text-[10px] font-mono uppercase text-slate-500">{label}</span>
          <input value={(f as any)[k]} onChange={set(k)} placeholder={ph} className="rounded border border-edge bg-ink px-2 py-1.5 text-sm outline-none focus:border-neon" />
        </label>
      ))}
      <div className="flex gap-2 sm:col-span-3">
        <button className="rounded-lg border border-neon/50 bg-neon/10 px-4 py-2 text-sm text-neon hover:bg-neon/20">Register node</button>
        <button type="button" onClick={() => setOpen(false)} className="rounded-lg border border-edge px-4 py-2 text-sm text-slate-400">Cancel</button>
      </div>
    </form>
  )
}

/* ------------------------------ schedule form ----------------------------- */
function ScheduleForm({ projects, onCreate }: { projects: Project[]; onCreate: (p: any) => void }) {
  const [name, setName] = useState('')
  const [prompt, setPrompt] = useState('')
  const [cron, setCron] = useState('0 9 * * 1-5')
  const [projectId, setProjectId] = useState('')
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        if (!name || !prompt || !cron) return
        onCreate({ name, prompt, cron, projectId: projectId || null })
        setName('')
        setPrompt('')
      }}
      className="card space-y-3 p-4"
    >
      <div className="grid gap-3 sm:grid-cols-3">
        <label className="flex flex-col gap-1">
          <span className="text-[10px] font-mono uppercase text-slate-500">name</span>
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="nightly triage" className="rounded border border-edge bg-ink px-2 py-1.5 text-sm outline-none focus:border-neon" />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-[10px] font-mono uppercase text-slate-500">cron (min hr dom mon dow)</span>
          <input value={cron} onChange={(e) => setCron(e.target.value)} className="rounded border border-edge bg-ink px-2 py-1.5 font-mono text-sm outline-none focus:border-neon" />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-[10px] font-mono uppercase text-slate-500">project</span>
          <select value={projectId} onChange={(e) => setProjectId(e.target.value)} className="rounded border border-edge bg-ink px-2 py-1.5 text-sm outline-none focus:border-neon">
            <option value="">scratch</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
      </div>
      <label className="flex flex-col gap-1">
        <span className="text-[10px] font-mono uppercase text-slate-500">objective prompt</span>
        <textarea value={prompt} onChange={(e) => setPrompt(e.target.value)} rows={2} placeholder="Build X…" className="w-full rounded border border-edge bg-ink px-3 py-2 text-sm outline-none focus:border-neon" />
      </label>
      <div className="flex flex-wrap items-center gap-3">
        <button className="rounded-lg border border-violet/50 bg-violet/10 px-4 py-2 text-sm text-violet-200 hover:bg-violet/20">+ Create schedule</button>
        <span className="text-[11px] text-slate-500">e.g. "0 9 * * 1-5" = weekdays 09:00 · "*/30 * * * *" = every 30 min</span>
      </div>
    </form>
  )
}

/* ------------------------------- user form -------------------------------- */
function UserForm({ onCreate }: { onCreate: (p: any) => void }) {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [role, setRole] = useState('viewer')
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        if (!email || !password) return
        onCreate({ email, password, role })
        setEmail('')
        setPassword('')
      }}
      className="flex flex-wrap items-end gap-2"
    >
      <input value={email} onChange={(e) => setEmail(e.target.value)} placeholder="email" className="rounded border border-edge bg-ink px-2 py-1.5 text-sm outline-none focus:border-neon" />
      <input value={password} onChange={(e) => setPassword(e.target.value)} type="password" placeholder="password" className="w-32 rounded border border-edge bg-ink px-2 py-1.5 text-sm outline-none focus:border-neon" />
      <select value={role} onChange={(e) => setRole(e.target.value)} className="rounded border border-edge bg-ink px-2 py-1.5 text-sm outline-none focus:border-neon">
        {['viewer', 'operator', 'admin'].map((r) => (
          <option key={r}>{r}</option>
        ))}
      </select>
      <button className="rounded border border-neon/50 bg-neon/10 px-3 py-1.5 text-[12px] text-neon hover:bg-neon/20">+ add user</button>
    </form>
  )
}

/* ----------------------------- template form ------------------------------ */
function TemplateForm({ onCreate }: { onCreate: (p: any) => void }) {
  const [kind, setKind] = useState('role')
  const [name, setName] = useState('')
  const [role, setRole] = useState('developer')
  const [model, setModel] = useState('opencode/big-pickle')
  const [instructions, setInstructions] = useState('')
  const [files, setFiles] = useState('{}')
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        if (!name) return
        let f: any = {}
        if (kind === 'project') {
          try {
            f = JSON.parse(files)
          } catch {
            alert('files must be valid JSON')
            return
          }
        }
        onCreate({ kind, name, role: kind === 'role' ? role : null, model: kind === 'role' ? model : null, instructions: instructions || null, files: f })
        setName('')
        setInstructions('')
      }}
      className="space-y-2"
    >
      <div className="flex flex-wrap gap-2">
        <select value={kind} onChange={(e) => setKind(e.target.value)} className="rounded border border-edge bg-ink px-2 py-1.5 text-sm">
          {['role', 'project'].map((k) => (
            <option key={k}>{k}</option>
          ))}
        </select>
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="template name" className="rounded border border-edge bg-ink px-2 py-1.5 text-sm" />
        {kind === 'role' && <input value={role} onChange={(e) => setRole(e.target.value)} placeholder="role" className="w-28 rounded border border-edge bg-ink px-2 py-1.5 text-sm" />}
        {kind === 'role' && (
          <select value={model} onChange={(e) => setModel(e.target.value)} className="rounded border border-edge bg-ink px-2 py-1.5 text-sm">
            {['opencode/big-pickle', 'opencode/space-bunny-free', 'opencode/nemotron-3.5-lightning-free', 'opencode/longcat-2.5-preview-free', 'opencode/fledge-alpha-free', 'opencode/ling-3.1-flash-free'].map((m) => (
              <option key={m}>{m}</option>
            ))}
          </select>
        )}
      </div>
      <textarea
        value={kind === 'role' ? instructions : files}
        onChange={(e) => (kind === 'role' ? setInstructions(e.target.value) : setFiles(e.target.value))}
        rows={3}
        placeholder={kind === 'role' ? 'role instructions…' : '{"README.md":"# hi"}'}
        className="w-full rounded border border-edge bg-ink px-2 py-1.5 font-mono text-[12px]"
      />
      <button className="rounded border border-violet/50 bg-violet/10 px-3 py-1.5 text-[12px] text-violet-200 hover:bg-violet/20">+ save template</button>
    </form>
  )
}

/* --------------------------- project workspace ---------------------------- */
function ProjectWorkspace({
  project,
  onClose,
  onPush,
  onDispatch,
}: {
  project: Project
  onClose: () => void
  onPush: () => void | Promise<void>
  onDispatch: (prompt: string) => Promise<void>
}) {
  const [tab, setTab] = useState<'chat' | 'code' | 'preview' | 'terminal' | 'git' | 'tasks'>('chat')
  const [tree, setTree] = useState<TreeNode[]>([])
  const [openFile, setOpenFile] = useState('')
  const [content, setContent] = useState('')
  const [dirty, setDirty] = useState(false)
  const [messages, setMessages] = useState<{ id: string; role: string; content: string; createdAt: string }[]>([])
  const [chatText, setChatText] = useState('')
  const [commits, setCommits] = useState<Commit[]>([])
  const [diff, setDiff] = useState('')
  const [termOut, setTermOut] = useState('')
  const [cmd, setCmd] = useState('')
  const [status, setStatus] = useState<any>(null)
  const [busy, setBusy] = useState(false)
  const [objPrompt, setObjPrompt] = useState('')
  const [previewPath, setPreviewPath] = useState('index.html')
  const [previewMode, setPreviewMode] = useState<'static' | 'app'>('static')
  const [apps, setApps] = useState<any[]>([])
  const [appLogs, setAppLogs] = useState<string[]>([])
  const [appCmd, setAppCmd] = useState('python3 -m http.server $PORT')
  const [appPort, setAppPort] = useState('5173')
  const [appMode, setAppMode] = useState<'strip' | 'preserve'>('strip')
  const [framework, setFramework] = useState('')
  const [appBusy, setAppBusy] = useState(false)

  const loadApps = () =>
    api(`/projects/${project.id}/apps`)
      .then((r) => {
        setApps(r.apps || [])
        setAppLogs(r.logs || [])
      })
      .catch(() => {})

  const loadTree = () => api(`/projects/${project.id}/tree`).then((t) => setTree(t.nodes || [])).catch(() => {})
  const loadStatus = () => api(`/projects/${project.id}/status`).then(setStatus).catch(() => {})
  const loadCommits = () => api(`/projects/${project.id}/log`).then(setCommits).catch(() => {})
  const loadMessages = () => api(`/projects/${project.id}/messages`).then(setMessages).catch(() => {})

  useEffect(() => {
    void loadTree()
    void loadStatus()
    void loadCommits()
    void loadMessages()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project.id])

  useEffect(() => {
    if (tab !== 'chat') return
    const iv = setInterval(() => void loadMessages(), 4000)
    return () => clearInterval(iv)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, project.id])

  useEffect(() => {
    if (tab !== 'preview') return
    void loadApps()
    const iv = setInterval(() => void loadApps(), 5000)
    return () => clearInterval(iv)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, project.id])

  const openFileFn = async (p: string) => {
    try {
      const f = await api(`/projects/${project.id}/file?path=${encodeURIComponent(p)}`)
      setOpenFile(p)
      setContent(f.content)
      setDirty(false)
      setDiff('')
      setTab('code')
    } catch {
      /* ignore */
    }
  }
  const saveFile = async () => {
    await api(`/projects/${project.id}/file`, { method: 'PUT', body: JSON.stringify({ path: openFile, content }) })
    setDirty(false)
    await Promise.all([loadTree(), loadCommits(), loadStatus()])
  }
  const newFile = async () => {
    const p = window.prompt('New file path (e.g. src/app.py)')
    if (!p) return
    setOpenFile(p)
    setContent('')
    setDirty(true)
    setTab('code')
  }
  const delFile = async () => {
    if (!openFile || !confirm(`Delete ${openFile}?`)) return
    await api(`/projects/${project.id}/file?path=${encodeURIComponent(openFile)}`, { method: 'DELETE' })
    setOpenFile('')
    setContent('')
    await Promise.all([loadTree(), loadCommits()])
  }
  const sendChat = async () => {
    if (!chatText.trim()) return
    const t = chatText
    setChatText('')
    setMessages((m) => [...m, { id: 'tmp', role: 'user', content: t, createdAt: new Date().toISOString() }])
    await api(`/projects/${project.id}/chat`, { method: 'POST', body: JSON.stringify({ text: t }) })
    void loadMessages()
  }
  const runCmd = async () => {
    if (!cmd.trim() || busy) return
    const c = cmd
    setCmd('')
    setBusy(true)
    setTermOut((o) => `${o}\n$ ${c}\n`)
    try {
      const r = await api(`/projects/${project.id}/exec`, { method: 'POST', body: JSON.stringify({ cmd: c }) })
      setTermOut((o) => `${o}${r.stdout || ''}${r.stderr || ''}\n[exit ${r.code} · ${r.ms}ms]\n`)
    } catch (e: any) {
      setTermOut((o) => `${o}error: ${e?.message ?? e}\n`)
    } finally {
      setBusy(false)
      void loadTree()
    }
  }
  const showDiff = async (h: string) => {
    setTab('git')
    setDiff((await api(`/projects/${project.id}/diff?hash=${h}`)).diff)
  }
  const startApp = async () => {
    if (!appCmd.trim() || appBusy) return
    setAppBusy(true)
    try {
      await api(`/projects/${project.id}/run`, { method: 'POST', body: JSON.stringify({ cmd: appCmd, port: Number(appPort) || 5173, mode: appMode }) })
      setPreviewMode('app')
      setTimeout(() => void loadApps(), 1500)
    } finally {
      setAppBusy(false)
    }
  }
  const detectApp = async () => {
    try {
      const d = await api(`/projects/${project.id}/detect`)
      setAppCmd(d.cmd)
      setAppPort(String(d.port))
      setAppMode(d.mode === 'preserve' ? 'preserve' : 'strip')
      setFramework(d.framework)
      setPreviewMode('app')
    } catch {
      /* ignore */
    }
  }
  const stopApp = async () => {
    await api(`/projects/${project.id}/stop`, { method: 'POST' })
    void loadApps()
  }
  const dispatchObj = async () => {
    if (!objPrompt.trim() || busy) return
    setBusy(true)
    try {
      await onDispatch(objPrompt)
      setObjPrompt('')
      await loadStatus()
      setTab('tasks')
    } finally {
      setBusy(false)
    }
  }

  const files = tree.filter((n) => n.type === 'file')

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-ink">
      {/* header */}
      <div className="flex flex-wrap items-center gap-3 border-b border-edge px-4 py-2.5">
        <div className="flex items-center gap-2">
          <span className="text-sm font-semibold text-slate-100">{project.name}</span>
          {status?.remoteUrl && (
            <a href={status.remoteUrl} target="_blank" rel="noreferrer" className="text-[11px] text-violet-300 underline">
              {status.remoteUrl.replace('https://github.com/', '')}
            </a>
          )}
          <span className="text-[10px] font-mono text-slate-500">
            {status ? `${status.fileCount} files · ${status.openTasks} open · ${status.doneTasks} done` : ''}
          </span>
        </div>
        <div className="ml-auto flex items-center gap-2">
          <button onClick={() => void onPush()} className="rounded border border-neon/50 bg-neon/10 px-2.5 py-1 text-[12px] text-neon hover:bg-neon/20">↑ push</button>
          <button onClick={onClose} className="rounded border border-edge px-2.5 py-1 text-[12px] text-slate-300 hover:text-rose-300">close ✕</button>
        </div>
      </div>

      {/* quick objective bar */}
      <div className="flex items-center gap-2 border-b border-edge bg-panel/40 px-4 py-2">
        <span className="text-[10px] font-mono uppercase tracking-widest text-slate-500">build here</span>
        <input
          value={objPrompt}
          onChange={(e) => setObjPrompt(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && dispatchObj()}
          placeholder={`Give the CEO an objective for ${project.name}…`}
          className="flex-1 rounded border border-edge bg-ink px-3 py-1.5 text-sm outline-none focus:border-neon"
        />
        <button disabled={busy} onClick={dispatchObj} className="rounded border border-violet/50 bg-violet/10 px-3 py-1.5 text-sm text-violet-200 hover:bg-violet/20 disabled:opacity-40">
          {busy ? '…' : 'Dispatch'}
        </button>
      </div>

      <div className="flex min-h-0 flex-1">
        {/* file tree */}
        <div className="w-64 shrink-0 overflow-y-auto border-r border-edge p-3">
          <div className="mb-2 flex items-center justify-between">
            <span className="text-[10px] font-mono uppercase tracking-widest text-slate-500">files</span>
            <button onClick={newFile} className="text-[11px] text-neon hover:underline">+ new</button>
          </div>
          {tree.map((n) => (
            <button
              key={n.path}
              onClick={() => n.type === 'file' && openFileFn(n.path)}
              className={`block w-full truncate rounded px-2 py-0.5 text-left font-mono text-[11px] ${
                openFile === n.path ? 'bg-neon/10 text-neon' : n.type === 'dir' ? 'text-slate-500' : 'text-slate-300 hover:bg-edge/60 hover:text-neon'
              }`}
              style={{ paddingLeft: `${(n.path.split('/').length - 1) * 12 + 8}px` }}
            >
              {n.type === 'dir' ? '▸ ' : ''}
              {n.name}
            </button>
          ))}
          {tree.length === 0 && <div className="text-[11px] text-slate-600">empty</div>}
        </div>

        {/* main */}
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="flex gap-1 border-b border-edge px-3 py-1.5">
            {(['chat', 'code', 'preview', 'terminal', 'git', 'tasks'] as const).map((t) => (
              <button
                key={t}
                onClick={() => setTab(t)}
                className={`rounded px-3 py-1 text-[12px] capitalize ${tab === t ? 'bg-neon/10 text-neon' : 'text-slate-400 hover:text-slate-200'}`}
              >
                {t}
              </button>
            ))}
          </div>

          {tab === 'chat' && (
            <div className="flex min-h-0 flex-1 flex-col p-4">
              <div className="flex-1 space-y-2 overflow-y-auto rounded-lg border border-edge bg-black/30 p-3">
                {messages.length === 0 && <div className="text-[12px] text-slate-600">Talk to the CEO about this project. Ask for status, a plan, or changes.</div>}
                {messages.map((m) => (
                  <div key={m.id} className={`text-[13px] ${m.role === 'user' ? 'text-right' : 'text-left'}`}>
                    <span className={`inline-block max-w-[80%] whitespace-pre-wrap rounded-lg px-3 py-1.5 ${m.role === 'user' ? 'bg-cyan-400/10 text-cyan-100' : 'bg-violet/10 text-slate-200'}`}>
                      {m.content}
                    </span>
                  </div>
                ))}
              </div>
              <div className="mt-2 flex gap-2">
                <input
                  value={chatText}
                  onChange={(e) => setChatText(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && sendChat()}
                  placeholder="message the CEO…"
                  className="flex-1 rounded border border-edge bg-ink px-3 py-2 text-sm outline-none focus:border-neon"
                />
                <button onClick={sendChat} className="rounded border border-neon/50 bg-neon/10 px-4 text-sm text-neon hover:bg-neon/20">Send</button>
              </div>
            </div>
          )}

          {tab === 'code' && (
            <div className="flex min-h-0 flex-1 flex-col p-4">
              {openFile ? (
                <>
                  <div className="mb-2 flex items-center gap-2">
                    <span className="font-mono text-[12px] text-neon">{openFile}{dirty ? ' •' : ''}</span>
                    <div className="ml-auto flex gap-2">
                      <button onClick={saveFile} className="rounded border border-neon/50 bg-neon/10 px-3 py-1 text-[12px] text-neon hover:bg-neon/20">Save &amp; commit</button>
                      <button onClick={delFile} className="rounded border border-edge px-3 py-1 text-[12px] text-slate-300 hover:border-rose-400/50 hover:text-rose-300">Delete</button>
                    </div>
                  </div>
                  <textarea
                    value={content}
                    onChange={(e) => {
                      setContent(e.target.value)
                      setDirty(true)
                    }}
                    spellCheck={false}
                    className="min-h-0 flex-1 resize-none rounded border border-edge bg-black/40 p-3 font-mono text-[12px] text-slate-200 outline-none focus:border-neon"
                  />
                </>
              ) : (
                <div className="grid h-full place-items-center text-[12px] text-slate-600">select a file to view/edit</div>
              )}
            </div>
          )}

          {tab === 'preview' && (
            <div className="flex min-h-0 flex-1 flex-col p-4">
              <div className="mb-2 flex flex-wrap items-center gap-2">
                {(['static', 'app'] as const).map((m) => (
                  <button
                    key={m}
                    onClick={() => setPreviewMode(m)}
                    className={`rounded px-3 py-1 text-[12px] ${previewMode === m ? 'bg-neon/10 text-neon' : 'text-slate-400 hover:text-slate-200'}`}
                  >
                    {m === 'static' ? 'Static files' : 'Dev server'}
                  </button>
                ))}
                <div className="ml-auto flex items-center gap-2">
                  {previewMode === 'static' ? (
                    <>
                      <input value={previewPath} onChange={(e) => setPreviewPath(e.target.value)} className="w-56 rounded border border-edge bg-ink px-2 py-1 font-mono text-[12px] outline-none focus:border-neon" />
                      <a href={`/api/projects/${project.id}/preview/${previewPath}`} target="_blank" rel="noreferrer" className="rounded border border-edge px-3 py-1 text-[12px] text-slate-300 hover:text-neon">open ↗</a>
                    </>
                  ) : (
                    <a href={`/api/projects/${project.id}/app/`} target="_blank" rel="noreferrer" className="rounded border border-edge px-3 py-1 text-[12px] text-slate-300 hover:text-neon">open ↗</a>
                  )}
                </div>
              </div>

              {previewMode === 'app' && (
                <div className="mb-2 flex flex-wrap items-center gap-2">
                  <button onClick={detectApp} className="rounded border border-violet/40 bg-violet/10 px-3 py-1 text-[12px] text-violet-200 hover:bg-violet/20" title="Auto-detect the framework and command">Detect</button>
                  {framework && <span className="text-[10px] font-mono uppercase text-slate-500">{framework}</span>}
                  <input value={appCmd} onChange={(e) => setAppCmd(e.target.value)} placeholder="command that serves on $PORT" className="min-w-[240px] flex-1 rounded border border-edge bg-ink px-2 py-1 font-mono text-[12px] outline-none focus:border-neon" />
                  <input value={appPort} onChange={(e) => setAppPort(e.target.value)} className="w-20 rounded border border-edge bg-ink px-2 py-1 font-mono text-[12px] outline-none focus:border-neon" />
                  {apps.some((a) => !a.exited) ? (
                    <button onClick={stopApp} className="rounded border border-rose-400/50 bg-rose-400/10 px-3 py-1 text-[12px] text-rose-300 hover:bg-rose-400/20">Stop</button>
                  ) : (
                    <button disabled={appBusy} onClick={startApp} className="rounded border border-neon/50 bg-neon/10 px-3 py-1 text-[12px] text-neon hover:bg-neon/20 disabled:opacity-40">Start</button>
                  )}
                  <span className={`text-[11px] font-mono ${apps.some((a) => !a.exited) ? 'text-emerald-300' : 'text-slate-500'}`}>
                    {apps.some((a) => !a.exited) ? `running :${apps.find((a) => !a.exited)?.port}` : 'stopped'}
                  </span>
                </div>
              )}

              {previewMode === 'static' ? (
                <iframe title="preview" src={`/api/projects/${project.id}/preview/${previewPath}`} className="min-h-0 flex-1 rounded border border-edge bg-white" />
              ) : apps.some((a) => !a.exited) ? (
                <iframe title="app" src={`/api/projects/${project.id}/app/`} className="min-h-0 flex-1 rounded border border-edge bg-white" />
              ) : (
                <div className="min-h-0 flex-1 overflow-auto rounded border border-edge bg-black/50 p-3 font-mono text-[11px] text-slate-400">
                  {appLogs.length
                    ? appLogs.join('\n')
                    : 'Start a dev server. The command should listen on $PORT, e.g.\n  npm run dev -- --host 0.0.0.0 --port $PORT\n  python3 -m http.server $PORT'}
                </div>
              )}

              {previewMode === 'app' && apps.some((a) => !a.exited) && appLogs.length > 0 && (
                <details className="mt-2">
                  <summary className="cursor-pointer text-[11px] font-mono text-slate-500">dev server logs</summary>
                  <pre className="mt-1 max-h-40 overflow-auto rounded border border-edge bg-black/50 p-2 text-[11px] text-slate-400">{appLogs.slice(-60).join('\n')}</pre>
                </details>
              )}
            </div>
          )}

          {tab === 'terminal' && (
            <div className="flex min-h-0 flex-1 flex-col p-4">
              <pre className="min-h-0 flex-1 overflow-auto rounded border border-edge bg-black/60 p-3 font-mono text-[12px] text-slate-300">{termOut || 'Run commands in the project workspace (cwd = project root).\n'}</pre>
              <div className="mt-2 flex gap-2">
                <span className="grid place-items-center px-1 font-mono text-neon">$</span>
                <input
                  value={cmd}
                  onChange={(e) => setCmd(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && runCmd()}
                  placeholder="e.g. python3 -m pytest -q   ·   ls   ·   npm test"
                  className="flex-1 rounded border border-edge bg-ink px-3 py-2 font-mono text-sm outline-none focus:border-neon"
                />
                <button disabled={busy} onClick={runCmd} className="rounded border border-neon/50 bg-neon/10 px-4 text-sm text-neon hover:bg-neon/20 disabled:opacity-40">Run</button>
              </div>
            </div>
          )}

          {tab === 'git' && (
            <div className="min-h-0 flex-1 overflow-y-auto p-4">
              <div className="mb-3 flex items-center justify-between">
                <span className="text-[11px] font-mono uppercase tracking-widest text-slate-500">git history</span>
                <button onClick={() => void onPush()} className="rounded border border-neon/50 bg-neon/10 px-2 py-1 text-[11px] text-neon hover:bg-neon/20">push to remote</button>
              </div>
              <div className="space-y-1">
                {commits.map((c) => (
                  <button key={c.hash} onClick={() => showDiff(c.hash)} className="flex w-full items-center gap-3 rounded border border-edge/50 px-3 py-1.5 text-left font-mono text-[11px] hover:border-violet/40">
                    <span className="text-violet-300">{c.hash.slice(0, 7)}</span>
                    <span className="truncate text-slate-300">{c.subject}</span>
                    <span className="ml-auto shrink-0 text-slate-600">{c.date.slice(0, 10)}</span>
                  </button>
                ))}
              </div>
              {diff && (
                <div className="mt-4">
                  <div className="mb-1 font-mono text-[11px] text-violet-300">diff</div>
                  <pre className="max-h-[50vh] overflow-auto whitespace-pre-wrap rounded border border-edge bg-black/40 p-3 text-[11px] text-slate-300">{diff}</pre>
                </div>
              )}
            </div>
          )}

          {tab === 'tasks' && (
            <div className="min-h-0 flex-1 overflow-y-auto p-4">
              <div className="mb-3 text-[11px] font-mono uppercase tracking-widest text-slate-500">objectives & tasks</div>
              {(status?.objectives || []).length === 0 && <div className="text-[12px] text-slate-600">No objectives yet. Dispatch one above.</div>}
              {(status?.objectives || []).map((o: any) => (
                <div key={o.id} className="mb-3 rounded-lg border border-edge p-3">
                  <div className="flex items-center justify-between gap-3">
                    <span className="truncate text-sm text-slate-200">{o.prompt}</span>
                    <Badge text={o.status} cls={STATE_COLORS[o.status] || STATE_COLORS.online} />
                  </div>
                  <div className="mt-2 space-y-1">
                    {(o.tasks || []).map((t: Task) => (
                      <div key={t.id} className={`flex items-center justify-between rounded border px-2 py-1 text-[11px] ${TASK_COLORS[t.state] || TASK_COLORS.pending}`}>
                        <span className="truncate">{t.title}</span>
                        <span className="font-mono uppercase">{t.state}</span>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

/* ---------------------------------- app ----------------------------------- */
export default function App() {
  const [authed, setAuthed] = useState(!!getToken())
  const [tab, setTab] = useState<'command' | 'fleet' | 'projects' | 'schedules' | 'nodes' | 'usage' | 'security' | 'activity'>('command')
  const [employees, setEmployees] = useState<Employee[]>([])
  const [objectives, setObjectives] = useState<Objective[]>([])
  const [tasks, setTasks] = useState<Task[]>([])
  const [events, setEvents] = useState<Ev[]>([])
  const [projects, setProjects] = useState<Project[]>([])
  const [nodes, setNodes] = useState<NodeInfo[]>([])
  const [schedules, setSchedules] = useState<Schedule[]>([])
  const [alerts, setAlerts] = useState<Alert[]>([])
  const [showAlerts, setShowAlerts] = useState(false)
  const [usage, setUsage] = useState<UsageSummary | null>(null)
  const [perfStats, setPerfStats] = useState<Stat[]>([])
  const [messages, setMessages] = useState<{ id: string; role: string; content: string; createdAt: string }[]>([])
  const [chatText, setChatText] = useState('')
  const [me, setMe] = useState<{ role: string; email: string } | null>(null)
  const [users, setUsers] = useState<UserRec[]>([])
  const [audit, setAudit] = useState<AuditEntry[]>([])
  const [templates, setTemplates] = useState<TemplateRec[]>([])
  const [backups, setBackups] = useState<BackupRec[]>([])
  const [proj, setProj] = useState<Project | null>(null)
  const [workspace, setWorkspace] = useState<Project | null>(null)
  const [tree, setTree] = useState<TreeNode[]>([])
  const [commits, setCommits] = useState<Commit[]>([])
  const [file, setFile] = useState<{ path: string; content: string; truncated: boolean } | null>(null)
  const [diff, setDiff] = useState('')
  const [live, setLive] = useState<Ev[]>([])
  const [wsState, setWsState] = useState<'connecting' | 'open' | 'closed'>('connecting')
  const [prompt, setPrompt] = useState('')
  const [objProject, setObjProject] = useState('')
  const [selected, setSelected] = useState<Objective | null>(null)
  const [selectedEmp, setSelectedEmp] = useState<Employee | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const boot = useRef(Date.now())

  const refresh = useCallback(async () => {
    try {
      const o = await api('/overview')
      setEmployees(o.employees || [])
      setObjectives(o.objectives || [])
      setTasks(o.tasks || [])
      setEvents(o.events || [])
      setProjects(o.projects || [])
      setNodes(o.nodes || [])
      setAlerts(o.alerts || [])
      setSchedules(o.schedules || [])
      if (o.templates) setTemplates(o.templates)
    } catch {
      /* ignore */
    }
  }, [])

  useEffect(() => {
    if (!authed) return
    refresh()
    const iv = setInterval(refresh, 4000)
    let ws: WebSocket | null = null
    let retry: any
    const connect = () => {
      const proto = location.protocol === 'https:' ? 'wss' : 'ws'
      ws = new WebSocket(`${proto}://${location.host}/ws`)
      ws.onopen = () => setWsState('open')
      ws.onclose = () => {
        setWsState('closed')
        retry = setTimeout(connect, 3000)
      }
      ws.onmessage = (m) => {
        try {
          const ev = JSON.parse(m.data) as Ev
          setLive((prev) => [ev, ...prev].slice(0, 200))
        } catch {
          /* ignore */
        }
      }
    }
    connect()
    return () => {
      clearInterval(iv)
      clearTimeout(retry)
      ws?.close()
    }
  }, [authed, refresh])

  useEffect(() => {
    if (!authed || tab !== 'usage') return
    const load = async () => {
      try {
        setUsage(await api('/usage'))
        setPerfStats(await api('/stats'))
      } catch {
        /* ignore */
      }
    }
    load()
    const iv = setInterval(load, 6000)
    return () => clearInterval(iv)
  }, [authed, tab])

  useEffect(() => {
    if (!authed || !selectedEmp) return
    const load = async () => {
      try {
        setMessages(await api(`/employees/${selectedEmp.id}/messages`))
      } catch {
        /* ignore */
      }
    }
    load()
    const iv = setInterval(load, 4000)
    return () => clearInterval(iv)
  }, [authed, selectedEmp])

  useEffect(() => {
    const url = new URL(location.href)
    const t = url.searchParams.get('sso_token')
    const e = url.searchParams.get('sso_error')
    if (t) {
      setToken(t)
      url.searchParams.delete('sso_token')
      history.replaceState({}, '', url.pathname + url.search)
      setAuthed(true)
    } else if (e) {
      alert('SSO error: ' + e)
      url.searchParams.delete('sso_error')
      history.replaceState({}, '', url.pathname)
    }
  }, [])

  useEffect(() => {
    // Re-sync the auth cookie from an existing session (for previews/iframes).
    const t = getToken()
    if (t) setToken(t)
  }, [])

  useEffect(() => {
    if (!authed) return
    api('/me')
      .then(setMe)
      .catch(() => {})
  }, [authed])

  useEffect(() => {
    if (!authed || tab !== 'security') return
    const load = async () => {
      try {
        const [u, a, t, b] = await Promise.all([api('/users'), api('/audit?limit=200'), api('/templates'), api('/backups')])
        setUsers(u)
        setAudit(a)
        setTemplates(t)
        setBackups(b)
      } catch {
        /* ignore */
      }
    }
    load()
    const iv = setInterval(load, 8000)
    return () => clearInterval(iv)
  }, [authed, tab])

  const isAdmin = me?.role === 'admin'

  const stats = useMemo(() => {
    const online = employees.filter((e) => e.status === 'online' || e.status === 'busy').length
    const running = tasks.filter((t) => t.state === 'running' || t.state === 'assigned').length
    const activeObj = objectives.filter((o) => o.status === 'running' || o.status === 'planning').length
    return { online, running, activeObj, total: employees.length }
  }, [employees, tasks, objectives])

  // Merge live WebSocket events with polled events, de-duplicated.
  const activity = useMemo(() => {
    const seen = new Set<string>()
    const out: Ev[] = []
    for (const e of [...live, ...events]) {
      const k = `${e.type}|${e.message}|${e.createdAt || e.at}`
      if (seen.has(k)) continue
      seen.add(k)
      out.push(e)
      if (out.length >= 300) break
    }
    return out
  }, [live, events])

  const submitObjective = async () => {
    if (!prompt.trim()) return
    setSubmitting(true)
    try {
      const o = await api('/objectives', { method: 'POST', body: JSON.stringify({ prompt, projectId: objProject || null }) })
      setPrompt('')
      await refresh()
      setSelected(await api(`/objectives/${o.id}`))
    } finally {
      setSubmitting(false)
    }
  }

  const openObjective = async (id: string) => setSelected(await api(`/objectives/${id}`))

  const recycle = async (id: string) => {
    await api(`/employees/${id}/recycle`, { method: 'POST' })
    refresh()
  }
  const destroy = async (id: string) => {
    if (!confirm('Destroy this employee and its container?')) return
    await api(`/employees/${id}`, { method: 'DELETE' })
    refresh()
  }

  const openEmp = async (id: string) => setSelectedEmp(await api(`/employees/${id}`))

  const openProject = async (id: string) => {
    const p = await api(`/projects/${id}`)
    setProj(p)
    setFile(null)
    setDiff('')
    const [t, l] = await Promise.all([api(`/projects/${id}/tree`), api(`/projects/${id}/log`)])
    setTree(t.nodes || [])
    setCommits(l || [])
  }
  const openFile = async (path: string) => {
    if (!proj) return
    setDiff('')
    setFile(await api(`/projects/${proj.id}/file?path=${encodeURIComponent(path)}`))
  }
  const showDiff = async (hash: string) => {
    if (!proj) return
    setFile(null)
    setDiff((await api(`/projects/${proj.id}/diff?hash=${hash}`)).diff)
  }
  const createProject = async (name: string, description: string, templateId?: string) => {
    await api('/projects', { method: 'POST', body: JSON.stringify({ name, description, templateId: templateId || null }) })
    await refresh()
  }
  const pushProject = async (id: string) => {
    await api(`/projects/${id}/push`, { method: 'POST' })
    const p = await api(`/projects/${id}`)
    setProj(p)
    await refresh()
  }
  const createNode = async (payload: any) => {
    await api('/nodes', { method: 'POST', body: JSON.stringify(payload) })
    await refresh()
  }
  const testNode = async (id: string) => {
    try {
      const r = await api(`/nodes/${id}/test`, { method: 'POST' })
      alert(`Node OK: ${JSON.stringify(r.pve)}`)
    } catch (e: any) {
      alert(`Node test failed: ${e?.message || e}`)
    }
  }
  const toggleNode = async (id: string, status: string) => {
    await api(`/nodes/${id}`, { method: 'PATCH', body: JSON.stringify({ status }) })
    await refresh()
  }
  const ackAlert = async (id: string) => {
    await api(`/alerts/${id}/ack`, { method: 'POST' })
    await refresh()
  }
  const ackAll = async () => {
    await api('/alerts/ack-all', { method: 'POST' })
    await refresh()
  }
  const saveBudgets = async (b: any) => {
    await api('/settings', { method: 'PUT', body: JSON.stringify(b) })
    setUsage(await api('/usage'))
  }
  const sendChat = async () => {
    if (!chatText.trim() || !selectedEmp) return
    const text = chatText
    setChatText('')
    setMessages((m) => [...m, { id: 'tmp', role: 'user', content: text, createdAt: new Date().toISOString() }])
    await api(`/employees/${selectedEmp.id}/chat`, { method: 'POST', body: JSON.stringify({ text }) })
    setMessages(await api(`/employees/${selectedEmp.id}/messages`))
  }
  const createSchedule = async (payload: any) => {
    await api('/schedules', { method: 'POST', body: JSON.stringify(payload) })
    await refresh()
  }
  const toggleSchedule = async (id: string, enabled: boolean) => {
    await api(`/schedules/${id}`, { method: 'PATCH', body: JSON.stringify({ enabled }) })
    await refresh()
  }
  const runScheduleNow = async (id: string) => {
    await api(`/schedules/${id}/run`, { method: 'POST' })
    await refresh()
  }
  const deleteSchedule = async (id: string) => {
    if (!confirm('Delete this schedule?')) return
    await api(`/schedules/${id}`, { method: 'DELETE' })
    await refresh()
  }
  const createUser = async (p: any) => {
    await api('/users', { method: 'POST', body: JSON.stringify(p) })
    setUsers(await api('/users'))
  }
  const deleteUser = async (id: string) => {
    if (!confirm('Delete this user?')) return
    await api(`/users/${id}`, { method: 'DELETE' })
    setUsers(await api('/users'))
  }
  const createTemplate = async (p: any) => {
    await api('/templates', { method: 'POST', body: JSON.stringify(p) })
    setTemplates(await api('/templates'))
  }
  const deleteTemplate = async (id: string) => {
    if (!confirm('Delete this template?')) return
    await api(`/templates/${id}`, { method: 'DELETE' })
    setTemplates(await api('/templates'))
  }
  const runBackupNow = async () => {
    await api('/backup/run', { method: 'POST', body: JSON.stringify({ target: 'all' }) })
    setTimeout(async () => setBackups(await api('/backups')), 5000)
  }

  if (!authed) return <Login onDone={() => setAuthed(true)} />

  return (
    <div className="mx-auto flex min-h-full max-w-[1500px] flex-col overflow-x-hidden px-6 py-5">
      {/* header */}
      <header className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="grid h-10 w-10 place-items-center rounded-lg border border-neon/40 bg-neon/10 text-neon shadow-neon">▲</div>
          <div>
            <div className="text-lg font-semibold tracking-tight">AI EMPLOYEE CONTROL PLANE</div>
            <div className="text-[11px] font-mono uppercase tracking-[0.3em] text-slate-500">proxmox · opencode · orchestration</div>
          </div>
        </div>
        <div className="flex items-center gap-4">
          <button
            onClick={() => setShowAlerts(true)}
            className="relative rounded-lg border border-edge px-3 py-1.5 text-sm text-slate-300 hover:border-amber-400/50 hover:text-amber-300"
          >
            🔔
            {alerts.length > 0 && (
              <span className="absolute -right-1 -top-1 grid h-4 min-w-[1rem] place-items-center rounded-full bg-rose-500 px-1 text-[10px] font-bold text-white">
                {alerts.length}
              </span>
            )}
          </button>
          <div className="flex items-center gap-2 text-[11px] font-mono text-slate-400">
            <span className={`h-2 w-2 rounded-full ${wsState === 'open' ? 'bg-emerald-400' : 'bg-rose-400'}`} />
            {wsState === 'open' ? 'live' : wsState}
          </div>
          {me && <span className="rounded border border-edge px-2 py-0.5 text-[10px] font-mono uppercase text-slate-400">{me.role}</span>}
          <button onClick={() => { setToken(''); location.reload() }} className="text-[11px] font-mono text-slate-500 hover:text-rose-300">sign out</button>
        </div>
      </header>

      {/* stats */}
      <div className="mb-5 grid grid-cols-2 gap-3 md:grid-cols-4">
        {[
          ['Employees online', `${stats.online}/${stats.total}`],
          ['Active objectives', String(stats.activeObj)],
          ['Tasks in flight', String(stats.running)],
          ['Fleet events', String(events.length)],
        ].map(([k, v]) => (
          <div key={k} className="card p-4">
            <div className="text-[10px] font-mono uppercase tracking-widest text-slate-500">{k}</div>
            <div className="mt-1 text-2xl font-semibold text-neon">{v}</div>
          </div>
        ))}
      </div>

      {/* tabs */}
      <div className="mb-4 flex flex-wrap gap-2">
        {(['command', 'fleet', 'projects', 'schedules', 'nodes', 'usage', 'security', 'activity'] as const)
          .filter((t) => t !== 'security' || me?.role === 'admin')
          .map((t) => (
            <button
              key={t}
              onClick={() => setTab(t)}
              className={`whitespace-nowrap rounded-lg border px-4 py-1.5 text-sm capitalize ${tab === t ? 'border-neon/50 bg-neon/10 text-neon' : 'border-edge text-slate-400 hover:text-slate-200'}`}
            >
              {t === 'command' ? 'Command center' : t}
            </button>
          ))}
      </div>

      {tab === 'command' && (
        <div className="grid gap-5 lg:grid-cols-[1.4fr_1fr]">
          <div className="space-y-5">
            <div className="card scanlines relative p-5">
              <div className="mb-2 text-[11px] font-mono uppercase tracking-widest text-slate-500">give the CEO an objective</div>
              <div className="mb-3 flex flex-wrap items-center gap-2">
                <span className="text-[10px] font-mono uppercase tracking-widest text-slate-500">project</span>
                <select
                  value={objProject}
                  onChange={(e) => setObjProject(e.target.value)}
                  className="rounded border border-edge bg-ink px-2 py-1 text-sm outline-none focus:border-neon"
                >
                  <option value="">scratch (no project)</option>
                  {projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
                {objProject && <span className="text-[11px] text-emerald-300/70">runs in this project · auto-push on completion</span>}
              </div>
              <div className="flex flex-wrap gap-3">
                <input
                  value={prompt}
                  onChange={(e) => setPrompt(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && submitObjective()}
                  placeholder="Build X…"
                  className="min-w-[200px] flex-1 rounded-lg border border-edge bg-ink px-4 py-3 text-sm outline-none focus:border-neon"
                />
                <button disabled={submitting} onClick={submitObjective} className="rounded-lg border border-violet/50 bg-violet/10 px-5 text-sm text-violet-200 hover:bg-violet/20 disabled:opacity-40">
                  {submitting ? 'Dispatching…' : 'Dispatch'}
                </button>
              </div>
              <div className="mt-2 text-[11px] text-slate-500">The CEO plans a task graph, schedules employees, coordinates dependencies, retries, and reports back.</div>
            </div>

            <div className="card p-4">
              <div className="mb-3 text-[11px] font-mono uppercase tracking-widest text-slate-500">objectives</div>
              <div className="space-y-2">
                {objectives.length === 0 && <div className="text-sm text-slate-500">No objectives yet.</div>}
                {objectives.map((o) => {
                  const done = (o.tasks || []).filter((t) => t.state === 'done').length
                  const total = (o.tasks || []).length
                  return (
                    <button key={o.id} onClick={() => openObjective(o.id)} className="w-full rounded-lg border border-edge p-3 text-left hover:border-neon/40">
                      <div className="flex items-center justify-between gap-3">
                        <span className="min-w-0 truncate text-sm text-slate-200">{o.prompt}</span>
                        <Badge text={o.status} cls={STATE_COLORS[o.status] || STATE_COLORS.online} />
                      </div>
                      <div className="mt-2 h-1 overflow-hidden rounded-full bg-edge">
                        <div className="h-full bg-neon" style={{ width: `${total ? (done / total) * 100 : 0}%` }} />
                      </div>
                      <div className="mt-1 text-[10px] font-mono text-slate-500">{done}/{total} tasks complete</div>
                    </button>
                  )
                })}
              </div>
            </div>
          </div>

          <div className="card flex max-h-[70vh] flex-col p-4">
            <div className="mb-3 text-[11px] font-mono uppercase tracking-widest text-slate-500">live activity</div>
            <div className="flex-1 space-y-1.5 overflow-y-auto overflow-x-hidden pr-1 font-mono text-[11px]">
              {activity.slice(0, 120).map((e, i) => (
                <div key={i} className="flex gap-2 border-b border-edge/40 pb-1">
                  <span className="shrink-0 text-slate-600">{(e.createdAt || e.at || '').slice(11, 19)}</span>
                  <span className="shrink-0 text-cyan-400/80">{e.type}</span>
                  <span className="min-w-0 flex-1 break-words text-slate-400">{e.message}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {tab === 'fleet' && (
        <div className="space-y-5">
          <EmployeeForm onCreated={refresh} templates={templates} />
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {employees.map((e) => (
              <EmployeeCard key={e.id} e={e} onOpen={() => openEmp(e.id)} onRecycle={() => recycle(e.id)} onDestroy={() => destroy(e.id)} canAdmin={isAdmin} />
            ))}
          </div>
        </div>
      )}

      {tab === 'projects' && (
        <div className="space-y-5">
          <ProjectForm onCreate={createProject} templates={templates} />
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {projects.map((p) => {
              const projObjs = objectives.filter((o) => o.projectId === p.id)
              return (
                <button key={p.id} onClick={() => setWorkspace(p)} className="card scanlines relative p-4 text-left hover:border-neon/40 hover:shadow-neon">
                  <div className="font-semibold text-slate-100">{p.name}</div>
                  <div className="mt-0.5 text-[11px] text-slate-500">{p.description || 'no description'}</div>
                  <div className="mt-3 flex gap-4 text-[10px] font-mono text-slate-500">
                    <span>{projObjs.length} objectives</span>
                    <span>{projObjs.reduce((n, o) => n + (o.tasks || []).length, 0)} tasks</span>
                  </div>
                </button>
              )
            })}
            {projects.length === 0 && (
              <div className="card p-6 text-sm text-slate-500">No projects yet. Create one so every employee shares one git-backed repository.</div>
            )}
          </div>
        </div>
      )}

      {tab === 'schedules' && (
        <div className="space-y-5">
          <ScheduleForm projects={projects} onCreate={createSchedule} />
          <div className="space-y-2">
            {schedules.length === 0 && (
              <div className="card p-6 text-sm text-slate-500">No schedules yet. Create one to run an objective on a recurring basis.</div>
            )}
            {schedules.map((s) => (
              <div key={s.id} className="card flex flex-wrap items-center gap-4 p-4">
                <div className="min-w-[180px] flex-1">
                  <div className="flex items-center gap-2">
                    <span className="font-semibold text-slate-100">{s.name}</span>
                    <Badge text={s.enabled ? 'enabled' : 'paused'} cls={s.enabled ? STATE_COLORS.online : STATE_COLORS.offline} />
                  </div>
                  <div className="mt-0.5 truncate text-[11px] text-slate-500">{s.prompt}</div>
                </div>
                <div className="font-mono text-[11px] text-slate-400">
                  <div>
                    {s.cron} <span className="text-slate-600">· {s.description}</span>
                  </div>
                  <div className="text-slate-600">
                    runs {s.runs} · next {s.nextRunAt ? s.nextRunAt.slice(0, 16).replace('T', ' ') : '—'}
                  </div>
                </div>
                <div className="flex gap-2">
                  <button onClick={() => runScheduleNow(s.id)} className="rounded border border-edge px-2 py-1 text-[11px] text-slate-300 hover:border-neon/40 hover:text-neon">run now</button>
                  <button onClick={() => toggleSchedule(s.id, !s.enabled)} className="rounded border border-edge px-2 py-1 text-[11px] text-slate-300 hover:border-violet/40 hover:text-violet-300">
                    {s.enabled ? 'pause' : 'resume'}
                  </button>
                  <button onClick={() => deleteSchedule(s.id)} className="rounded border border-edge px-2 py-1 text-[11px] text-slate-300 hover:border-rose-400/50 hover:text-rose-300">✕</button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === 'nodes' && (
        <div className="space-y-5">
          <div className="flex items-center justify-between">
            <div className="text-[11px] font-mono uppercase tracking-widest text-slate-500">proxmox infrastructure · {nodes.reduce((n, x) => n + (x._count?.employees ?? 0), 0)} employees across {nodes.length} node(s)</div>
            <NodeForm onCreate={createNode} />
          </div>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {nodes.map((n) => {
              const used = n._count?.employees ?? 0
              const pct = n.maxEmployees ? (used / n.maxEmployees) * 100 : 0
              return (
                <div key={n.id} className="card scanlines relative p-4">
                  <div className="flex items-center justify-between">
                    <div>
                      <div className="font-semibold text-slate-100">{n.name}</div>
                      <div className="text-[10px] font-mono text-slate-500">{n.pveHost}</div>
                    </div>
                    <Badge text={n.status} cls={n.status === 'online' ? STATE_COLORS.online : STATE_COLORS.offline} />
                  </div>
                  <div className="mt-3 grid grid-cols-2 gap-x-3 gap-y-1 text-[11px] font-mono text-slate-400">
                    <span>bridge</span>
                    <span className="text-slate-300">{n.bridge}</span>
                    <span>worker net</span>
                    <span className="text-slate-300">{n.ipPrefix}.x</span>
                    <span>ctid range</span>
                    <span className="text-slate-300">{n.ctidBase}–{n.ctidMax}</span>
                    <span>golden</span>
                    <span className="text-slate-300">ct{n.goldenCtid}</span>
                  </div>
                  <div className="mt-3">
                    <MetricBar label={`CAPACITY ${used}/${n.maxEmployees}`} pct={pct} tone="violet" />
                  </div>
                  <div className="mt-3 flex gap-2">
                    <button onClick={() => testNode(n.id)} className="rounded border border-edge px-2 py-1 text-[11px] text-slate-300 hover:border-neon/40 hover:text-neon">test</button>
                    <button onClick={() => toggleNode(n.id, n.status === 'online' ? 'offline' : 'online')} className="rounded border border-edge px-2 py-1 text-[11px] text-slate-300 hover:border-violet/40 hover:text-violet-300">
                      {n.status === 'online' ? 'disable' : 'enable'}
                    </button>
                  </div>
                </div>
              )
            })}
            {nodes.length === 0 && <div className="card p-6 text-sm text-slate-500">No nodes registered.</div>}
          </div>
        </div>
      )}

      {tab === 'usage' && (
        <div className="space-y-5">
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            {(
              [
                ['Spend this month', `$${(usage?.monthCost ?? 0).toFixed(4)}`],
                ['Spend today', `$${(usage?.dayCost ?? 0).toFixed(4)}`],
                ['Tokens this month', (usage?.monthTokens ?? 0).toLocaleString()],
                ['Requests', String(usage?.requests ?? 0)],
              ] as const
            ).map(([k, v]) => (
              <div key={k} className="card p-4">
                <div className="text-[10px] font-mono uppercase tracking-widest text-slate-500">{k}</div>
                <div className="mt-1 text-2xl font-semibold text-neon">{v}</div>
              </div>
            ))}
          </div>
          <div className="grid gap-5 lg:grid-cols-2">
            <div className="card p-4">
              <div className="mb-3 text-[11px] font-mono uppercase tracking-widest text-slate-500">tokens by model</div>
              <BarList items={(usage?.byModel ?? []).map((b) => ({ label: b.key.replace('opencode/', ''), value: b.tokens, sub: `${b.requests} req · $${b.cost.toFixed(4)}` }))} />
            </div>
            <div className="card p-4">
              <div className="mb-3 text-[11px] font-mono uppercase tracking-widest text-slate-500">tokens by employee</div>
              <BarList items={(usage?.byEmployee ?? []).map((b) => ({ label: b.key, value: b.tokens, sub: `${b.requests} req · $${b.cost.toFixed(4)}` }))} />
            </div>
            <div className="card p-4">
              <div className="mb-3 text-[11px] font-mono uppercase tracking-widest text-slate-500">daily tokens (30d)</div>
              <BarList items={(usage?.byDay ?? []).map((b) => ({ label: b.key.slice(5), value: b.tokens, sub: `$${b.cost.toFixed(4)}` }))} />
            </div>
            <div className="card p-4">
              <div className="mb-3 text-[11px] font-mono uppercase tracking-widest text-slate-500">employee performance</div>
              <table className="w-full text-[11px] font-mono">
                <thead>
                  <tr className="text-slate-500">
                    <th className="text-left">employee</th>
                    <th>done</th>
                    <th>fail</th>
                    <th>rate</th>
                    <th>avg</th>
                    <th className="text-right">tokens</th>
                  </tr>
                </thead>
                <tbody>
                  {perfStats.map((s) => (
                    <tr key={s.employeeId} className="border-t border-edge/40">
                      <td className="py-1 text-slate-300">{s.name}</td>
                      <td className="text-center text-emerald-300">{s.done}</td>
                      <td className="text-center text-rose-300">{s.failed}</td>
                      <td className="text-center text-slate-300">{(s.successRate * 100).toFixed(0)}%</td>
                      <td className="text-center text-slate-400">{s.avgSeconds}s</td>
                      <td className="text-right text-slate-400">{s.tokens.toLocaleString()}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
          {usage && isAdmin && <BudgetEditor budgets={usage.budgets} onSave={saveBudgets} />}
        </div>
      )}

      {tab === 'security' && (
        <div className="grid gap-5 lg:grid-cols-2">
          <div className="card p-4">
            <div className="mb-3 text-[11px] font-mono uppercase tracking-widest text-slate-500">users & roles</div>
            <UserForm onCreate={createUser} />
            <div className="mt-3 space-y-1">
              {users.map((u) => (
                <div key={u.id} className="flex items-center justify-between border-t border-edge/40 py-1.5 text-[12px]">
                  <div>
                    <span className="text-slate-200">{u.email}</span>
                    <span className="ml-2 text-[10px] font-mono uppercase text-slate-500">
                      {u.role} · {u.provider}
                    </span>
                  </div>
                  <button onClick={() => deleteUser(u.id)} className="text-[11px] text-slate-500 hover:text-rose-300">delete</button>
                </div>
              ))}
            </div>
          </div>

          <div className="card p-4">
            <div className="mb-3 flex items-center justify-between">
              <span className="text-[11px] font-mono uppercase tracking-widest text-slate-500">backups</span>
              <button onClick={runBackupNow} className="rounded border border-neon/40 bg-neon/10 px-2 py-1 text-[11px] text-neon hover:bg-neon/20">run now</button>
            </div>
            <div className="space-y-1 text-[11px] font-mono">
              {backups.map((b) => (
                <div key={b.id} className="flex items-center gap-2 border-t border-edge/40 py-1">
                  <span className="text-slate-300">{b.kind}</span>
                  <span className="text-slate-500">{(b.sizeBytes / 1e6).toFixed(1)} MB</span>
                  <Badge text={b.status} cls={b.status === 'ok' ? STATE_COLORS.online : b.status === 'failed' ? STATE_COLORS.error : STATE_COLORS.provisioning} />
                  <span className="ml-auto text-slate-600">{b.createdAt.slice(0, 16).replace('T', ' ')}</span>
                </div>
              ))}
              {backups.length === 0 && <div className="text-slate-600">no backups yet</div>}
            </div>
          </div>

          <div className="card p-4 lg:col-span-2">
            <div className="mb-3 text-[11px] font-mono uppercase tracking-widest text-slate-500">role & project templates</div>
            <TemplateForm onCreate={createTemplate} />
            <div className="mt-3 grid gap-2 md:grid-cols-2">
              {templates.map((t) => (
                <div key={t.id} className="rounded border border-edge/50 p-2 text-[11px]">
                  <div className="flex items-center justify-between">
                    <span className="text-slate-200">{t.name}</span>
                    <button onClick={() => deleteTemplate(t.id)} className="text-slate-500 hover:text-rose-300">✕</button>
                  </div>
                  <div className="text-[10px] font-mono uppercase text-slate-500">
                    {t.kind}
                    {t.role ? ` · ${t.role}` : ''}
                    {t.model ? ` · ${t.model.replace('opencode/', '')}` : ''}
                  </div>
                  {t.instructions && <div className="mt-1 text-slate-500">{t.instructions.slice(0, 140)}</div>}
                </div>
              ))}
            </div>
          </div>

          <div className="card p-4 lg:col-span-2">
            <div className="mb-3 text-[11px] font-mono uppercase tracking-widest text-slate-500">audit log</div>
            <div className="max-h-72 space-y-1 overflow-y-auto font-mono text-[11px]">
              {audit.map((a) => (
                <div key={a.id} className="flex gap-3 border-b border-edge/40 pb-1">
                  <span className="shrink-0 text-slate-600">{a.createdAt.slice(0, 19).replace('T', ' ')}</span>
                  <span className="shrink-0 text-violet-300/80">{a.actor}</span>
                  <span className="truncate text-slate-400">{a.action}</span>
                  <span className={`ml-auto shrink-0 ${a.status && a.status >= 400 ? 'text-rose-300' : 'text-emerald-300/70'}`}>{a.status}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {tab === 'activity' && (
        <div className="card p-4">
          <div className="mb-3 text-[11px] font-mono uppercase tracking-widest text-slate-500">fleet activity stream</div>
          <div className="space-y-1.5 font-mono text-[12px]">
            {activity.slice(0, 300).map((e, i) => (
              <div key={i} className="flex gap-3 border-b border-edge/40 pb-1">
                <span className="shrink-0 text-slate-600">{(e.createdAt || e.at || '').replace('T', ' ').slice(0, 19)}</span>
                <span className="shrink-0 text-violet-300/80">{e.type}</span>
                <span className="min-w-0 flex-1 break-words text-slate-400">{e.message}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* objective drawer */}
      {selected && (
        <div className="fixed inset-0 z-50 flex justify-end bg-black/60" onClick={() => setSelected(null)}>
          <div className="h-full w-full max-w-3xl overflow-y-auto border-l border-edge bg-ink p-6" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-start justify-between">
              <div>
                <div className="text-[11px] font-mono uppercase tracking-widest text-slate-500">objective</div>
                <div className="mt-1 max-w-xl text-lg text-slate-100">{selected.prompt}</div>
              </div>
              <div className="flex items-center gap-3">
                <Badge text={selected.status} cls={STATE_COLORS[selected.status] || STATE_COLORS.online} />
                <button onClick={() => setSelected(null)} className="text-slate-500 hover:text-slate-200">✕</button>
              </div>
            </div>

            <div className="mt-6">
              <div className="mb-3 text-[11px] font-mono uppercase tracking-widest text-slate-500">task graph</div>
              <TaskGraph tasks={selected.tasks || []} />
            </div>

            <div className="mt-6 space-y-2">
              <div className="text-[11px] font-mono uppercase tracking-widest text-slate-500">tasks</div>
              {(selected.tasks || []).map((t) => (
                <div key={t.id} className="rounded-lg border border-edge p-3">
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-sm text-slate-200">{t.title}</span>
                    <Badge text={t.state} cls={TASK_COLORS[t.state] || TASK_COLORS.pending} />
                  </div>
                  <div className="mt-1 text-[10px] font-mono text-slate-500">
                    {t.kind} · role={t.role} · attempts={t.attempts}/{t.maxRetries + 1}
                    {t.error ? ` · error: ${t.error.slice(0, 80)}` : ''}
                  </div>
                  {t.output && <pre className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap rounded bg-black/40 p-2 text-[11px] text-slate-400">{t.output.slice(0, 2000)}</pre>}
                </div>
              ))}
            </div>

            {selected.report && (
              <div className="mt-6">
                <div className="mb-3 text-[11px] font-mono uppercase tracking-widest text-emerald-400">final report</div>
                <pre className="max-h-[40vh] overflow-auto whitespace-pre-wrap rounded-lg border border-emerald-400/20 bg-emerald-400/5 p-4 text-[12px] text-slate-200">{selected.report}</pre>
              </div>
            )}
            {selected.error && (
              <div className="mt-6 rounded-lg border border-rose-400/30 bg-rose-400/5 p-4 text-[12px] text-rose-300">{selected.error}</div>
            )}
          </div>
        </div>
      )}

      {/* employee drawer */}
      {selectedEmp && (
        <div className="fixed inset-0 z-50 flex justify-end bg-black/60" onClick={() => setSelectedEmp(null)}>
          <div className="h-full w-full max-w-xl overflow-y-auto border-l border-edge bg-ink p-6" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between">
              <div>
                <div className="text-xl font-semibold text-slate-100">{selectedEmp.name}</div>
                <div className="text-[11px] font-mono uppercase tracking-widest text-slate-500">{selectedEmp.role} · {selectedEmp.model}</div>
              </div>
              <button onClick={() => setSelectedEmp(null)} className="text-slate-500 hover:text-slate-200">✕</button>
            </div>
            <div className="mt-4 grid grid-cols-2 gap-3 text-[12px] font-mono text-slate-400">
              <div className="card p-3"><div className="text-slate-500">status</div><div className="text-slate-200">{selectedEmp.status}</div></div>
              <div className="card p-3"><div className="text-slate-500">container</div><div className="text-slate-200">ct{selectedEmp.ctid}</div></div>
              <div className="card p-3"><div className="text-slate-500">address</div><div className="text-slate-200">{selectedEmp.ip}</div></div>
              <div className="card p-3"><div className="text-slate-500">last heartbeat</div><div className="text-slate-200">{(selectedEmp.lastHeartbeat || '').slice(11, 19)}</div></div>
            </div>
            {(() => {
              const st = perfStats.find((s) => s.employeeId === selectedEmp.id)
              return st ? (
                <div className="mt-4 grid grid-cols-4 gap-2 text-center">
                  <div className="card p-2">
                    <div className="text-[10px] font-mono text-slate-500">done</div>
                    <div className="text-slate-200">{st.done}</div>
                  </div>
                  <div className="card p-2">
                    <div className="text-[10px] font-mono text-slate-500">failed</div>
                    <div className="text-rose-300">{st.failed}</div>
                  </div>
                  <div className="card p-2">
                    <div className="text-[10px] font-mono text-slate-500">success</div>
                    <div className="text-emerald-300">{(st.successRate * 100).toFixed(0)}%</div>
                  </div>
                  <div className="card p-2">
                    <div className="text-[10px] font-mono text-slate-500">tokens</div>
                    <div className="text-slate-200">{st.tokens.toLocaleString()}</div>
                  </div>
                </div>
              ) : null
            })()}

            <div className="mt-6 text-[11px] font-mono uppercase tracking-widest text-slate-500">direct channel</div>
            <div className="mt-2 max-h-64 space-y-2 overflow-y-auto rounded-lg border border-edge bg-black/30 p-3">
              {messages.length === 0 && <div className="text-[11px] text-slate-600">Send a message to talk to this employee directly.</div>}
              {messages.map((m) => (
                <div key={m.id} className={`text-[12px] ${m.role === 'user' ? 'text-right' : 'text-left'}`}>
                  <span className={`inline-block max-w-[85%] whitespace-pre-wrap rounded-lg px-3 py-1.5 ${m.role === 'user' ? 'bg-cyan-400/10 text-cyan-100' : 'bg-violet/10 text-slate-200'}`}>
                    {m.content}
                  </span>
                </div>
              ))}
            </div>
            <div className="mt-2 flex gap-2">
              <input
                value={chatText}
                onChange={(e) => setChatText(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && sendChat()}
                placeholder="message the employee…"
                className="flex-1 rounded-lg border border-edge bg-ink px-3 py-2 text-sm outline-none focus:border-neon"
              />
              <button onClick={sendChat} className="rounded-lg border border-neon/50 bg-neon/10 px-4 text-sm text-neon hover:bg-neon/20">
                Send
              </button>
            </div>

            <div className="mt-6 text-[11px] font-mono uppercase tracking-widest text-slate-500">recent tasks</div>
            <div className="mt-2 space-y-2">
              {(selectedEmp as any).tasks?.map((t: Task) => (
                <div key={t.id} className="rounded-lg border border-edge p-2 text-[12px]">
                  <div className="flex items-center justify-between"><span className="text-slate-300">{t.title}</span><Badge text={t.state} cls={TASK_COLORS[t.state] || TASK_COLORS.pending} /></div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* project workspace (builder) */}
      {workspace && (
        <ProjectWorkspace
          project={workspace}
          onClose={() => setWorkspace(null)}
          onPush={() => pushProject(workspace.id)}
          onDispatch={async (text: string) => {
            await api('/objectives', { method: 'POST', body: JSON.stringify({ prompt: text, projectId: workspace.id }) })
            await refresh()
          }}
        />
      )}

      {/* project drawer */}
      {proj && (
        <div className="fixed inset-0 z-50 flex justify-end bg-black/60" onClick={() => setProj(null)}>
          <div className="h-full w-full max-w-4xl overflow-y-auto border-l border-edge bg-ink p-6" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between">
              <div>
                <div className="text-xl font-semibold text-slate-100">{proj.name}</div>
                <div className="text-[11px] font-mono uppercase tracking-widest text-slate-500">git-backed deliverable</div>
              </div>
              <button onClick={() => setProj(null)} className="text-slate-500 hover:text-slate-200">✕</button>
            </div>
            <div className="mt-4 flex flex-wrap items-center gap-3">
              <button onClick={() => pushProject(proj.id)} className="rounded-lg border border-neon/50 bg-neon/10 px-3 py-1.5 text-[12px] text-neon hover:bg-neon/20">↑ Push to remote</button>
              {proj.remoteUrl && (
                <a href={proj.remoteUrl} target="_blank" rel="noreferrer" className="text-[12px] text-violet-300 underline">
                  {proj.remoteUrl}
                </a>
              )}
              {proj.lastPushedAt && <span className="text-[11px] font-mono text-slate-500">last push {proj.lastPushedAt.slice(0, 19).replace('T', ' ')}</span>}
            </div>
            <div className="mt-5 grid gap-4 md:grid-cols-[260px_1fr]">
              <div className="card max-h-[60vh] overflow-y-auto p-3">
                <div className="mb-2 text-[10px] font-mono uppercase tracking-widest text-slate-500">files</div>
                {tree.map((n) => (
                  <button
                    key={n.path}
                    onClick={() => n.type === 'file' && openFile(n.path)}
                    className={`block w-full truncate rounded px-2 py-0.5 text-left font-mono text-[11px] ${n.type === 'dir' ? 'text-slate-500' : 'text-slate-300 hover:bg-edge/60 hover:text-neon'}`}
                    style={{ paddingLeft: `${(n.path.split('/').length - 1) * 12 + 8}px` }}
                  >
                    {n.type === 'dir' ? '▸ ' : ''}
                    {n.name}
                    {n.type === 'file' && <span className="ml-2 text-slate-600">{n.size}b</span>}
                  </button>
                ))}
                {tree.length === 0 && <div className="text-[11px] text-slate-600">empty repository</div>}
              </div>
              <div className="min-w-0">
                {file ? (
                  <div className="card p-3">
                    <div className="mb-1 font-mono text-[11px] text-neon">
                      {file.path}
                      {file.truncated ? ' (truncated)' : ''}
                    </div>
                    <pre className="max-h-[55vh] overflow-auto whitespace-pre-wrap text-[11px] text-slate-300">{file.content}</pre>
                  </div>
                ) : diff ? (
                  <div className="card p-3">
                    <div className="mb-1 font-mono text-[11px] text-violet-300">commit diff</div>
                    <pre className="max-h-[55vh] overflow-auto whitespace-pre-wrap text-[11px] text-slate-300">{diff}</pre>
                  </div>
                ) : (
                  <div className="card grid h-full place-items-center p-6 text-[12px] text-slate-600">select a file or commit</div>
                )}
              </div>
            </div>
            <div className="mt-5">
              <div className="mb-2 text-[10px] font-mono uppercase tracking-widest text-slate-500">git history</div>
              <div className="space-y-1">
                {commits.map((c) => (
                  <button key={c.hash} onClick={() => showDiff(c.hash)} className="flex w-full items-center gap-3 rounded border border-edge/50 px-3 py-1.5 text-left font-mono text-[11px] hover:border-violet/40">
                    <span className="text-violet-300">{c.hash.slice(0, 7)}</span>
                    <span className="truncate text-slate-300">{c.subject}</span>
                    <span className="ml-auto shrink-0 text-slate-600">{c.date.slice(0, 10)}</span>
                  </button>
                ))}
                {commits.length === 0 && <div className="text-[11px] text-slate-600">no commits yet</div>}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* alerts drawer */}
      {showAlerts && (
        <div className="fixed inset-0 z-50 flex justify-end bg-black/60" onClick={() => setShowAlerts(false)}>
          <div className="h-full w-full max-w-xl overflow-y-auto border-l border-edge bg-ink p-6" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between">
              <div className="text-lg font-semibold text-slate-100">Alerts</div>
              <div className="flex items-center gap-2">
                <button onClick={ackAll} className="rounded border border-edge px-2 py-1 text-[11px] text-slate-300 hover:border-neon/40 hover:text-neon">ack all</button>
                <button onClick={() => setShowAlerts(false)} className="text-slate-500 hover:text-slate-200">✕</button>
              </div>
            </div>
            <div className="mt-4 space-y-2">
              {alerts.length === 0 && <div className="text-[12px] text-slate-600">No active alerts. All clear.</div>}
              {alerts.map((a) => (
                <div key={a.id} className={`rounded-lg border p-3 ${severityCls(a.severity)}`}>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[12px] font-semibold">{a.title}</span>
                    <div className="flex items-center gap-2">
                      <span className="text-[10px] font-mono uppercase opacity-70">{a.severity}</span>
                      <button onClick={() => ackAlert(a.id)} className="text-[11px] underline opacity-80 hover:opacity-100">ack</button>
                    </div>
                  </div>
                  <div className="mt-1 text-[11px] opacity-80">{a.message}</div>
                  <div className="mt-1 text-[10px] font-mono opacity-50">{a.type} · {a.createdAt.slice(0, 19).replace('T', ' ')}</div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
