import { useEffect, useMemo, useState } from 'react'
import { api } from './api'
import { navigate } from './router'
import { useData } from './data'
import { Badge, Button, Card, Empty, Field, Icon, Input, Select, Spinner, Tabs, Textarea, toast, confirmDialog, usePoll } from './ui'
import { cx, fmtTokens, taskTone, timeAgo, type Commit, type TreeNodeRec } from './lib'

export function ProjectWorkspacePage({ id }: { id: string }) {
  const { projects, refresh } = useData()
  const project = projects.find((p) => p.id === id)
  const [tab, setTab] = useState<'overview' | 'chat' | 'code' | 'preview' | 'terminal' | 'git'>('overview')
  const [status, setStatus] = useState<any>(null)
  const [tree, setTree] = useState<TreeNodeRec[]>([])
  const [commits, setCommits] = useState<Commit[]>([])
  const [file, setFile] = useState('')
  const [content, setContent] = useState('')
  const [dirty, setDirty] = useState(false)
  const [diff, setDiff] = useState('')
  const [messages, setMessages] = useState<any[]>([])
  const [chatText, setChatText] = useState('')
  const [term, setTerm] = useState('')
  const [cmd, setCmd] = useState('')
  const [busy, setBusy] = useState(false)
  const [objPrompt, setObjPrompt] = useState('')
  // preview
  const [previewMode, setPreviewMode] = useState<'static' | 'app'>('static')
  const [previewPath, setPreviewPath] = useState('index.html')
  const [apps, setApps] = useState<any[]>([])
  const [appLogs, setAppLogs] = useState<string[]>([])
  const [appCmd, setAppCmd] = useState('python3 -m http.server $PORT')
  const [appPort, setAppPort] = useState('5173')
  const [appMode, setAppMode] = useState<'strip' | 'preserve'>('strip')
  const [framework, setFramework] = useState('')

  const loadTree = () => api(`/projects/${id}/tree`).then((t) => setTree(t.nodes || [])).catch(() => {})
  const loadStatus = () => api(`/projects/${id}/status`).then(setStatus).catch(() => {})
  const loadCommits = () => api(`/projects/${id}/log`).then(setCommits).catch(() => {})
  const loadMessages = () => api(`/projects/${id}/messages`).then(setMessages).catch(() => {})
  const loadApps = () => api(`/projects/${id}/apps`).then((r) => { setApps(r.apps || []); setAppLogs(r.logs || []) }).catch(() => {})

  useEffect(() => {
    loadTree(); loadStatus(); loadCommits(); loadMessages()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id])
  usePoll(loadMessages, 4000, [id])
  usePoll(loadApps, 6000, [id])

  const openFile = async (p: string) => {
    try {
      const f = await api(`/projects/${id}/file?path=${encodeURIComponent(p)}`)
      setFile(p); setContent(f.content); setDirty(false); setDiff(''); setTab('code')
    } catch { /* ignore */ }
  }
  const saveFile = async () => {
    try {
      await api(`/projects/${id}/file`, { method: 'PUT', body: JSON.stringify({ path: file, content }) })
      setDirty(false)
      toast('Committed', 'success')
      loadTree(); loadCommits(); loadStatus(); refresh()
    } catch (e: any) { toast(e.message, 'error') }
  }
  const newFile = async () => {
    const p = window.prompt('New file path (e.g. src/app.py)')
    if (!p) return
    setFile(p); setContent(''); setDirty(true); setTab('code')
  }
  const delFile = async () => {
    if (!file || !(await confirmDialog(`Delete ${file}?`))) return
    await api(`/projects/${id}/file?path=${encodeURIComponent(file)}`, { method: 'DELETE' })
    setFile(''); setContent(''); loadTree(); loadCommits()
  }
  const sendChat = async () => {
    if (!chatText.trim()) return
    const t = chatText; setChatText('')
    setMessages((m) => [...m, { id: 'tmp', role: 'user', content: t, createdAt: new Date().toISOString() }])
    await api(`/projects/${id}/chat`, { method: 'POST', body: JSON.stringify({ text: t }) })
    loadMessages()
  }
  const runCmd = async () => {
    if (!cmd.trim() || busy) return
    const c = cmd; setCmd(''); setBusy(true)
    setTerm((o) => `${o}\n$ ${c}\n`)
    try {
      const r = await api(`/projects/${id}/exec`, { method: 'POST', body: JSON.stringify({ cmd: c }) })
      setTerm((o) => `${o}${r.stdout || ''}${r.stderr || ''}\n[exit ${r.code} · ${r.ms}ms]\n`)
    } catch (e: any) {
      setTerm((o) => `${o}error: ${e?.message}\n`)
    } finally { setBusy(false); loadTree() }
  }
  const dispatch = async () => {
    if (!objPrompt.trim()) return
    await api('/objectives', { method: 'POST', body: JSON.stringify({ prompt: objPrompt, projectId: id }) })
    setObjPrompt('')
    toast('Objective dispatched', 'success')
    loadStatus(); refresh()
  }
  const startApp = async () => {
    await api(`/projects/${id}/run`, { method: 'POST', body: JSON.stringify({ cmd: appCmd, port: Number(appPort) || 5173, mode: appMode }) })
    setPreviewMode('app')
    setTimeout(loadApps, 1500)
  }
  const stopApp = async () => { await api(`/projects/${id}/stop`, { method: 'POST' }); loadApps() }
  const detect = async () => {
    try {
      const d = await api(`/projects/${id}/detect`)
      setAppCmd(d.cmd); setAppPort(String(d.port)); setAppMode(d.mode); setFramework(d.framework); setPreviewMode('app')
    } catch { /* ignore */ }
  }
  const push = async () => {
    try { await api(`/projects/${id}/push`, { method: 'POST' }); toast('Pushed to remote', 'success'); loadStatus() }
    catch (e: any) { toast(e.message || 'Push failed', 'error') }
  }

  const files = tree.filter((n) => n.type === 'file')
  const running = apps.some((a) => !a.exited)

  if (!project) {
    return (
      <Empty icon="projects" title="Project not found" action={<Button onClick={() => navigate('/projects')}>Back to projects</Button>} />
    )
  }

  return (
    <div className="space-y-4">
      {/* header */}
      <div className="flex flex-wrap items-center gap-3">
        <button onClick={() => navigate('/projects')} className="grid h-9 w-9 place-items-center rounded-lg border border-line text-muted hover:text-text">
          <Icon name="chevron" className="h-4 w-4 rotate-180" />
        </button>
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <h1 className="truncate text-lg font-semibold">{project.name}</h1>
            {status?.project?.remoteUrl && (
              <a href={status.project.remoteUrl} target="_blank" rel="noreferrer" className="text-[11px] text-primary-hover hover:underline">
                {status.project.remoteUrl.replace('https://github.com/', '')}
              </a>
            )}
          </div>
          <div className="text-xs text-faint">
            {status ? `${status.fileCount} files · ${status.openTasks} open · ${status.doneTasks} done` : '…'}
          </div>
        </div>
        <div className="ml-auto flex gap-2">
          <Button variant="ghost" onClick={() => loadStatus()}>
            <Icon name="refresh" /> Refresh
          </Button>
          <Button onClick={push}>
            <Icon name="upload" /> Push
          </Button>
        </div>
      </div>

      {/* build bar */}
      <Card className="flex flex-wrap items-center gap-2 p-3">
        <span className="px-1 text-[11px] font-medium uppercase tracking-wide text-faint">Build here</span>
        <Input className="min-w-[220px] flex-1" value={objPrompt} onChange={(e) => setObjPrompt(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && dispatch()} placeholder={`Give the CEO an objective for ${project.name}…`} />
        <Button onClick={dispatch} disabled={!objPrompt.trim()}>
          <Icon name="rocket" /> Dispatch
        </Button>
      </Card>

      <div className="flex min-h-0 gap-4">
        {/* file tree */}
        <Card className="hidden w-64 shrink-0 flex-col p-3 lg:flex">
          <div className="mb-2 flex items-center justify-between">
            <span className="text-[11px] font-medium uppercase tracking-wide text-faint">Files</span>
            <button onClick={newFile} className="text-xs text-primary-hover hover:underline">+ New</button>
          </div>
          <div className="max-h-[calc(100vh-320px)] overflow-y-auto">
            {tree.map((n) => (
              <button
                key={n.path}
                onClick={() => n.type === 'file' && openFile(n.path)}
                className={cx('block w-full truncate rounded px-2 py-0.5 text-left font-mono text-[11px]', file === n.path ? 'bg-primary-soft text-primary-hover' : n.type === 'dir' ? 'text-faint' : 'text-muted hover:bg-elevated hover:text-text')}
                style={{ paddingLeft: `${(n.path.split('/').length - 1) * 12 + 8}px` }}
              >
                {n.type === 'dir' ? '▸ ' : ''}
                {n.name}
              </button>
            ))}
            {tree.length === 0 && <div className="p-2 text-[11px] text-faint">Empty repository</div>}
          </div>
        </Card>

        {/* main */}
        <div className="min-w-0 flex-1 space-y-4">
          <Tabs
            tabs={[
              { id: 'overview', label: 'Overview', icon: 'dashboard' },
              { id: 'chat', label: 'Chat', icon: 'chat' },
              { id: 'code', label: 'Code', icon: 'file' },
              { id: 'preview', label: 'Preview', icon: 'eye' },
              { id: 'terminal', label: 'Terminal', icon: 'terminal' },
              { id: 'git', label: 'Git', icon: 'git' },
            ]}
            value={tab}
            onChange={setTab}
          />

          {tab === 'overview' && (
            <div className="space-y-4">
              <Card className="p-5">
                <h3 className="mb-3 text-sm font-semibold">Objectives</h3>
                {(status?.objectives || []).length === 0 ? (
                  <Empty icon="build" title="No objectives yet" hint="Use the build bar above." />
                ) : (
                  <div className="space-y-3">
                    {(status.objectives || []).map((o: any) => (
                      <div key={o.id} className="rounded-lg border border-line bg-surface p-3">
                        <div className="flex items-center justify-between gap-3">
                          <span className="min-w-0 truncate text-sm text-text">{o.prompt}</span>
                          <Badge tone={o.status === 'done' ? 'success' : o.status === 'failed' ? 'danger' : 'info'}>{o.status}</Badge>
                        </div>
                        <div className="mt-2 flex flex-wrap gap-1.5">
                          {(o.tasks || []).map((t: any) => (
                            <span key={t.id} className={cx('chip', t.state === 'done' ? 'border-success/30 bg-success/10 text-success' : t.state === 'running' || t.state === 'assigned' ? 'border-info/30 bg-info/10 text-info' : t.state === 'failed' ? 'border-danger/30 bg-danger/10 text-danger' : 'border-line bg-elevated text-faint')}>
                              {t.title.length > 28 ? t.title.slice(0, 28) + '…' : t.title}
                            </span>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </Card>
              <Card className="p-5">
                <h3 className="mb-3 text-sm font-semibold">Recent commits</h3>
                <CommitList commits={commits} onPick={(h) => api(`/projects/${id}/diff?hash=${h}`).then((d) => { setDiff(d.diff); setTab('git') })} />
              </Card>
            </div>
          )}

          {tab === 'chat' && (
            <Card className="flex h-[62vh] flex-col p-4">
              <div className="flex-1 space-y-2 overflow-y-auto rounded-lg border border-line bg-surface p-3">
                {messages.length === 0 && <div className="text-center text-xs text-faint">Talk to the CEO about this project — ask for status, a plan, or changes.</div>}
                {messages.map((m) => (
                  <div key={m.id} className={cx('text-[13px]', m.role === 'user' ? 'text-right' : 'text-left')}>
                    <span className={cx('inline-block max-w-[80%] whitespace-pre-wrap rounded-lg px-3 py-2', m.role === 'user' ? 'bg-primary-soft text-primary-hover' : 'bg-elevated text-text')}>{m.content}</span>
                  </div>
                ))}
              </div>
              <div className="mt-2 flex gap-2">
                <Input value={chatText} onChange={(e) => setChatText(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && sendChat()} placeholder="Message the CEO…" />
                <Button onClick={sendChat}>
                  <Icon name="send" />
                </Button>
              </div>
            </Card>
          )}

          {tab === 'code' && (
            <Card className="flex h-[62vh] flex-col p-4">
              {file ? (
                <>
                  <div className="mb-2 flex items-center gap-2">
                    <span className="font-mono text-xs text-primary-hover">{file}{dirty ? ' •' : ''}</span>
                    <div className="ml-auto flex gap-2">
                      <Button onClick={saveFile} disabled={!dirty}>
                        <Icon name="check" /> Save &amp; commit
                      </Button>
                      <Button variant="danger" onClick={delFile}>
                        <Icon name="trash" />
                      </Button>
                    </div>
                  </div>
                  <textarea
                    value={content}
                    onChange={(e) => { setContent(e.target.value); setDirty(true) }}
                    spellCheck={false}
                    className="min-h-0 flex-1 resize-none rounded-lg border border-line bg-bg p-3 font-mono text-[12px] text-text outline-none focus:border-primary"
                  />
                </>
              ) : (
                <div className="grid h-full place-items-center text-xs text-faint">Select a file from the tree to edit</div>
              )}
            </Card>
          )}

          {tab === 'preview' && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <Tabs tabs={[{ id: 'static', label: 'Static files' }, { id: 'app', label: 'Dev server' }]} value={previewMode} onChange={(v) => setPreviewMode(v as any)} />
                <div className="ml-auto flex items-center gap-2">
                  {previewMode === 'static' ? (
                    <>
                      <Input value={previewPath} onChange={(e) => setPreviewPath(e.target.value)} className="w-56 font-mono" />
                      <a href={`/api/projects/${id}/preview/${previewPath}`} target="_blank" rel="noreferrer" className="btn-ghost">
                        <Icon name="external" /> Open
                      </a>
                    </>
                  ) : (
                    <a href={`/api/projects/${id}/app/`} target="_blank" rel="noreferrer" className="btn-ghost">
                      <Icon name="external" /> Open
                    </a>
                  )}
                </div>
              </div>

              {previewMode === 'app' && (
                <Card className="flex flex-wrap items-center gap-2 p-3">
                  <Button variant="ghost" onClick={detect}>
                    <Icon name="build" /> Detect
                  </Button>
                  {framework && <span className="text-[10px] uppercase tracking-wide text-faint">{framework}</span>}
                  <Input className="min-w-[240px] flex-1 font-mono" value={appCmd} onChange={(e) => setAppCmd(e.target.value)} />
                  <Input className="w-20 font-mono" value={appPort} onChange={(e) => setAppPort(e.target.value)} />
                  {running ? (
                    <Button variant="danger" onClick={stopApp}>
                      <Icon name="stop" /> Stop
                    </Button>
                  ) : (
                    <Button onClick={startApp}>
                      <Icon name="play" /> Start
                    </Button>
                  )}
                  <Badge tone={running ? 'success' : 'neutral'}>{running ? `running :${apps.find((a) => !a.exited)?.port}` : 'stopped'}</Badge>
                </Card>
              )}

              {previewMode === 'static' ? (
                <iframe title="preview" src={`/api/projects/${id}/preview/${previewPath}`} className="h-[62vh] w-full rounded-xl border border-line bg-white" />
              ) : running ? (
                <iframe title="app" src={`/api/projects/${id}/app/`} className="h-[62vh] w-full rounded-xl border border-line bg-white" />
              ) : (
                <pre className="h-[62vh] overflow-auto rounded-xl border border-line bg-bg p-3 font-mono text-[11px] text-muted">{appLogs.length ? appLogs.join('\n') : 'Start a dev server. Detect fills the command automatically (Vite/Next/Django/static).'}</pre>
              )}
            </div>
          )}

          {tab === 'terminal' && (
            <Card className="flex h-[62vh] flex-col p-4">
              <pre className="min-h-0 flex-1 overflow-auto rounded-lg border border-line bg-bg p-3 font-mono text-[12px] text-muted">{term || 'Runs in the isolated sandbox (cwd = project root). Try: ls · python3 -m pytest -q · npm test'}</pre>
              <div className="mt-2 flex items-center gap-2">
                <span className="pl-1 font-mono text-primary-hover">$</span>
                <Input className="font-mono" value={cmd} onChange={(e) => setCmd(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && runCmd()} placeholder="command" />
                <Button onClick={runCmd} disabled={busy}>
                  {busy ? <Spinner /> : <Icon name="terminal" />} Run
                </Button>
              </div>
            </Card>
          )}

          {tab === 'git' && (
            <div className="grid gap-4 xl:grid-cols-2">
              <Card className="p-5">
                <h3 className="mb-3 text-sm font-semibold">History</h3>
                <CommitList commits={commits} onPick={(h) => api(`/projects/${id}/diff?hash=${h}`).then((d) => setDiff(d.diff))} />
              </Card>
              <Card className="p-5">
                <h3 className="mb-3 text-sm font-semibold">Diff</h3>
                <pre className="max-h-[55vh] overflow-auto whitespace-pre-wrap rounded-lg border border-line bg-bg p-3 text-[11px] text-muted">{diff || 'Select a commit to view its diff.'}</pre>
              </Card>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

function CommitList({ commits, onPick }: { commits: Commit[]; onPick: (hash: string) => void }) {
  if (!commits.length) return <div className="py-4 text-center text-xs text-faint">No commits yet</div>
  return (
    <div className="space-y-1">
      {commits.map((c) => (
        <button key={c.hash} onClick={() => onPick(c.hash)} className="flex w-full items-center gap-3 rounded-lg border border-line bg-surface px-3 py-1.5 text-left text-xs hover:border-line2">
          <span className="font-mono text-primary-hover">{c.hash.slice(0, 7)}</span>
          <span className="min-w-0 flex-1 truncate text-muted">{c.subject}</span>
          <span className="shrink-0 text-faint">{c.date.slice(0, 10)}</span>
        </button>
      ))}
    </div>
  )
}
