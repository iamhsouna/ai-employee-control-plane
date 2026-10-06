#!/usr/bin/env node
/*
 * AI Employee Sandbox
 * -------------------
 * Runs inside a dedicated LXC (not the control plane). Provides:
 *   POST /exec                 run a command in a project dir (cwd = project)
 *   POST /run                  start a long-running dev server for a project
 *   POST /stop                 stop a project's dev server
 *   GET  /apps                 list running dev servers
 *   GET  /logs?project=        recent dev-server output
 *   GET  /static/<proj>/<path> serve project files (static preview)
 *   ANY  /proxy/<proj>/<...>   reverse-proxy (HTTP + WebSocket) to the dev server
 *
 * Only Node built-ins. Intended to be reachable only on the internal network.
 */
import http from 'node:http'
import net from 'node:net'
import fs from 'node:fs'
import path from 'node:path'
import { execFile, spawn } from 'node:child_process'

const ROOT = process.env.WORKSPACE_ROOT || '/srv/workspaces'
const PORT = Number(process.env.PORT || 7000)
const EXEC_TIMEOUT = Number(process.env.EXEC_TIMEOUT_MS || 180000)

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/plain; charset=utf-8',
  '.wasm': 'application/wasm',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.map': 'application/json',
}

const slug = (n) => String(n).replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 60)
const projDir = (n) => path.join(ROOT, slug(n))
function safeJoin(base, rel) {
  const p = path.normalize(path.join(base, rel || '.'))
  if (p !== base && !p.startsWith(base + path.sep)) throw new Error('path escapes project')
  return p
}
const readBody = (req) =>
  new Promise((res) => {
    let b = ''
    req.on('data', (d) => (b += d))
    req.on('end', () => res(b))
  })
const sendJson = (res, code, obj) => {
  res.writeHead(code, { 'content-type': 'application/json' })
  res.end(JSON.stringify(obj))
}

/** project -> { pid, port, cmd, startedAt, logs: [], exited, exitCode } */
const apps = new Map()

function stopApp(project) {
  const a = apps.get(project)
  if (a && a.pid) {
    try {
      process.kill(-a.pid, 'SIGKILL')
    } catch {
      try {
        process.kill(a.pid, 'SIGKILL')
      } catch {
        /* ignore */
      }
    }
  }
  if (a) a.exited = true
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://sandbox')
  const parts = url.pathname.split('/').filter(Boolean)

  try {
    if (url.pathname === '/health') return sendJson(res, 200, { ok: true, apps: apps.size })

    if (url.pathname === '/exec' && req.method === 'POST') {
      const body = JSON.parse((await readBody(req)) || '{}')
      const dir = projDir(body.project || 'scratch')
      fs.mkdirSync(dir, { recursive: true })
      const started = Date.now()
      execFile(
        '/bin/bash',
        ['-lc', String(body.cmd || '')],
        { cwd: dir, timeout: EXEC_TIMEOUT, maxBuffer: 8 * 1024 * 1024, env: process.env },
        (err, stdout, stderr) =>
          sendJson(res, 200, {
            ok: !err,
            code: err ? (err.code ?? 1) : 0,
            stdout: stdout || '',
            stderr: stderr || (err ? String(err.message || err) : ''),
            ms: Date.now() - started,
          }),
      )
      return
    }

    if (url.pathname === '/run' && req.method === 'POST') {
      const body = JSON.parse((await readBody(req)) || '{}')
      const project = String(body.project || 'scratch')
      const port = Number(body.port || 5173)
      const dir = projDir(project)
      fs.mkdirSync(dir, { recursive: true })
      stopApp(project)
      const logs = []
      const child = spawn('/bin/bash', ['-lc', String(body.cmd || '')], {
        cwd: dir,
        env: { ...process.env, PORT: String(port), HOST: '0.0.0.0' },
        detached: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      })
      const push = (d) => {
        for (const l of d.toString().split('\n')) {
          if (l.trim()) {
            logs.push(l)
            if (logs.length > 400) logs.shift()
          }
        }
      }
      child.stdout.on('data', push)
      child.stderr.on('data', push)
      child.on('exit', (code) => {
        const a = apps.get(project)
        if (a) {
          a.exited = true
          a.exitCode = code
          a.logs.push(`[process exited ${code}]`)
        }
      })
      apps.set(project, { pid: child.pid, port, cmd: body.cmd, mode: body.mode === 'preserve' ? 'preserve' : 'strip', startedAt: new Date().toISOString(), logs, exited: false })
      return sendJson(res, 200, { ok: true, pid: child.pid, port })
    }

    if (url.pathname === '/stop' && req.method === 'POST') {
      const body = JSON.parse((await readBody(req)) || '{}')
      stopApp(String(body.project || ''))
      return sendJson(res, 200, { ok: true })
    }

    if (url.pathname === '/apps') {
      return sendJson(
        res,
        200,
        [...apps.entries()].map(([project, a]) => ({
          project,
          pid: a.pid,
          port: a.port,
          cmd: a.cmd,
          mode: a.mode,
          startedAt: a.startedAt,
          exited: !!a.exited,
          exitCode: a.exitCode,
        })),
      )
    }

    if (url.pathname === '/logs') {
      const a = apps.get(url.searchParams.get('project') || '')
      return sendJson(res, 200, { logs: a ? a.logs.slice(-200) : [] })
    }

    if (parts[0] === 'static') {
      const project = parts[1]
      let rel = parts.slice(2).join('/')
      const base = projDir(project)
      if (!rel || rel.endsWith('/')) rel += 'index.html'
      try {
        const abs = safeJoin(base, rel)
        if (!fs.existsSync(abs) || fs.statSync(abs).isDirectory()) return sendJson(res, 404, { error: 'not found' })
        res.writeHead(200, { 'content-type': MIME[path.extname(abs).toLowerCase()] || 'application/octet-stream' })
        return fs.createReadStream(abs).pipe(res)
      } catch {
        return sendJson(res, 404, { error: 'not found' })
      }
    }

    if (parts[0] === 'proxy') {
      const project = parts[1]
      const rest = '/' + parts.slice(2).join('/')
      const a = apps.get(project)
      if (!a || a.exited) return sendJson(res, 404, { error: 'no dev server running for this project' })
      // In "preserve" mode the framework is told its public base path, so we
      // forward the original public path; otherwise we strip the proxy prefix.
      const pub = req.headers['x-aie-public-path']
      const basePath = a.mode === 'preserve' && pub ? String(pub) : rest
      const upstream = http.request(
        { host: '127.0.0.1', port: a.port, method: req.method, path: basePath + (url.search || ''), headers: { ...req.headers, host: `127.0.0.1:${a.port}` } },
        (pres) => {
          res.writeHead(pres.statusCode || 502, pres.headers)
          pres.pipe(res)
        },
      )
      upstream.on('error', (e) => {
        if (!res.headersSent) sendJson(res, 502, { error: `dev server unreachable: ${e.message}` })
        else res.end()
      })
      return req.pipe(upstream)
    }

    return sendJson(res, 404, { error: 'not found' })
  } catch (err) {
    return sendJson(res, 500, { error: String(err) })
  }
})

// WebSocket-aware passthrough for dev-server HMR.
server.on('upgrade', (req, socket, head) => {
  const url = new URL(req.url, 'http://sandbox')
  const m = url.pathname.match(/^\/proxy\/([^/]+)(\/.*)?$/)
  if (!m) return socket.destroy()
  const a = apps.get(m[1])
  if (!a || a.exited) return socket.destroy()
  const rest = m[2] || '/'
  const pub = req.headers['x-aie-public-path']
  const basePath = a.mode === 'preserve' && pub ? String(pub) : rest
  const target = net.connect(a.port, '127.0.0.1', () => {
    let raw = `${req.method} ${basePath}${url.search || ''} HTTP/1.1\r\n`
    for (const [k, v] of Object.entries(req.headers)) raw += `${k}: ${v}\r\n`
    raw += '\r\n'
    target.write(raw)
    if (head?.length) target.write(head)
    socket.pipe(target)
    target.pipe(socket)
  })
  target.on('error', () => socket.destroy())
  socket.on('error', () => target.destroy())
})

server.listen(PORT, '0.0.0.0', () => console.log(`[sandbox] listening on :${PORT}, workspace=${ROOT}`))
