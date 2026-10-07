import React, { useEffect, useMemo, useState } from 'react'
import { api, getToken } from './api'
import { navigate } from './router'
import { useData } from './data'
import {
  Badge,
  Button,
  Card,
  Drawer,
  Empty,
  Field,
  Icon,
  Input,
  Modal,
  Progress,
  Select,
  Spinner,
  Stat,
  Tabs,
  Textarea,
  toast,
  confirmDialog,
  usePoll,
} from './ui'
import {
  cx,
  clock,
  employeeTone,
  fmtBytes,
  fmtDuration,
  fmtTokens,
  objectiveTone,
  severityTone,
  taskTone,
  timeAgo,
  type Alert,
  type Commit,
  type Employee,
  type Objective,
  type Task,
  type TreeNodeRec,
} from './lib'

const MODELS = [
  'opencode/big-pickle',
  'opencode/space-bunny-free',
  'opencode/longcat-2.5-preview-free',
  'opencode/fledge-alpha-free',
  'opencode/nemotron-3.5-lightning-free',
  'opencode/ling-3.1-flash-free',
]
const ROLES = ['developer', 'reviewer', 'researcher', 'designer', 'devops', 'ceo', 'generalist']

function StatusDot({ tone }: { tone: string }) {
  const c =
    tone === 'success' ? 'bg-success' : tone === 'info' ? 'bg-info' : tone === 'warn' ? 'bg-warn' : tone === 'danger' ? 'bg-danger' : 'bg-faint'
  return <span className={cx('inline-block h-2 w-2 rounded-full', c)} />
}

function MetricBar({ label, pct, tone = 'primary' }: { label: string; pct: number; tone?: string }) {
  return (
    <div>
      <div className="mb-1 flex justify-between text-[10px] font-medium uppercase tracking-wide text-faint">
        <span>{label}</span>
        <span>{Math.max(0, Math.min(100, pct)).toFixed(0)}%</span>
      </div>
      <Progress value={pct} tone={tone} />
    </div>
  )
}

function BarList({ items, unit = 'tok' }: { items: { label: string; value: number; sub?: string }[]; unit?: string }) {
  const max = Math.max(1, ...items.map((i) => i.value))
  if (!items.length) return <div className="py-6 text-center text-xs text-faint">No data yet</div>
  return (
    <div className="space-y-2.5">
      {items.map((it, i) => (
        <div key={i}>
          <div className="flex items-baseline justify-between gap-3 text-xs">
            <span className="truncate text-muted">{it.label}</span>
            <span className="shrink-0 tabular-nums text-faint">
              {fmtTokens(it.value)} {unit} {it.sub ? `· ${it.sub}` : ''}
            </span>
          </div>
          <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-elevated">
            <div className="h-full rounded-full bg-gradient-to-r from-primary to-info" style={{ width: `${(it.value / max) * 100}%` }} />
          </div>
        </div>
      ))}
    </div>
  )
}

/* -------------------------------- task graph ------------------------------ */
function TaskGraph({ tasks }: { tasks: Task[] }) {
  const cols = useMemo(() => {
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
    const out: Task[][] = []
    for (const t of tasks) {
      const d = depth.get(t.id) || 0
      ;(out[d] ||= []).push(t)
    }
    return out
  }, [tasks])
  return (
    <div className="flex gap-3 overflow-x-auto pb-1">
      {cols.map((col, i) => (
        <div key={i} className="min-w-[190px] flex-1 space-y-2">
          <div className="text-[10px] font-medium uppercase tracking-wide text-faint">stage {i + 1}</div>
          {col.map((t) => (
            <div key={t.id} className={cx('rounded-lg border p-2 text-xs', taskTone(t.state) === 'success' ? 'border-success/30 bg-success/5' : taskTone(t.state) === 'info' ? 'border-info/30 bg-info/5' : taskTone(t.state) === 'danger' ? 'border-danger/30 bg-danger/5' : taskTone(t.state) === 'warn' ? 'border-warn/30 bg-warn/5' : 'border-line bg-surface')}>
              <div className="flex items-start justify-between gap-2">
                <span className="truncate font-medium text-text">{t.title}</span>
                <span className="shrink-0 text-[10px] uppercase text-faint">{t.kind}</span>
              </div>
              <div className="mt-1 flex items-center gap-2 text-[10px] text-faint">
                <StatusDot tone={taskTone(t.state)} />
                <span className="uppercase">{t.state}</span>
                {t.role && <span>· {t.role}</span>}
                {t.tokens > 0 && <span>· {fmtTokens(t.tokens)} tok</span>}
              </div>
            </div>
          ))}
        </div>
      ))}
    </div>
  )
}

function ObjectiveDrawer({ id, onClose }: { id: string; onClose: () => void }) {
  const [obj, setObj] = useState<any>(null)
  usePoll(() => api(`/objectives/${id}`).then(setObj).catch(() => {}), 4000, [id])
  return (
    <Drawer
      open
      onClose={onClose}
      width="max-w-3xl"
      title={
        <div className="min-w-0">
          <div className="text-[11px] uppercase tracking-wide text-faint">Objective</div>
          <div className="truncate text-sm font-medium text-text">{obj?.prompt || '…'}</div>
        </div>
      }
    >
      {!obj ? (
        <Spinner />
      ) : (
        <div className="space-y-5">
          <div className="flex items-center gap-2">
            <Badge tone={objectiveTone(obj.status)}>{obj.status}</Badge>
            <span className="text-xs text-faint">{(obj.tasks || []).length} tasks</span>
          </div>
          <div>
            <div className="mb-2 text-[11px] font-medium uppercase tracking-wide text-faint">Task graph</div>
            <TaskGraph tasks={obj.tasks || []} />
          </div>
          <div className="space-y-2">
            <div className="text-[11px] font-medium uppercase tracking-wide text-faint">Tasks</div>
            {(obj.tasks || []).map((t: Task) => (
              <details key={t.id} className="rounded-lg border border-line bg-surface p-3">
                <summary className="flex cursor-pointer items-center justify-between gap-3">
                  <span className="truncate text-sm text-text">{t.title}</span>
                  <Badge tone={taskTone(t.state)}>{t.state}</Badge>
                </summary>
                <div className="mt-2 text-[11px] text-faint">
                  {t.kind} · role {t.role} · attempts {t.attempts}/{t.maxRetries + 1} {t.tokens ? `· ${fmtTokens(t.tokens)} tok` : ''}
                  {t.error ? <span className="text-danger"> · {t.error.slice(0, 120)}</span> : ''}
                </div>
                {t.output && (
                  <pre className="mt-2 max-h-48 overflow-auto whitespace-pre-wrap rounded bg-black/30 p-2 text-[11px] text-muted">{t.output.slice(0, 3000)}</pre>
                )}
              </details>
            ))}
          </div>
          {obj.report && (
            <div>
              <div className="mb-2 text-[11px] font-medium uppercase tracking-wide text-success">Final report</div>
              <pre className="max-h-[40vh] overflow-auto whitespace-pre-wrap rounded-lg border border-success/20 bg-success/5 p-3 text-[12px] text-text">{obj.report}</pre>
            </div>
          )}
          {obj.error && <div className="rounded-lg border border-danger/30 bg-danger/5 p-3 text-[12px] text-danger">{obj.error}</div>}
        </div>
      )}
    </Drawer>
  )
}

/* -------------------------------- dashboard ------------------------------- */
export function DashboardPage() {
  const { employees, objectives, tasks, alerts, activity, projects } = useData()
  const [openObj, setOpenObj] = useState('')
  const online = employees.filter((e) => e.status === 'online' || e.status === 'busy').length
  const running = tasks.filter((t) => t.state === 'running' || t.state === 'assigned').length
  const active = objectives.filter((o) => o.status === 'running' || o.status === 'planning')
  const recent = objectives.slice(0, 8)
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Stat label="Employees online" value={`${online}/${employees.length}`} sub="across all nodes" icon="fleet" tone="success" />
        <Stat label="Active objectives" value={active.length} sub={`${objectives.length} total`} icon="build" tone="primary" />
        <Stat label="Tasks in flight" value={running} sub={`${tasks.length} recent`} icon="activity" tone="info" />
        <Stat label="Open alerts" value={alerts.length} sub={alerts.length ? 'needs attention' : 'all clear'} icon="bell" tone={alerts.length ? 'warn' : 'success'} />
      </div>

      <div className="grid gap-5 xl:grid-cols-[1.5fr_1fr]">
        <Card className="p-5">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-sm font-semibold">Objectives</h2>
            <Button variant="ghost" onClick={() => navigate('/build')}>
              <Icon name="build" className="h-4 w-4" /> New objective
            </Button>
          </div>
          {recent.length === 0 ? (
            <Empty icon="build" title="No objectives yet" hint="Give the CEO an objective and it will plan, dispatch, and report." action={<Button onClick={() => navigate('/build')}>Open Build</Button>} />
          ) : (
            <div className="space-y-2">
              {recent.map((o) => {
                const done = (o.tasks || []).filter((t) => t.state === 'done').length
                const total = (o.tasks || []).length
                const proj = projects.find((p) => p.id === o.projectId)
                return (
                  <button key={o.id} onClick={() => setOpenObj(o.id)} className="w-full rounded-lg border border-line bg-surface p-3 text-left transition hover:border-line2">
                    <div className="flex items-center justify-between gap-3">
                      <span className="min-w-0 truncate text-sm text-text">{o.prompt}</span>
                      <Badge tone={objectiveTone(o.status)}>{o.status}</Badge>
                    </div>
                    <div className="mt-2 flex items-center gap-3">
                      <Progress value={total ? (done / total) * 100 : 0} tone={objectiveTone(o.status) === 'success' ? 'success' : objectiveTone(o.status) === 'danger' ? 'danger' : 'primary'} />
                      <span className="shrink-0 text-[11px] text-faint">
                        {done}/{total}
                        {proj ? ` · ${proj.name}` : ''}
                      </span>
                    </div>
                  </button>
                )
              })}
            </div>
          )}
        </Card>

        <div className="space-y-5">
          <Card className="p-5">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-sm font-semibold">Fleet</h2>
              <button onClick={() => navigate('/fleet')} className="text-xs text-primary-hover hover:underline">View all</button>
            </div>
            {employees.length === 0 ? (
              <Empty icon="fleet" title="No employees" hint="Provision your first AI employee." />
            ) : (
              <div className="space-y-1.5">
                {employees.slice(0, 6).map((e) => (
                  <div key={e.id} className="flex items-center gap-3 rounded-lg px-2 py-1.5 hover:bg-surface">
                    <StatusDot tone={employeeTone(e.status)} />
                    <span className="w-24 shrink-0 truncate text-sm text-text">{e.name}</span>
                    <span className="min-w-0 flex-1 truncate text-xs text-faint">{e.role} · {e.model.replace('opencode/', '')}</span>
                    <Badge tone={employeeTone(e.status)}>{e.status}</Badge>
                  </div>
                ))}
              </div>
            )}
          </Card>
          <Card className="p-5">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-sm font-semibold">Alerts</h2>
              <button onClick={() => navigate('/alerts')} className="text-xs text-primary-hover hover:underline">View all</button>
            </div>
            {alerts.length === 0 ? (
              <div className="py-4 text-center text-xs text-faint">All clear</div>
            ) : (
              <div className="space-y-2">
                {alerts.slice(0, 4).map((a) => (
                  <div key={a.id} className={cx('rounded-lg border p-2 text-xs', a.severity === 'critical' ? 'border-danger/30 bg-danger/5 text-danger' : a.severity === 'warning' ? 'border-warn/30 bg-warn/5 text-warn' : 'border-info/30 bg-info/5 text-info')}>
                    <div className="font-medium">{a.title}</div>
                    <div className="mt-0.5 opacity-80">{a.message.slice(0, 100)}</div>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
      </div>

      <Card className="p-5">
        <h2 className="mb-3 text-sm font-semibold">Recent activity</h2>
        <ActivityFeed items={activity.slice(0, 12)} />
      </Card>

      {openObj && <ObjectiveDrawer id={openObj} onClose={() => setOpenObj('')} />}
    </div>
  )
}

function ActivityFeed({ items }: { items: any[] }) {
  if (!items.length) return <div className="py-4 text-center text-xs text-faint">No activity yet</div>
  return (
    <div className="space-y-1 font-mono text-[11px]">
      {items.map((e, i) => (
        <div key={i} className="flex gap-3 rounded px-1 py-0.5 hover:bg-surface">
          <span className="shrink-0 text-faint">{clock(e.createdAt || e.at)}</span>
          <span className="shrink-0 text-primary-hover">{e.type}</span>
          <span className="min-w-0 flex-1 break-words text-muted">{e.message}</span>
        </div>
      ))}
    </div>
  )
}

/* ---------------------------------- build --------------------------------- */
export function BuildPage() {
  const { projects, objectives } = useData()
  const [prompt, setPrompt] = useState('')
  const [projectId, setProjectId] = useState('')
  const [busy, setBusy] = useState(false)
  const [openObj, setOpenObj] = useState('')

  const dispatch = async () => {
    if (!prompt.trim()) return
    setBusy(true)
    try {
      await api('/objectives', { method: 'POST', body: JSON.stringify({ prompt, projectId: projectId || null }) })
      toast('Objective dispatched to the CEO', 'success')
      setPrompt('')
    } catch (e: any) {
      toast(e.message || 'Failed to dispatch', 'error')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-5">
      <Card className="p-5">
        <h2 className="text-sm font-semibold">Give the CEO an objective</h2>
        <p className="mt-1 text-xs text-faint">The CEO plans a task graph, assigns employees by role, coordinates dependencies, retries failures, and reports back.</p>
        <div className="mt-4 space-y-3">
          <Field label="Objective">
            <Textarea rows={4} value={prompt} onChange={(e) => setPrompt(e.target.value)} placeholder="Build X… describe the outcome and constraints." onKeyDown={(e) => { if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') dispatch() }} />
          </Field>
          <div className="flex flex-wrap items-end gap-3">
            <Field label="Project" className="w-64">
              <Select value={projectId} onChange={(e) => setProjectId(e.target.value)}>
                <option value="">scratch (no project)</option>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </Select>
            </Field>
            <div className="ml-auto flex items-center gap-2">
              <span className="hidden text-[11px] text-faint sm:inline">⌘/Ctrl + Enter</span>
              <Button onClick={dispatch} disabled={busy || !prompt.trim()}>
                {busy ? <Spinner /> : <Icon name="rocket" />} Dispatch
              </Button>
            </div>
          </div>
          {projectId && <div className="text-[11px] text-success">Deliverables land in the project and auto-push on completion.</div>}
        </div>
      </Card>

      <Card className="p-5">
        <h2 className="mb-3 text-sm font-semibold">Recent objectives</h2>
        {objectives.length === 0 ? (
          <Empty icon="build" title="Nothing yet" hint="Dispatch an objective above to get started." />
        ) : (
          <div className="space-y-2">
            {objectives.map((o) => {
              const done = (o.tasks || []).filter((t) => t.state === 'done').length
              const total = (o.tasks || []).length
              return (
                <button key={o.id} onClick={() => setOpenObj(o.id)} className="w-full rounded-lg border border-line bg-surface p-3 text-left hover:border-line2">
                  <div className="flex items-center justify-between gap-3">
                    <span className="min-w-0 truncate text-sm text-text">{o.prompt}</span>
                    <Badge tone={objectiveTone(o.status)}>{o.status}</Badge>
                  </div>
                  <div className="mt-2 flex items-center gap-3">
                    <Progress value={total ? (done / total) * 100 : 0} tone={objectiveTone(o.status) === 'success' ? 'success' : objectiveTone(o.status) === 'danger' ? 'danger' : 'primary'} />
                    <span className="shrink-0 text-[11px] text-faint">{timeAgo(o.createdAt)}</span>
                  </div>
                </button>
              )
            })}
          </div>
        )}
      </Card>

      {openObj && <ObjectiveDrawer id={openObj} onClose={() => setOpenObj('')} />}
    </div>
  )
}

/* ---------------------------------- fleet --------------------------------- */
export function FleetPage() {
  const { employees, projects } = useData()
  const [show, setShow] = useState(false)
  const [open, setOpen] = useState<Employee | null>(null)
  const [q, setQ] = useState('')
  const [role, setRole] = useState('')
  const filtered = employees.filter((e) => (!role || e.role === role) && (!q || e.name.toLowerCase().includes(q.toLowerCase())))

  const recycle = async (e: Employee) => {
    if (!(await confirmDialog(`Recycle ${e.name}? It gets a fresh container.`))) return
    await api(`/employees/${e.id}/recycle`, { method: 'POST' })
    toast(`Recycling ${e.name}`, 'info')
  }
  const destroy = async (e: Employee) => {
    if (!(await confirmDialog(`Destroy ${e.name} and its container?`))) return
    await api(`/employees/${e.id}`, { method: 'DELETE' })
    toast(`Destroyed ${e.name}`, 'success')
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <Input placeholder="Search employees…" value={q} onChange={(e) => setQ(e.target.value)} className="max-w-xs" />
        <Select value={role} onChange={(e) => setRole(e.target.value)} className="w-40">
          <option value="">All roles</option>
          {ROLES.map((r) => (
            <option key={r}>{r}</option>
          ))}
        </Select>
        <Button className="ml-auto" onClick={() => setShow(true)}>
          <Icon name="plus" /> Provision employee
        </Button>
      </div>

      {filtered.length === 0 ? (
        <Empty icon="fleet" title="No employees" hint="Provision your first AI employee — it clones the golden image and comes online in ~30s." action={<Button onClick={() => setShow(true)}>Provision employee</Button>} />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {filtered.map((e) => {
            const m = e.metrics || {}
            const cpu = m.cpus ? Math.min(100, ((m.load1 || 0) / m.cpus) * 100) : 0
            return (
              <Card key={e.id} className="p-4">
                <div className="flex items-start justify-between">
                  <button onClick={() => setOpen(e)} className="min-w-0 text-left">
                    <div className="truncate font-semibold text-text hover:text-primary-hover">{e.name}</div>
                    <div className="text-[11px] uppercase tracking-wide text-faint">{e.title || e.role}</div>
                  </button>
                  <Badge tone={employeeTone(e.status)}>
                    <StatusDot tone={employeeTone(e.status)} /> {e.status}
                  </Badge>
                </div>
                <div className="mt-3 grid grid-cols-2 gap-x-3 gap-y-1 text-[11px] text-faint">
                  <span>model</span>
                  <span className="truncate text-muted">{e.model.replace('opencode/', '')}</span>
                  <span>addr</span>
                  <span className="text-muted">{e.ip}{e.ctid ? ` · ct${e.ctid}` : ''}</span>
                  <span>heartbeat</span>
                  <span className="text-muted">{timeAgo(e.lastHeartbeat)}</span>
                </div>
                <div className="mt-3 space-y-2">
                  <MetricBar label="CPU" pct={cpu} tone={cpu > 80 ? 'danger' : 'primary'} />
                  <MetricBar label="MEM" pct={m.memPct || 0} tone="info" />
                </div>
                <div className="mt-3 flex items-center justify-between border-t border-line pt-3">
                  <span className="truncate text-[11px] text-faint">{e.currentTaskId ? <span className="text-info">running a task…</span> : 'idle'}</span>
                  <div className="flex gap-1.5">
                    <Button variant="ghost" className="px-2 py-1" title="Chat" onClick={() => setOpen(e)}>
                      <Icon name="chat" className="h-3.5 w-3.5" />
                    </Button>
                    <Button variant="ghost" className="px-2 py-1" title="Recycle" onClick={() => recycle(e)}>
                      <Icon name="refresh" className="h-3.5 w-3.5" />
                    </Button>
                    <Button variant="danger" className="px-2 py-1" title="Destroy" onClick={() => destroy(e)}>
                      <Icon name="trash" className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                </div>
              </Card>
            )
          })}
        </div>
      )}

      <ProvisionModal open={show} onClose={() => setShow(false)} />
      {open && <EmployeeDrawer employee={open} onClose={() => setOpen(null)} />}
    </div>
  )
}

function ProvisionModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { templates, nodes } = useData()
  const [form, setForm] = useState({ name: '', role: 'developer', model: MODELS[0], budget: '', gpu: false, instructions: '', nodeId: '' })
  const [busy, setBusy] = useState(false)
  const roleTemplates = templates.filter((t) => t.kind === 'role')
  const apply = (id: string) => {
    const t = roleTemplates.find((x) => x.id === id)
    if (t) setForm((f) => ({ ...f, role: t.role || f.role, model: t.model || f.model, instructions: t.instructions || '' }))
  }
  const submit = async () => {
    if (!form.name) return
    setBusy(true)
    try {
      await api('/employees', {
        method: 'POST',
        body: JSON.stringify({
          name: form.name,
          role: form.role,
          model: form.model,
          monthlyBudgetUsd: form.budget === '' ? null : Number(form.budget),
          gpu: form.gpu,
          instructions: form.instructions || null,
          nodeId: form.nodeId || undefined,
        }),
      })
      toast(`Provisioning ${form.name}…`, 'success')
      onClose()
      setForm({ ...form, name: '', instructions: '' })
    } catch (e: any) {
      toast(e.message || 'Failed', 'error')
    } finally {
      setBusy(false)
    }
  }
  return (
    <Modal open={open} onClose={onClose} title="Provision employee">
      <div className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Name">
            <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="dev-4" />
          </Field>
          <Field label="Role">
            <Select value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })}>
              {ROLES.map((r) => (
                <option key={r}>{r}</option>
              ))}
            </Select>
          </Field>
          <Field label="Model">
            <Select value={form.model} onChange={(e) => setForm({ ...form, model: e.target.value })}>
              {MODELS.map((m) => (
                <option key={m}>{m}</option>
              ))}
            </Select>
          </Field>
          <Field label="Role template">
            <Select defaultValue="" onChange={(e) => apply(e.target.value)}>
              <option value="">— none —</option>
              {roleTemplates.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name.replace('role:', '')}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Node">
            <Select value={form.nodeId} onChange={(e) => setForm({ ...form, nodeId: e.target.value })}>
              <option value="">auto (most free capacity)</option>
              {nodes.map((n) => (
                <option key={n.id} value={n.id}>
                  {n.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Monthly budget $">
            <Input value={form.budget} onChange={(e) => setForm({ ...form, budget: e.target.value })} placeholder="unlimited" />
          </Field>
        </div>
        <Field label="Extra instructions (optional)">
          <Textarea rows={2} value={form.instructions} onChange={(e) => setForm({ ...form, instructions: e.target.value })} placeholder="Role-specific instructions…" />
        </Field>
        <label className="flex items-center gap-2 text-sm text-muted">
          <input type="checkbox" className="accent-primary" checked={form.gpu} onChange={(e) => setForm({ ...form, gpu: e.target.checked })} /> Request GPU
        </label>
      </div>
      <div className="mt-5 flex justify-end gap-2">
        <Button variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button onClick={submit} disabled={busy || !form.name}>
          {busy ? <Spinner /> : null} Provision
        </Button>
      </div>
    </Modal>
  )
}

function EmployeeDrawer({ employee, onClose }: { employee: Employee; onClose: () => void }) {
  const { tasks, projects } = useData()
  const [tab, setTab] = useState<'chat' | 'stats' | 'tasks'>('chat')
  const [messages, setMessages] = useState<{ id: string; role: string; content: string; createdAt: string }[]>([])
  const [text, setText] = useState('')
  const [stats, setStats] = useState<any[]>([])
  const load = () => api(`/employees/${employee.id}/messages`).then(setMessages).catch(() => {})
  usePoll(load, 4000, [employee.id])
  useEffect(() => {
    api('/stats').then(setStats).catch(() => {})
  }, [])
  const st = stats.find((s) => s.employeeId === employee.id)
  const myTasks = tasks.filter((t) => t.assigneeId === employee.id).slice(0, 12)
  const send = async () => {
    if (!text.trim()) return
    const t = text
    setText('')
    setMessages((m) => [...m, { id: 'tmp', role: 'user', content: t, createdAt: new Date().toISOString() }])
    await api(`/employees/${employee.id}/chat`, { method: 'POST', body: JSON.stringify({ text: t }) })
    load()
  }
  return (
    <Drawer
      open
      onClose={onClose}
      width="max-w-2xl"
      title={
        <div className="flex items-center gap-3">
          <StatusDot tone={employeeTone(employee.status)} />
          <div>
            <div className="text-sm font-semibold">{employee.name}</div>
            <div className="text-[11px] uppercase tracking-wide text-faint">
              {employee.role} · {employee.model.replace('opencode/', '')} · {employee.ip}
            </div>
          </div>
        </div>
      }
    >
      <div className="space-y-4">
        {st && (
          <div className="grid grid-cols-4 gap-2">
            {[
              ['done', st.done],
              ['failed', st.failed],
              ['success', `${(st.successRate * 100).toFixed(0)}%`],
              ['tokens', fmtTokens(st.tokens)],
            ].map(([k, v]) => (
              <div key={k as string} className="rounded-lg border border-line bg-surface p-2 text-center">
                <div className="text-[10px] uppercase tracking-wide text-faint">{k}</div>
                <div className="text-sm text-text">{v}</div>
              </div>
            ))}
          </div>
        )}
        <Tabs
          tabs={[
            { id: 'chat', label: 'Chat', icon: 'chat' },
            { id: 'stats', label: 'Details', icon: 'chart' },
            { id: 'tasks', label: 'Tasks', icon: 'build', count: myTasks.length },
          ]}
          value={tab}
          onChange={setTab}
        />
        {tab === 'chat' && (
          <div className="flex h-[50vh] flex-col">
            <div className="flex-1 space-y-2 overflow-y-auto rounded-lg border border-line bg-surface p-3">
              {messages.length === 0 && <div className="text-center text-xs text-faint">Send a message to talk to this employee.</div>}
              {messages.map((m) => (
                <div key={m.id} className={cx('text-[13px]', m.role === 'user' ? 'text-right' : 'text-left')}>
                  <span className={cx('inline-block max-w-[85%] whitespace-pre-wrap rounded-lg px-3 py-1.5', m.role === 'user' ? 'bg-primary-soft text-primary-hover' : 'bg-elevated text-text')}>{m.content}</span>
                </div>
              ))}
            </div>
            <div className="mt-2 flex gap-2">
              <Input value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && send()} placeholder="Message…" />
              <Button onClick={send}>
                <Icon name="send" />
              </Button>
            </div>
          </div>
        )}
        {tab === 'stats' && (
          <div className="grid grid-cols-2 gap-3 text-sm">
            {[
              ['Status', employee.status],
              ['Container', `ct${employee.ctid}`],
              ['Address', employee.ip || '—'],
              ['GPU', employee.gpu ? 'yes' : 'no'],
              ['Budget', employee.monthlyBudgetUsd != null ? `$${employee.monthlyBudgetUsd}/mo` : 'unlimited'],
              ['Last heartbeat', timeAgo(employee.lastHeartbeat)],
            ].map(([k, v]) => (
              <div key={k as string} className="rounded-lg border border-line bg-surface p-3">
                <div className="text-[10px] uppercase tracking-wide text-faint">{k}</div>
                <div className="text-text">{v}</div>
              </div>
            ))}
          </div>
        )}
        {tab === 'tasks' && (
          <div className="space-y-2">
            {myTasks.length === 0 && <div className="text-center text-xs text-faint">No tasks yet</div>}
            {myTasks.map((t) => (
              <div key={t.id} className="flex items-center justify-between rounded-lg border border-line bg-surface p-2 text-xs">
                <span className="truncate text-text">{t.title}</span>
                <Badge tone={taskTone(t.state)}>{t.state}</Badge>
              </div>
            ))}
          </div>
        )}
      </div>
    </Drawer>
  )
}

/* -------------------------------- projects -------------------------------- */
export function ProjectsPage() {
  const { projects, objectives } = useData()
  const [show, setShow] = useState(false)
  const [q, setQ] = useState('')
  const filtered = projects.filter((p) => !q || p.name.toLowerCase().includes(q.toLowerCase()))
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <Input placeholder="Search projects…" value={q} onChange={(e) => setQ(e.target.value)} className="max-w-xs" />
        <Button className="ml-auto" onClick={() => setShow(true)}>
          <Icon name="plus" /> New project
        </Button>
      </div>
      {filtered.length === 0 ? (
        <Empty icon="projects" title="No projects" hint="A project is a git repo every employee can build in." action={<Button onClick={() => setShow(true)}>Create project</Button>} />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {filtered.map((p) => {
            const objs = objectives.filter((o) => o.projectId === p.id)
            return (
              <Card key={p.id} className="group cursor-pointer p-4 transition hover:border-primary/40" onClick={() => navigate(`/projects/${p.id}`)}>
                <div className="flex items-center justify-between">
                  <span className="truncate font-semibold text-text">{p.name}</span>
                  <Icon name="chevron" className="h-4 w-4 text-faint group-hover:text-primary-hover" />
                </div>
                <div className="mt-0.5 line-clamp-2 text-xs text-faint">{p.description || 'No description'}</div>
                <div className="mt-3 flex gap-4 text-[11px] text-faint">
                  <span>{objs.length} objectives</span>
                  <span>{objs.reduce((n, o) => n + (o.tasks || []).length, 0)} tasks</span>
                </div>
                {p.remoteUrl && (
                  <div className="mt-2 truncate text-[11px] text-primary-hover">{p.remoteUrl.replace('https://github.com/', '')}</div>
                )}
              </Card>
            )
          })}
        </div>
      )}
      <NewProjectModal open={show} onClose={() => setShow(false)} />
    </div>
  )
}

function NewProjectModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { templates } = useData()
  const [name, setName] = useState('')
  const [desc, setDesc] = useState('')
  const [templateId, setTemplateId] = useState('')
  const [busy, setBusy] = useState(false)
  const projectTemplates = templates.filter((t) => t.kind === 'project')
  const submit = async () => {
    if (!name) return
    setBusy(true)
    try {
      await api('/projects', { method: 'POST', body: JSON.stringify({ name, description: desc, templateId: templateId || null }) })
      toast(`Project ${name} created`, 'success')
      onClose()
      setName('')
      setDesc('')
    } catch (e: any) {
      toast(e.message || 'Failed', 'error')
    } finally {
      setBusy(false)
    }
  }
  return (
    <Modal open={open} onClose={onClose} title="New project">
      <div className="space-y-3">
        <Field label="Name">
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="tanit-visa" />
        </Field>
        <Field label="Description">
          <Input value={desc} onChange={(e) => setDesc(e.target.value)} placeholder="What should the fleet build?" />
        </Field>
        <Field label="Starter template">
          <Select value={templateId} onChange={(e) => setTemplateId(e.target.value)}>
            <option value="">— none —</option>
            {projectTemplates.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name.replace('project:', '')}
              </option>
            ))}
          </Select>
        </Field>
      </div>
      <div className="mt-5 flex justify-end gap-2">
        <Button variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button onClick={submit} disabled={busy || !name}>
          {busy ? <Spinner /> : null} Create
        </Button>
      </div>
    </Modal>
  )
}

/* ------------------------------- schedules -------------------------------- */
export function SchedulesPage() {
  const { schedules, projects } = useData()
  const [show, setShow] = useState(false)
  const [form, setForm] = useState({ name: '', cron: '0 9 * * 1-5', prompt: '', projectId: '' })
  const [busy, setBusy] = useState(false)
  const create = async () => {
    if (!form.name || !form.prompt) return
    setBusy(true)
    try {
      await api('/schedules', { method: 'POST', body: JSON.stringify({ ...form, projectId: form.projectId || null }) })
      toast('Schedule created', 'success')
      setShow(false)
      setForm({ name: '', cron: '0 9 * * 1-5', prompt: '', projectId: '' })
    } catch (e: any) {
      toast(e.message || 'Invalid cron', 'error')
    } finally {
      setBusy(false)
    }
  }
  const toggle = async (id: string, enabled: boolean) => {
    await api(`/schedules/${id}`, { method: 'PATCH', body: JSON.stringify({ enabled }) })
  }
  const runNow = async (id: string) => {
    await api(`/schedules/${id}/run`, { method: 'POST' })
    toast('Schedule triggered', 'success')
  }
  const del = async (id: string) => {
    if (!(await confirmDialog('Delete this schedule?'))) return
    await api(`/schedules/${id}`, { method: 'DELETE' })
  }
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <p className="text-xs text-faint">Recurring objectives on a cron schedule.</p>
        <Button onClick={() => setShow(true)}>
          <Icon name="plus" /> New schedule
        </Button>
      </div>
      {schedules.length === 0 ? (
        <Empty icon="calendar" title="No schedules" hint="Create one to run an objective on a recurring basis." />
      ) : (
        <div className="space-y-2">
          {schedules.map((s) => (
            <Card key={s.id} className="flex flex-wrap items-center gap-4 p-4">
              <div className="min-w-[180px] flex-1">
                <div className="flex items-center gap-2">
                  <span className="font-medium text-text">{s.name}</span>
                  <Badge tone={s.enabled ? 'success' : 'neutral'}>{s.enabled ? 'enabled' : 'paused'}</Badge>
                </div>
                <div className="mt-0.5 truncate text-xs text-faint">{s.prompt}</div>
              </div>
              <div className="text-[11px] text-faint">
                <div className="font-mono text-muted">{s.cron} <span className="text-faint">· {s.description}</span></div>
                <div>runs {s.runs} · next {s.nextRunAt ? s.nextRunAt.slice(0, 16).replace('T', ' ') : '—'}</div>
              </div>
              <div className="flex gap-1.5">
                <Button variant="ghost" className="px-2.5 py-1" onClick={() => runNow(s.id)}>
                  <Icon name="play" className="h-3.5 w-3.5" /> Run
                </Button>
                <Button variant="ghost" className="px-2.5 py-1" onClick={() => toggle(s.id, !s.enabled)}>
                  <Icon name="power" className="h-3.5 w-3.5" /> {s.enabled ? 'Pause' : 'Resume'}
                </Button>
                <Button variant="danger" className="px-2 py-1" onClick={() => del(s.id)}>
                  <Icon name="trash" className="h-3.5 w-3.5" />
                </Button>
              </div>
            </Card>
          ))}
        </div>
      )}
      <Modal open={show} onClose={() => setShow(false)} title="New schedule">
        <div className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Name">
              <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="nightly triage" />
            </Field>
            <Field label="Cron (min hr dom mon dow)">
              <Input className="font-mono" value={form.cron} onChange={(e) => setForm({ ...form, cron: e.target.value })} />
            </Field>
          </div>
          <Field label="Project">
            <Select value={form.projectId} onChange={(e) => setForm({ ...form, projectId: e.target.value })}>
              <option value="">scratch</option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Objective prompt" hint='e.g. "0 9 * * 1-5" = weekdays 09:00 · "*/30 * * * *" = every 30 min'>
            <Textarea rows={3} value={form.prompt} onChange={(e) => setForm({ ...form, prompt: e.target.value })} />
          </Field>
        </div>
        <div className="mt-5 flex justify-end gap-2">
          <Button variant="ghost" onClick={() => setShow(false)}>
            Cancel
          </Button>
          <Button onClick={create} disabled={busy || !form.name || !form.prompt}>
            {busy ? <Spinner /> : null} Create
          </Button>
        </div>
      </Modal>
    </div>
  )
}

/* --------------------------------- nodes ---------------------------------- */
export function NodesPage() {
  const { nodes } = useData()
  const [show, setShow] = useState(false)
  const [form, setForm] = useState({ name: '', pveNode: '', pveHost: 'https://192.168.0.50:8006', ipPrefix: '10.10.0', ctidBase: '320', ctidMax: '399', maxEmployees: '50', gpuDevices: '/dev/dri/renderD128' })
  const [busy, setBusy] = useState(false)
  const create = async () => {
    setBusy(true)
    try {
      await api('/nodes', {
        method: 'POST',
        body: JSON.stringify({ ...form, pveNode: form.pveNode || form.name, ctidBase: Number(form.ctidBase), ctidMax: Number(form.ctidMax), maxEmployees: Number(form.maxEmployees), gpuDevices: form.gpuDevices ? form.gpuDevices.split(',').map((s) => s.trim()).filter(Boolean) : [] }),
      })
      toast('Node registered', 'success')
      setShow(false)
    } catch (e: any) {
      toast(e.message || 'Failed', 'error')
    } finally {
      setBusy(false)
    }
  }
  const test = async (id: string) => {
    try {
      await api(`/nodes/${id}/test`, { method: 'POST' })
      toast('Node reachable', 'success')
    } catch {
      toast('Node unreachable', 'error')
    }
  }
  const toggle = async (id: string, status: string) => {
    await api(`/nodes/${id}`, { method: 'PATCH', body: JSON.stringify({ status }) })
  }
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <p className="text-xs text-faint">Proxmox infrastructure and capacity.</p>
        <Button onClick={() => setShow(true)}>
          <Icon name="plus" /> Register node
        </Button>
      </div>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {nodes.map((n) => {
          const used = n._count?.employees ?? 0
          return (
            <Card key={n.id} className="p-4">
              <div className="flex items-center justify-between">
                <div>
                  <div className="font-semibold text-text">{n.name}</div>
                  <div className="text-[11px] text-faint">{n.pveHost}</div>
                </div>
                <Badge tone={n.status === 'online' ? 'success' : 'neutral'}>{n.status}</Badge>
              </div>
              <div className="mt-3 grid grid-cols-2 gap-x-3 gap-y-1 text-[11px] text-faint">
                <span>bridge</span>
                <span className="text-muted">{n.bridge}</span>
                <span>worker net</span>
                <span className="text-muted">{n.ipPrefix}.x</span>
                <span>ctid range</span>
                <span className="text-muted">{n.ctidBase}–{n.ctidMax}</span>
                <span>gpu</span>
                <span className="text-muted">{(n.gpuDevices || []).length ? 'yes' : 'no'}</span>
              </div>
              <div className="mt-3">
                <div className="mb-1 flex justify-between text-[10px] uppercase tracking-wide text-faint">
                  <span>capacity</span>
                  <span>{used}/{n.maxEmployees}</span>
                </div>
                <Progress value={n.maxEmployees ? (used / n.maxEmployees) * 100 : 0} tone="info" />
              </div>
              <div className="mt-3 flex gap-1.5">
                <Button variant="ghost" className="px-2.5 py-1" onClick={() => test(n.id)}>
                  Test
                </Button>
                <Button variant="ghost" className="px-2.5 py-1" onClick={() => toggle(n.id, n.status === 'online' ? 'offline' : 'online')}>
                  {n.status === 'online' ? 'Disable' : 'Enable'}
                </Button>
              </div>
            </Card>
          )
        })}
      </div>
      <Modal open={show} onClose={() => setShow(false)} title="Register Proxmox node">
        <div className="grid gap-3 sm:grid-cols-2">
          {(
            [
              ['name', 'Registry name', 'macmini-b'],
              ['pveNode', 'PVE node name', 'macmini'],
              ['pveHost', 'API URL', 'https://host:8006'],
              ['ipPrefix', 'Worker IP prefix', '10.10.0'],
              ['ctidBase', 'CTID base', '320'],
              ['ctidMax', 'CTID max', '399'],
              ['maxEmployees', 'Max employees', '50'],
              ['gpuDevices', 'GPU devices (comma)', '/dev/dri/renderD128'],
            ] as const
          ).map(([k, label, ph]) => (
            <Field key={k} label={label}>
              <Input value={(form as any)[k]} onChange={(e) => setForm({ ...form, [k]: e.target.value })} placeholder={ph} />
            </Field>
          ))}
        </div>
        <div className="mt-5 flex justify-end gap-2">
          <Button variant="ghost" onClick={() => setShow(false)}>
            Cancel
          </Button>
          <Button onClick={create} disabled={busy || !form.name}>
            {busy ? <Spinner /> : null} Register
          </Button>
        </div>
      </Modal>
    </div>
  )
}

/* --------------------------------- usage ---------------------------------- */
export function UsagePage() {
  const { employees } = useData()
  const [usage, setUsage] = useState<any>(null)
  const [stats, setStats] = useState<any[]>([])
  const [monthly, setMonthly] = useState('')
  const [daily, setDaily] = useState('')
  const [enforce, setEnforce] = useState(true)
  usePoll(() => {
    api('/usage').then((u) => {
      setUsage(u)
      setMonthly(u.budgets.monthlyUsd?.toString() ?? '')
      setDaily(u.budgets.dailyUsd?.toString() ?? '')
      setEnforce(u.budgets.enforce)
    }).catch(() => {})
    api('/stats').then(setStats).catch(() => {})
  }, 8000, [])
  const saveBudgets = async () => {
    await api('/settings', { method: 'PUT', body: JSON.stringify({ monthlyBudgetUsd: monthly === '' ? null : Number(monthly), dailyBudgetUsd: daily === '' ? null : Number(daily), enforce }) })
    toast('Budgets saved', 'success')
  }
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Stat label="Spend this month" value={`$${(usage?.monthCost ?? 0).toFixed(4)}`} icon="dollar" tone="primary" />
        <Stat label="Spend today" value={`$${(usage?.dayCost ?? 0).toFixed(4)}`} icon="clock" tone="info" />
        <Stat label="Tokens this month" value={fmtTokens(usage?.monthTokens)} icon="activity" tone="success" />
        <Stat label="Requests" value={usage?.requests ?? 0} icon="chart" tone="neutral" />
      </div>
      <div className="grid gap-5 lg:grid-cols-2">
        <Card className="p-5">
          <h3 className="mb-3 text-sm font-semibold">Tokens by model</h3>
          <BarList items={(usage?.byModel ?? []).map((b: any) => ({ label: b.key.replace('opencode/', ''), value: b.tokens, sub: `${b.requests} req` }))} />
        </Card>
        <Card className="p-5">
          <h3 className="mb-3 text-sm font-semibold">Tokens by employee</h3>
          <BarList items={(usage?.byEmployee ?? []).map((b: any) => ({ label: b.key, value: b.tokens, sub: `${b.requests} req` }))} />
        </Card>
        <Card className="p-5">
          <h3 className="mb-3 text-sm font-semibold">Daily tokens (30d)</h3>
          <BarList items={(usage?.byDay ?? []).map((b: any) => ({ label: b.key.slice(5), value: b.tokens }))} />
        </Card>
        <Card className="p-5">
          <h3 className="mb-3 text-sm font-semibold">Employee performance</h3>
          <table className="w-full text-xs">
            <thead>
              <tr className="text-left text-faint">
                <th className="pb-2 font-medium">Employee</th>
                <th className="pb-2 text-right font-medium">Done</th>
                <th className="pb-2 text-right font-medium">Failed</th>
                <th className="pb-2 text-right font-medium">Rate</th>
                <th className="pb-2 text-right font-medium">Avg</th>
              </tr>
            </thead>
            <tbody>
              {stats.map((s) => (
                <tr key={s.employeeId} className="border-t border-line">
                  <td className="py-1.5 text-text">{s.name}</td>
                  <td className="py-1.5 text-right text-success">{s.done}</td>
                  <td className="py-1.5 text-right text-danger">{s.failed}</td>
                  <td className="py-1.5 text-right text-muted">{(s.successRate * 100).toFixed(0)}%</td>
                  <td className="py-1.5 text-right text-faint">{fmtDuration(s.avgSeconds)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      </div>
      <Card className="p-5">
        <h3 className="mb-3 text-sm font-semibold">Budgets</h3>
        <div className="flex flex-wrap items-end gap-4">
          <Field label="Monthly $">
            <Input value={monthly} onChange={(e) => setMonthly(e.target.value)} placeholder="unlimited" className="w-36" />
          </Field>
          <Field label="Daily $">
            <Input value={daily} onChange={(e) => setDaily(e.target.value)} placeholder="unlimited" className="w-36" />
          </Field>
          <label className="flex items-center gap-2 pb-2 text-sm text-muted">
            <input type="checkbox" className="accent-primary" checked={enforce} onChange={(e) => setEnforce(e.target.checked)} /> Pause dispatch over budget
          </label>
          <Button className="mb-0.5" onClick={saveBudgets}>
            Save
          </Button>
        </div>
      </Card>
    </div>
  )
}

/* --------------------------------- alerts --------------------------------- */
export function AlertsPage() {
  const { alerts } = useData()
  const ack = async (id: string) => {
    await api(`/alerts/${id}/ack`, { method: 'POST' })
  }
  const ackAll = async () => {
    await api('/alerts/ack-all', { method: 'POST' })
    toast('All alerts acknowledged', 'success')
  }
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <p className="text-xs text-faint">{alerts.length} open alert{alerts.length === 1 ? '' : 's'}</p>
        {alerts.length > 0 && (
          <Button variant="ghost" onClick={ackAll}>
            <Icon name="check" /> Acknowledge all
          </Button>
        )}
      </div>
      {alerts.length === 0 ? (
        <Empty icon="check" title="All clear" hint="No open alerts." />
      ) : (
        <div className="space-y-2">
          {alerts.map((a) => (
            <Card key={a.id} className={cx('flex flex-wrap items-center gap-3 p-4', a.severity === 'critical' && 'border-danger/30', a.severity === 'warning' && 'border-warn/30')}>
              <div className={cx('grid h-9 w-9 shrink-0 place-items-center rounded-lg border', a.severity === 'critical' ? 'border-danger/40 bg-danger/10 text-danger' : a.severity === 'warning' ? 'border-warn/40 bg-warn/10 text-warn' : 'border-info/40 bg-info/10 text-info')}>
                <Icon name="alert" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="text-sm font-medium text-text">{a.title}</span>
                  <Badge tone={severityTone(a.severity)}>{a.severity}</Badge>
                </div>
                <div className="mt-0.5 break-words text-xs text-muted">{a.message}</div>
                <div className="mt-0.5 text-[10px] uppercase tracking-wide text-faint">{a.type} · {timeAgo(a.createdAt)}</div>
              </div>
              <Button variant="ghost" className="px-2.5 py-1" onClick={() => ack(a.id)}>
                Acknowledge
              </Button>
            </Card>
          ))}
        </div>
      )}
    </div>
  )
}

/* -------------------------------- activity -------------------------------- */
export function ActivityPage() {
  const { activity } = useData()
  const [q, setQ] = useState('')
  const [type, setType] = useState('')
  const types = useMemo(() => [...new Set(activity.map((e) => e.type))].sort(), [activity])
  const filtered = activity.filter((e) => (!type || e.type === type) && (!q || e.message.toLowerCase().includes(q.toLowerCase())))
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <Input placeholder="Search activity…" value={q} onChange={(e) => setQ(e.target.value)} className="max-w-xs" />
        <Select value={type} onChange={(e) => setType(e.target.value)} className="w-56">
          <option value="">All types</option>
          {types.map((t) => (
            <option key={t}>{t}</option>
          ))}
        </Select>
        <span className="ml-auto text-xs text-faint">{filtered.length} events</span>
      </div>
      <Card className="p-4">
        <ActivityFeed items={filtered.slice(0, 500)} />
      </Card>
    </div>
  )
}

export { TaskGraph, ActivityFeed }
