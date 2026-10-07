import { useEffect, useMemo, useRef, useState } from 'react'
import { api, getToken, login, setToken } from './api'
import { DataProvider, useData } from './data'
import { navigate, parseRoute, useHashRoute } from './router'
import { Badge, Button, ConfirmHost, Field, Icon, Input, Modal, Spinner, Toaster, toast } from './ui'
import { cx, employeeTone } from './lib'
import { BuildPage, DashboardPage, FleetPage, ProjectsPage, SchedulesPage, NodesPage, UsagePage, AlertsPage, ActivityPage } from './pages'
import { SecurityPage } from './security'
import { ProjectWorkspacePage } from './workspace'

/* --------------------------------- login ---------------------------------- */
function Login({ onDone }: { onDone: () => void }) {
  const [pw, setPw] = useState('')
  const [err, setErr] = useState('')
  const [sso, setSso] = useState<{ enabled: boolean }>({ enabled: false })
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    fetch('/api/auth/oidc/config').then((r) => r.json()).then(setSso).catch(() => {})
  }, [])
  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    try {
      setToken(await login(pw))
      onDone()
    } catch {
      setErr('Invalid credentials')
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="grid min-h-full place-items-center p-6">
      <div className="w-full max-w-sm">
        <div className="mb-6 text-center">
          <div className="mx-auto mb-3 grid h-12 w-12 place-items-center rounded-2xl border border-primary/40 bg-primary-soft text-primary-hover">
            <Icon name="rocket" className="h-6 w-6" />
          </div>
          <h1 className="text-lg font-semibold tracking-tight">AI Employee Control Plane</h1>
          <p className="mt-1 text-xs text-faint">Proxmox · OpenCode · orchestration</p>
        </div>
        <form onSubmit={submit} className="card space-y-4 p-6">
          <Field label="Password">
            <Input type="password" autoFocus value={pw} onChange={(e) => setPw(e.target.value)} placeholder="••••••••" />
          </Field>
          {err && <div className="text-xs text-danger">{err}</div>}
          <Button className="w-full" disabled={busy}>
            {busy ? <Spinner /> : null} Sign in
          </Button>
          {sso.enabled && (
            <a href="/api/auth/oidc/login" className="btn-ghost w-full">
              <Icon name="shield" /> Sign in with SSO
            </a>
          )}
        </form>
      </div>
    </div>
  )
}

/* ------------------------------- command palette -------------------------- */
function CommandPalette({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { projects, employees } = useData()
  const [q, setQ] = useState('')
  useEffect(() => setQ(''), [open])
  const items = useMemo(() => {
    const nav = [
      ['dashboard', 'Dashboard', 'dashboard'],
      ['build', 'Build objective', 'rocket'],
      ['fleet', 'Fleet', 'fleet'],
      ['projects', 'Projects', 'projects'],
      ['schedules', 'Schedules', 'calendar'],
      ['nodes', 'Nodes', 'server'],
      ['usage', 'Usage', 'chart'],
      ['security', 'Security', 'shield'],
      ['alerts', 'Alerts', 'bell'],
      ['activity', 'Activity', 'activity'],
    ].map(([id, label, icon]) => ({ key: `nav:${id}`, kind: 'Navigate', label, icon, run: () => navigate(`/${id}`) }))
    const projs = projects.map((p) => ({ key: `p:${p.id}`, kind: 'Project', label: p.name, icon: 'projects', run: () => navigate(`/projects/${p.id}`) }))
    const emps = employees.map((e) => ({ key: `e:${e.id}`, kind: 'Employee', label: e.name, icon: 'fleet', run: () => navigate('/fleet') }))
    const all = [...nav, ...projs, ...emps]
    return all.filter((i) => !q || i.label.toLowerCase().includes(q.toLowerCase()) || i.kind.toLowerCase().includes(q.toLowerCase())).slice(0, 12)
  }, [q, projects, employees])
  const [idx, setIdx] = useState(0)
  useEffect(() => setIdx(0), [q])
  if (!open) return null
  return (
    <div className="fixed inset-0 z-[80] flex items-start justify-center bg-black/60 p-4 pt-[12vh] backdrop-blur-sm" onMouseDown={onClose}>
      <div className="fade-in w-full max-w-lg overflow-hidden rounded-2xl border border-line bg-panel shadow-pop" onMouseDown={(e) => e.stopPropagation()}>
        <div className="flex items-center gap-2 border-b border-line px-4 py-3">
          <Icon name="search" className="text-faint" />
          <input
            autoFocus
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') setIdx((i) => Math.min(i + 1, items.length - 1))
              if (e.key === 'ArrowUp') setIdx((i) => Math.max(i - 1, 0))
              if (e.key === 'Enter' && items[idx]) {
                items[idx].run()
                onClose()
              }
            }}
            placeholder="Jump to…"
            className="w-full bg-transparent text-sm outline-none placeholder-faint"
          />
          <kbd className="rounded border border-line px-1.5 py-0.5 text-[10px] text-faint">esc</kbd>
        </div>
        <div className="max-h-80 overflow-y-auto p-2">
          {items.map((i, n) => (
            <button
              key={i.key}
              onMouseEnter={() => setIdx(n)}
              onClick={() => {
                i.run()
                onClose()
              }}
              className={cx('flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left text-sm', n === idx ? 'bg-primary-soft text-text' : 'text-muted hover:bg-elevated')}
            >
              <Icon name={i.icon} className="h-4 w-4 text-faint" />
              <span className="flex-1 truncate">{i.label}</span>
              <span className="text-[10px] uppercase tracking-wide text-faint">{i.kind}</span>
            </button>
          ))}
          {items.length === 0 && <div className="p-6 text-center text-xs text-faint">No results</div>}
        </div>
      </div>
    </div>
  )
}

/* ---------------------------------- shell --------------------------------- */
const NAV = [
  { id: 'dashboard', label: 'Dashboard', icon: 'dashboard' },
  { id: 'build', label: 'Build', icon: 'rocket' },
  { id: 'fleet', label: 'Fleet', icon: 'fleet' },
  { id: 'projects', label: 'Projects', icon: 'projects' },
  { id: 'schedules', label: 'Schedules', icon: 'calendar' },
  { id: 'nodes', label: 'Nodes', icon: 'server' },
  { id: 'usage', label: 'Usage', icon: 'chart' },
  { id: 'security', label: 'Security', icon: 'shield', admin: true },
  { id: 'alerts', label: 'Alerts', icon: 'bell' },
  { id: 'activity', label: 'Activity', icon: 'activity' },
]

function Shell({ me, onSignOut }: { me: { role: string; email: string } | null; onSignOut: () => void }) {
  const { employees, alerts, projects } = useData()
  const hash = useHashRoute()
  const { page, id } = parseRoute(hash)
  const [palette, setPalette] = useState(false)
  const [navOpen, setNavOpen] = useState(false)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setPalette((p) => !p)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  useEffect(() => setNavOpen(false), [hash])

  const online = employees.filter((e) => e.status === 'online' || e.status === 'busy').length
  const counts: Record<string, number> = { fleet: online, alerts: alerts.length, projects: projects.length }
  const title = page === 'projects' && id ? projects.find((p) => p.id === id)?.name || 'Project' : NAV.find((n) => n.id === page)?.label || 'Dashboard'

  const nav = (
    <nav className="flex flex-col gap-0.5 p-3">
      {NAV.filter((n) => !n.admin || me?.role === 'admin').map((n) => {
        const active = page === n.id
        return (
          <button
            key={n.id}
            onClick={() => navigate(`/${n.id}`)}
            className={cx('flex items-center gap-3 rounded-lg px-3 py-2 text-sm transition', active ? 'bg-primary-soft text-text' : 'text-muted hover:bg-elevated hover:text-text')}
          >
            <Icon name={n.icon} className={cx('h-4 w-4', active ? 'text-primary-hover' : 'text-faint')} />
            <span className="flex-1 text-left">{n.label}</span>
            {counts[n.id] ? <span className={cx('rounded px-1.5 text-[10px]', n.id === 'alerts' ? 'bg-danger/20 text-danger' : 'bg-elevated text-faint')}>{counts[n.id]}</span> : null}
          </button>
        )
      })}
    </nav>
  )

  const body = () => {
    switch (page) {
      case 'build':
        return <BuildPage />
      case 'fleet':
        return <FleetPage />
      case 'projects':
        return id ? <ProjectWorkspacePage id={id} /> : <ProjectsPage />
      case 'schedules':
        return <SchedulesPage />
      case 'nodes':
        return <NodesPage />
      case 'usage':
        return <UsagePage />
      case 'security':
        return me?.role === 'admin' ? <SecurityPage /> : <DashboardPage />
      case 'alerts':
        return <AlertsPage />
      case 'activity':
        return <ActivityPage />
      default:
        return <DashboardPage />
    }
  }

  return (
    <div className="flex h-screen overflow-hidden">
      {/* sidebar */}
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-60 flex-col border-r border-line bg-surface lg:flex">
        <div className="flex items-center gap-2.5 px-5 py-4">
          <div className="grid h-8 w-8 place-items-center rounded-lg border border-primary/40 bg-primary-soft text-primary-hover">
            <Icon name="rocket" className="h-4 w-4" />
          </div>
          <div className="leading-tight">
            <div className="text-sm font-semibold">Control Plane</div>
            <div className="text-[10px] uppercase tracking-widest text-faint">AI employees</div>
          </div>
        </div>
        {nav}
        <div className="mt-auto p-3">
          <div className="rounded-lg border border-line bg-panel p-3">
            <div className="flex items-center gap-2 text-xs text-muted">
              <span className={cx('inline-block h-2 w-2 rounded-full', online ? 'bg-success' : 'bg-faint')} />
              {online} employee{online === 1 ? '' : 's'} online
            </div>
          </div>
        </div>
      </aside>

      {/* mobile nav */}
      {navOpen && (
        <div className="fixed inset-0 z-40 lg:hidden" onClick={() => setNavOpen(false)}>
          <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" />
          <div className="absolute inset-y-0 left-0 w-64 border-r border-line bg-surface" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between px-4 py-4">
              <span className="text-sm font-semibold">Control Plane</span>
              <button onClick={() => setNavOpen(false)} className="text-faint">
                <Icon name="x" />
              </button>
            </div>
            {nav}
          </div>
        </div>
      )}

      <div className="flex min-w-0 flex-1 flex-col lg:pl-60">
        {/* topbar */}
        <header className="sticky top-0 z-20 flex items-center gap-3 border-b border-line bg-bg/80 px-4 py-3 backdrop-blur lg:px-6">
          <button onClick={() => setNavOpen(true)} className="text-muted lg:hidden">
            <Icon name="menu" />
          </button>
          <h1 className="truncate text-sm font-semibold">{title}</h1>
          <button onClick={() => setPalette(true)} className="ml-auto hidden items-center gap-2 rounded-lg border border-line bg-surface px-3 py-1.5 text-xs text-faint hover:text-muted sm:flex">
            <Icon name="search" className="h-3.5 w-3.5" />
            Search
            <kbd className="rounded border border-line px-1 text-[10px]">⌘K</kbd>
          </button>
          <button onClick={() => navigate('/alerts')} className="relative text-muted hover:text-text">
            <Icon name="bell" className="h-5 w-5" />
            {alerts.length > 0 && <span className="absolute -right-1.5 -top-1.5 grid h-4 min-w-[1rem] place-items-center rounded-full bg-danger px-1 text-[10px] font-bold text-white">{alerts.length}</span>}
          </button>
          <div className="flex items-center gap-2 border-l border-line pl-3">
            <span className="hidden text-xs text-faint sm:inline">{me?.email}</span>
            <Badge tone={me?.role === 'admin' ? 'danger' : me?.role === 'operator' ? 'warn' : 'neutral'}>{me?.role || '…'}</Badge>
            <button onClick={onSignOut} className="text-faint hover:text-danger" title="Sign out">
              <Icon name="logout" className="h-4 w-4" />
            </button>
          </div>
        </header>

        <main className="min-h-0 min-w-0 flex-1 overflow-y-auto p-4 lg:p-6">{body()}</main>
      </div>

      <CommandPalette open={palette} onClose={() => setPalette(false)} />
    </div>
  )
}

/* ---------------------------------- app ----------------------------------- */
export default function App() {
  const [authed, setAuthed] = useState(!!getToken())
  const [me, setMe] = useState<{ role: string; email: string } | null>(null)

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
      toast(`SSO error: ${e}`, 'error')
      url.searchParams.delete('sso_error')
      history.replaceState({}, '', url.pathname)
    }
    const tok = getToken()
    if (tok) setToken(tok)
  }, [])

  useEffect(() => {
    if (!authed) return
    api('/me').then(setMe).catch(() => {})
  }, [authed])

  if (!authed) {
    return (
      <>
        <Login onDone={() => setAuthed(true)} />
        <Toaster />
      </>
    )
  }
  return (
    <DataProvider>
      <Shell
        me={me}
        onSignOut={() => {
          setToken('')
          window.location.reload()
        }}
      />
      <Toaster />
      <ConfirmHost />
    </DataProvider>
  )
}
