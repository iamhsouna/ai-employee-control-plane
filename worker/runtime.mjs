#!/usr/bin/env node
/*
 * AI Employee Runtime
 * -------------------
 * Lives inside every worker LXC. It:
 *   1. Enrolls with the control plane (identifying itself by container IP).
 *   2. Heartbeats status + local resource metrics.
 *   3. Pulls assigned tasks and executes them via the OpenCode CLI.
 *   4. Streams task output back to the control plane as events.
 *
 * Only Node built-ins are used so the golden image stays tiny.
 */
import os from 'node:os'
import fs from 'node:fs'
import path from 'node:path'
import http from 'node:http'
import { spawn } from 'node:child_process'

const CONTROL_URL = process.env.CONTROL_URL || 'http://10.10.0.10:4000'
const IDENTITY_FILE = process.env.IDENTITY_FILE || '/etc/ai-employee/identity.json'
const WORKSPACE_ROOT = process.env.WORKSPACE_ROOT || '/workspace'
const OPENCODE_BIN = process.env.OPENCODE_BIN || 'opencode'
const POLL_MS = Number(process.env.POLL_MS || 2500)
const HEARTBEAT_MS = Number(process.env.HEARTBEAT_MS || 10000)
const TASK_EXEC_TIMEOUT_MS = Number(process.env.TASK_EXEC_TIMEOUT_MS || 900000)
const FALLBACK_MODELS = (
  process.env.FALLBACK_MODELS ||
  'opencode/big-pickle,opencode/space-bunny-free,opencode/longcat-2.5-preview-free,opencode/fledge-alpha-free,opencode/nemotron-3.5-lightning-free,opencode/ling-3.1-flash-free'
)
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean)

const log = (...a) => console.log(new Date().toISOString(), ...a)

function hostIp() {
  const ifaces = os.networkInterfaces()
  for (const name of Object.keys(ifaces)) {
    for (const addr of ifaces[name] || []) {
      if (addr.family === 'IPv4' && !addr.internal) return addr.address
    }
  }
  return '127.0.0.1'
}

let identity = null
let busy = false
let currentTaskId = null

function loadIdentity() {
  try {
    return JSON.parse(fs.readFileSync(IDENTITY_FILE, 'utf8'))
  } catch {
    return null
  }
}

function saveIdentity(obj) {
  fs.mkdirSync(path.dirname(IDENTITY_FILE), { recursive: true })
  fs.writeFileSync(IDENTITY_FILE, JSON.stringify(obj, null, 2))
}

async function api(method, path, body, token) {
  const res = await fetch(`${CONTROL_URL}${path}`, {
    method,
    headers: {
      ...(body ? { 'content-type': 'application/json' } : {}),
      ...(token ? { 'x-worker-token': token } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  })
  const text = await res.text()
  let json = null
  try {
    json = text ? JSON.parse(text) : null
  } catch {
    /* non-json */
  }
  return { status: res.status, json, text }
}

async function enroll() {
  const payload = { ip: hostIp(), hostname: os.hostname() }
  log('enrolling as', payload)
  const { status, json } = await api('POST', '/api/worker/enroll', payload)
  if (status !== 200 || !json) throw new Error(`enroll failed: ${status} ${JSON.stringify(json)}`)
  identity = json
  saveIdentity(identity)
  log(`enrolled: ${identity.name} (${identity.role}) model=${identity.model}`)
  return identity
}

function metrics() {
  const [load1] = os.loadavg()
  const memTotal = os.totalmem()
  const memUsed = memTotal - os.freemem()
  return {
    hostname: os.hostname(),
    ip: hostIp(),
    cpus: os.cpus().length,
    load1: Number(load1.toFixed(2)),
    memTotal,
    memUsed,
    memPct: Number(((memUsed / memTotal) * 100).toFixed(1)),
    uptime: Math.round(os.uptime()),
    busy,
    currentTaskId,
    gpu: fs.existsSync('/dev/dri'),
  }
}

async function heartbeat() {
  try {
    await api('POST', '/api/worker/heartbeat', { status: busy ? 'busy' : 'online', metrics: metrics() }, identity.token)
  } catch (err) {
    log('heartbeat error', String(err))
  }
}

function runOpenCode(prompt, workspace, model) {
  return new Promise((resolve) => {
    // --auto auto-approves tool permissions so the agent never blocks on a
    // prompt (there is no TTY inside the worker). --format json gives us raw
    // events including per-step token usage and cost for metering.
    const child = spawn(OPENCODE_BIN, ['run', '--auto', '--format', 'json', '--model', model, prompt], {
      cwd: workspace,
      env: { ...process.env, CI: '1' },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let buf = ''
    let text = ''
    const usage = { inputTokens: 0, outputTokens: 0, reasoningTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, cost: 0 }
    let settled = false
    const finish = (result) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve(result)
    }
    const timer = setTimeout(() => {
      try {
        child.kill('SIGKILL')
      } catch {
        /* ignore */
      }
      finish({ code: -1, output: text, usage, error: `task execution timed out after ${TASK_EXEC_TIMEOUT_MS}ms` })
    }, TASK_EXEC_TIMEOUT_MS)

    const handleLine = (line) => {
      const t = line.trim()
      if (!t) return
      let ev
      try {
        ev = JSON.parse(t)
      } catch {
        void api('POST', '/api/worker/events', { taskId: currentTaskId, type: 'worker.log', message: t }, identity.token)
        return
      }
      if (ev.type === 'text' && ev.part?.text) {
        text += ev.part.text
        void api('POST', '/api/worker/events', { taskId: currentTaskId, type: 'worker.log', message: ev.part.text }, identity.token)
      } else if (ev.type === 'step_finish' && ev.part?.tokens) {
        const tk = ev.part.tokens
        usage.inputTokens += tk.input || 0
        usage.outputTokens += tk.output || 0
        usage.reasoningTokens += tk.reasoning || 0
        usage.cacheReadTokens += tk.cache?.read || 0
        usage.cacheWriteTokens += tk.cache?.write || 0
        usage.cost += ev.part.cost || 0
      } else if (ev.type === 'tool' && ev.part) {
        void api(
          'POST',
          '/api/worker/events',
          { taskId: currentTaskId, type: 'worker.tool', message: `tool: ${ev.part.tool || ev.part.name || 'unknown'}` },
          identity.token,
        )
      }
    }
    const onData = (b) => {
      buf += b.toString()
      let idx
      while ((idx = buf.indexOf('\n')) >= 0) {
        handleLine(buf.slice(0, idx))
        buf = buf.slice(idx + 1)
      }
    }
    child.stdout.on('data', onData)
    child.stderr.on('data', onData)
    child.on('error', (err) => finish({ code: -1, output: text, usage, error: String(err) }))
    child.on('close', (code) => {
      if (buf.trim()) handleLine(buf)
      finish({ code: code ?? -1, output: text, usage, error: code === 0 ? undefined : `opencode exited ${code}` })
    })
  })
}

function runCmd(cmd, args, cwd) {
  return new Promise((resolve) => {
    const c = spawn(cmd, args, { cwd, stdio: ['ignore', 'pipe', 'pipe'] })
    let out = ''
    c.stdout.on('data', (d) => (out += d))
    c.stderr.on('data', (d) => (out += d))
    c.on('error', (e) => resolve({ code: -1, out: String(e) }))
    c.on('close', (code) => resolve({ code, out }))
  })
}

async function ensureGit(workspace) {
  if (!fs.existsSync(path.join(workspace, '.git'))) await runCmd('git', ['init', '-q', '-b', 'main'], workspace)
  await runCmd('git', ['config', 'user.email', 'agents@aie.local'], workspace)
  await runCmd('git', ['config', 'user.name', 'AI Employee'], workspace)
  const gi = path.join(workspace, '.gitignore')
  if (!fs.existsSync(gi)) {
    fs.writeFileSync(
      gi,
      ['__pycache__/', '*.pyc', '.pytest_cache/', '*.egg-info/', 'node_modules/', 'dist/', 'build/', '.venv/', 'venv/', '*.log', '.DS_Store', ''].join('\n'),
    )
  }
}

/** Commit the shared project workspace after a task. Retries on index.lock races. */
async function commitWork(workspace, message) {
  for (let i = 0; i < 4; i++) {
    await runCmd('git', ['add', '-A'], workspace)
    const st = await runCmd('git', ['status', '--porcelain'], workspace)
    if (!st.out.trim()) return null
    const c = await runCmd('git', ['commit', '-qm', message], workspace)
    if (c.code === 0) {
      const h = await runCmd('git', ['rev-parse', '--short', 'HEAD'], workspace)
      return h.out.trim()
    }
    if (/index\.lock|another git process/i.test(c.out)) {
      await new Promise((r) => setTimeout(r, 1500))
      continue
    }
    return null
  }
  return null
}

async function executeTask(task) {
  currentTaskId = task.id
  busy = true
  log(`▶ task ${task.id}: ${task.title}`)
  const projectName = (task.project?.name || 'scratch').replace(/[^a-zA-Z0-9_-]/g, '-')
  const workspace = path.join(WORKSPACE_ROOT, projectName)
  fs.mkdirSync(workspace, { recursive: true })
  await ensureGit(workspace)
  try {
    const models = [identity.model, ...FALLBACK_MODELS].filter((m, i, a) => a.indexOf(m) === i)
    const prompt = task.instructions ? `${task.instructions}\n\n---\n\n${task.description}` : task.description
    let code = -1
    let output = ''
    let error
    let usedModel = identity.model
    const totUsage = { inputTokens: 0, outputTokens: 0, reasoningTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, cost: 0 }
    for (const model of models) {
      log(`running with model ${model}`)
      const r = await runOpenCode(prompt, workspace, model)
      code = r.code
      output = r.output
      error = r.error
      if (r.usage) for (const k of Object.keys(totUsage)) totUsage[k] += r.usage[k] || 0
      if (code === 0) {
        usedModel = model
        break
      }
      log(`model ${model} failed (${error}); trying fallback`)
      void api('POST', '/api/worker/events', { taskId: task.id, type: 'worker.warn', message: `model ${model} failed: ${error}`, data: { model } }, identity.token)
    }
    log(`✔ task ${task.id} finished (code ${code})`)
    if (code === 0) {
      const hash = await commitWork(workspace, `${task.kind}: ${task.title}`)
      if (hash) {
        void api('POST', '/api/worker/events', { taskId: task.id, type: 'task.commit', message: `committed ${hash}: ${task.title}` }, identity.token)
      }
    }
    void api(
      'POST',
      '/api/worker/events',
      {
        taskId: task.id,
        type: 'task.usage',
        message: `${usedModel}: ${totUsage.inputTokens + totUsage.outputTokens + totUsage.reasoningTokens} tokens, $${totUsage.cost.toFixed(4)}`,
        data: totUsage,
      },
      identity.token,
    )
    await api('POST', '/api/worker/complete', { taskId: task.id, output, error: code === 0 ? undefined : error, usage: totUsage, model: usedModel }, identity.token)
  } catch (err) {
    await api('POST', '/api/worker/complete', { taskId: task.id, error: String(err) }, identity.token)
  } finally {
    busy = false
    currentTaskId = null
  }
}

async function pollLoop() {
  for (;;) {
    try {
      if (!busy) {
        const { status, json } = await api('GET', '/api/worker/pull', undefined, identity.token)
        if (status === 200 && json?.task) {
          await executeTask(json.task)
        }
      }
    } catch (err) {
      log('poll error', String(err))
    }
    await new Promise((r) => setTimeout(r, POLL_MS))
  }
}

async function ensureWorkspaceMount() {
  try {
    fs.mkdirSync(WORKSPACE_ROOT, { recursive: true })
    const r = await runCmd('mountpoint', ['-q', WORKSPACE_ROOT], '/')
    log(
      r.code === 0
        ? 'shared workspace mount detected'
        : 'warning: /workspace is not a shared mount (artifacts will be container-local)',
    )
  } catch (err) {
    log('workspace check error', String(err))
  }
}

async function main() {
  identity = loadIdentity()
  // Re-enroll on every boot so the control plane can re-issue a token if needed.
  for (let attempt = 1; ; attempt++) {
    try {
      await enroll()
      break
    } catch (err) {
      log(`enroll attempt ${attempt} failed: ${String(err)}; retrying in 5s`)
      await new Promise((r) => setTimeout(r, 5000))
    }
  }

  // tiny health endpoint for debugging
  http
    .createServer((req, res) => {
      res.setHeader('content-type', 'application/json')
      res.end(JSON.stringify({ identity: { name: identity.name, role: identity.role, model: identity.model }, ...metrics() }))
    })
    .listen(7077, '0.0.0.0')

  setInterval(heartbeat, HEARTBEAT_MS)
  void heartbeat()
  await ensureWorkspaceMount()
  void pollLoop()
  log('runtime started')
}

main().catch((err) => {
  console.error('fatal', err)
  process.exit(1)
})
