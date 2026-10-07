import { useState } from 'react'
import { api } from './api'
import { useData } from './data'
import { Badge, Button, Card, Empty, Field, Icon, Input, Select, Spinner, Tabs, Textarea, confirmDialog, toast, usePoll } from './ui'
import { cx, fmtBytes, timeAgo, type AuditEntry, type BackupRec, type UserRec } from './lib'

const ROLE_TONE: Record<string, string> = { admin: 'danger', operator: 'warn', viewer: 'neutral' }

export function SecurityPage() {
  const [tab, setTab] = useState<'users' | 'templates' | 'backups' | 'audit'>('users')
  return (
    <div className="space-y-4">
      <Tabs
        tabs={[
          { id: 'users', label: 'Users & roles', icon: 'shield' },
          { id: 'templates', label: 'Templates', icon: 'file' },
          { id: 'backups', label: 'Backups', icon: 'database' },
          { id: 'audit', label: 'Audit log', icon: 'activity' },
        ]}
        value={tab}
        onChange={setTab}
      />
      {tab === 'users' && <UsersTab />}
      {tab === 'templates' && <TemplatesTab />}
      {tab === 'backups' && <BackupsTab />}
      {tab === 'audit' && <AuditTab />}
    </div>
  )
}

function UsersTab() {
  const [users, setUsers] = useState<UserRec[]>([])
  const [form, setForm] = useState({ email: '', password: '', role: 'viewer' })
  const [busy, setBusy] = useState(false)
  const load = () => api('/users').then(setUsers).catch(() => {})
  usePoll(load, 15000, [])
  const add = async () => {
    if (!form.email || !form.password) return
    setBusy(true)
    try {
      await api('/users', { method: 'POST', body: JSON.stringify(form) })
      toast('User added', 'success')
      setForm({ email: '', password: '', role: 'viewer' })
      load()
    } catch (e: any) {
      toast(e.message || 'Failed', 'error')
    } finally {
      setBusy(false)
    }
  }
  const del = async (u: UserRec) => {
    if (!(await confirmDialog(`Delete ${u.email}?`))) return
    try {
      await api(`/users/${u.id}`, { method: 'DELETE' })
      load()
    } catch (e: any) {
      toast(e.message || 'Failed', 'error')
    }
  }
  return (
    <div className="grid gap-5 lg:grid-cols-[1fr_1.4fr]">
      <Card className="p-5">
        <h3 className="mb-3 text-sm font-semibold">Add user</h3>
        <div className="space-y-3">
          <Field label="Email">
            <Input value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} placeholder="name@company.com" />
          </Field>
          <Field label="Password">
            <Input type="password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} />
          </Field>
          <Field label="Role" hint="viewer = read only · operator = can build · admin = full access">
            <Select value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })}>
              {['viewer', 'operator', 'admin'].map((r) => (
                <option key={r}>{r}</option>
              ))}
            </Select>
          </Field>
          <Button onClick={add} disabled={busy || !form.email || !form.password}>
            {busy ? <Spinner /> : <Icon name="plus" />} Add user
          </Button>
        </div>
      </Card>
      <Card className="p-5">
        <h3 className="mb-3 text-sm font-semibold">Users</h3>
        <div className="divide-y divide-line">
          {users.map((u) => (
            <div key={u.id} className="flex items-center justify-between py-2.5">
              <div>
                <div className="text-sm text-text">{u.email}</div>
                <div className="text-[11px] text-faint">{u.provider} · last login {timeAgo(u.lastLoginAt)}</div>
              </div>
              <div className="flex items-center gap-2">
                <Badge tone={ROLE_TONE[u.role] || 'neutral'}>{u.role}</Badge>
                <button onClick={() => del(u)} className="text-faint hover:text-danger">
                  <Icon name="trash" className="h-4 w-4" />
                </button>
              </div>
            </div>
          ))}
        </div>
      </Card>
    </div>
  )
}

function TemplatesTab() {
  const [templates, setTemplates] = useState<any[]>([])
  const [form, setForm] = useState({ kind: 'role', name: '', role: 'developer', model: 'opencode/big-pickle', instructions: '', files: '{}' })
  const [busy, setBusy] = useState(false)
  const load = () => api('/templates').then(setTemplates).catch(() => {})
  usePoll(load, 15000, [])
  const save = async () => {
    if (!form.name) return
    let files = {}
    if (form.kind === 'project') {
      try {
        files = JSON.parse(form.files)
      } catch {
        toast('Files must be valid JSON', 'error')
        return
      }
    }
    setBusy(true)
    try {
      await api('/templates', { method: 'POST', body: JSON.stringify({ kind: form.kind, name: form.name, role: form.kind === 'role' ? form.role : null, model: form.kind === 'role' ? form.model : null, instructions: form.instructions || null, files }) })
      toast('Template saved', 'success')
      setForm({ ...form, name: '', instructions: '' })
      load()
    } finally {
      setBusy(false)
    }
  }
  const del = async (id: string) => {
    if (!(await confirmDialog('Delete this template?'))) return
    await api(`/templates/${id}`, { method: 'DELETE' })
    load()
  }
  return (
    <div className="grid gap-5 lg:grid-cols-[1fr_1.4fr]">
      <Card className="p-5">
        <h3 className="mb-3 text-sm font-semibold">New template</h3>
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <Field label="Kind">
              <Select value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value })}>
                <option value="role">role</option>
                <option value="project">project</option>
              </Select>
            </Field>
            <Field label="Name">
              <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="role:backend" />
            </Field>
          </div>
          {form.kind === 'role' && (
            <div className="grid grid-cols-2 gap-3">
              <Field label="Role">
                <Input value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })} />
              </Field>
              <Field label="Model">
                <Input value={form.model} onChange={(e) => setForm({ ...form, model: e.target.value })} />
              </Field>
            </div>
          )}
          <Field label={form.kind === 'role' ? 'Instructions' : 'Files (JSON map)'}>
            {form.kind === 'role' ? (
              <Textarea rows={4} value={form.instructions} onChange={(e) => setForm({ ...form, instructions: e.target.value })} />
            ) : (
              <Textarea rows={4} className="font-mono" value={form.files} onChange={(e) => setForm({ ...form, files: e.target.value })} />
            )}
          </Field>
          <Button onClick={save} disabled={busy || !form.name}>
            {busy ? <Spinner /> : <Icon name="plus" />} Save template
          </Button>
        </div>
      </Card>
      <Card className="p-5">
        <h3 className="mb-3 text-sm font-semibold">Templates</h3>
        <div className="grid gap-2 sm:grid-cols-2">
          {templates.map((t) => (
            <div key={t.id} className="rounded-lg border border-line bg-surface p-3">
              <div className="flex items-center justify-between">
                <span className="truncate text-sm text-text">{t.name}</span>
                <button onClick={() => del(t.id)} className="text-faint hover:text-danger">
                  <Icon name="x" className="h-3.5 w-3.5" />
                </button>
              </div>
              <div className="mt-0.5 text-[10px] uppercase tracking-wide text-faint">
                {t.kind}
                {t.role ? ` · ${t.role}` : ''}
                {t.model ? ` · ${t.model.replace('opencode/', '')}` : ''}
              </div>
              {t.instructions && <div className="mt-1 line-clamp-2 text-[11px] text-faint">{t.instructions}</div>}
            </div>
          ))}
        </div>
      </Card>
    </div>
  )
}

function BackupsTab() {
  const [backups, setBackups] = useState<BackupRec[]>([])
  const [busy, setBusy] = useState(false)
  const load = () => api('/backups').then(setBackups).catch(() => {})
  usePoll(load, 10000, [])
  const run = async () => {
    setBusy(true)
    try {
      await api('/backup/run', { method: 'POST', body: JSON.stringify({ target: 'all' }) })
      toast('Backup started', 'success')
      setTimeout(load, 5000)
    } finally {
      setBusy(false)
    }
  }
  const prune = async () => {
    const r = await api('/backup/prune', { method: 'POST' })
    toast(`Pruned ${r.deleted} old dump(s)`, 'success')
    load()
  }
  return (
    <Card className="p-5">
      <div className="mb-3 flex items-center justify-between">
        <h3 className="text-sm font-semibold">Backups</h3>
        <div className="flex gap-2">
          <Button variant="ghost" onClick={prune}>
            <Icon name="trash" /> Prune
          </Button>
          <Button onClick={run} disabled={busy}>
            {busy ? <Spinner /> : <Icon name="database" />} Run backup
          </Button>
        </div>
      </div>
      {backups.length === 0 ? (
        <Empty icon="database" title="No backups yet" hint="Run one, or wait for the schedule." />
      ) : (
        <table className="w-full text-xs">
          <thead>
            <tr className="text-left text-faint">
              <th className="pb-2 font-medium">Kind</th>
              <th className="pb-2 font-medium">Target</th>
              <th className="pb-2 text-right font-medium">Size</th>
              <th className="pb-2 text-right font-medium">Status</th>
              <th className="pb-2 text-right font-medium">When</th>
            </tr>
          </thead>
          <tbody>
            {backups.map((b) => (
              <tr key={b.id} className="border-t border-line">
                <td className="py-2 text-text">{b.kind}</td>
                <td className="py-2 text-muted">{b.target}</td>
                <td className="py-2 text-right text-muted">{fmtBytes(b.sizeBytes)}</td>
                <td className="py-2 text-right">
                  <Badge tone={b.status === 'ok' ? 'success' : b.status === 'failed' ? 'danger' : 'info'}>{b.status}</Badge>
                </td>
                <td className="py-2 text-right text-faint">{timeAgo(b.createdAt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Card>
  )
}

function AuditTab() {
  const [rows, setRows] = useState<AuditEntry[]>([])
  const [q, setQ] = useState('')
  usePoll(() => api('/audit?limit=300').then(setRows).catch(() => {}), 10000, [])
  const filtered = rows.filter((r) => !q || r.action.toLowerCase().includes(q.toLowerCase()) || r.actor.toLowerCase().includes(q.toLowerCase()))
  return (
    <Card className="p-5">
      <div className="mb-3 flex items-center justify-between">
        <h3 className="text-sm font-semibold">Audit log</h3>
        <Input placeholder="Filter…" value={q} onChange={(e) => setQ(e.target.value)} className="max-w-xs" />
      </div>
      <div className="max-h-[60vh] space-y-0.5 overflow-y-auto font-mono text-[11px]">
        {filtered.map((r) => (
          <div key={r.id} className="flex gap-3 rounded px-1 py-0.5 hover:bg-surface">
            <span className="shrink-0 text-faint">{r.createdAt.slice(0, 19).replace('T', ' ')}</span>
            <span className="shrink-0 text-primary-hover">{r.actor}</span>
            <span className="min-w-0 flex-1 break-words text-muted">{r.action}</span>
            <span className={cx('shrink-0', r.status && r.status >= 400 ? 'text-danger' : 'text-success')}>{r.status}</span>
          </div>
        ))}
        {filtered.length === 0 && <div className="py-6 text-center text-xs text-faint">No entries</div>}
      </div>
    </Card>
  )
}
