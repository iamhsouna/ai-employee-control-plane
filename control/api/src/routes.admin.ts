import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import fs from 'node:fs'
import path from 'node:path'
import { exec as execCb } from 'node:child_process'
import { promisify } from 'node:util'
import { prisma } from './db.js'
import { bearer, hashPassword, signToken, verifyLocal, verifyToken, type AuthUser, type Role } from './auth.js'
import { config } from './config.js'
import { createEmployee, destroyEmployee, pveClientFor, recycleEmployee } from './provisioner.js'
import { createChat, createObjective, logEvent, pushProjectById, tick } from './orchestrator.js'
import { ensureProject, gitLog, gitShow, listTree, readProjectFile, seedFiles, projectDir, safeJoin, commitAll, projectSlug } from './git.js'
import { usageSummary } from './metering.js'
import { getSettings, setSettings } from './settings.js'
import { isValidCron, nextRun, describeCron } from './cron.js'
import { runSchedule } from './schedules.js'
import { oidcCallback, oidcEnabled, oidcLoginUrl } from './oidc.js'
import { runBackup, pruneBackups } from './backup.js'

const execShell = promisify(execCb)

const MIME: Record<string, string> = {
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
  '.py': 'text/plain; charset=utf-8',
  '.ts': 'text/plain; charset=utf-8',
  '.pdf': 'application/pdf',
  '.wasm': 'application/wasm',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
}

function redact(body: any) {
  if (!body || typeof body !== 'object') return body
  const clone: any = Array.isArray(body) ? [...body] : { ...body }
  for (const k of Object.keys(clone)) {
    if (/pass|secret|token/i.test(k)) clone[k] = '***'
  }
  return clone
}

function cookieToken(req: FastifyRequest): string | undefined {
  const c = req.headers.cookie
  if (!c) return undefined
  const m = c.match(/(?:^|;\s*)aie_token=([^;]+)/)
  return m ? decodeURIComponent(m[1]) : undefined
}

/** Authenticate and enforce role-based access. GET = any role; mutations = operator+; some = admin. */
async function authenticate(req: FastifyRequest, reply: FastifyReply) {
  const user = verifyToken(bearer(req.headers.authorization) ?? cookieToken(req))
  if (!user) {
    reply.code(401).send({ error: 'unauthorized' })
    return
  }
  ;(req as any).user = user
  const url = req.url
  // Admin-only even for reads.
  if ((url.startsWith('/api/users') || url.startsWith('/api/audit')) && user.role !== 'admin') {
    reply.code(403).send({ error: 'admin role required' })
    return
  }
  if (req.method === 'GET') return
  const adminOnly =
    url.startsWith('/api/users') ||
    (url.startsWith('/api/settings') && req.method !== 'GET') ||
    (url.startsWith('/api/nodes') && req.method === 'DELETE') ||
    (url.startsWith('/api/employees') && req.method === 'DELETE')
  if (adminOnly && user.role !== 'admin') {
    reply.code(403).send({ error: 'admin role required' })
    return
  }
  if (!adminOnly && user.role === 'viewer') {
    reply.code(403).send({ error: 'read-only role cannot perform this action' })
  }
}

export async function adminRoutes(app: FastifyInstance) {
  app.post('/api/login', async (req, reply) => {
    const body = (req.body ?? {}) as { email?: string; password?: string }
    if (!body.password) return reply.code(400).send({ error: 'password required' })
    if (body.email) {
      const u = await verifyLocal(body.email, body.password)
      if (!u) return reply.code(401).send({ error: 'invalid credentials' })
      return { token: signToken({ sub: u.id, email: u.email, role: u.role as Role }), email: u.email, role: u.role }
    }
    // Password-only bootstrap admin login.
    if (body.password === config.adminPassword) {
      const admin = await prisma.user.findFirst({ where: { role: 'admin' }, orderBy: { createdAt: 'asc' } })
      return {
        token: signToken({ sub: admin?.id ?? 'bootstrap', email: admin?.email ?? config.auth.adminEmail, role: 'admin' }),
        email: admin?.email ?? config.auth.adminEmail,
        role: 'admin',
      }
    }
    return reply.code(401).send({ error: 'invalid password' })
  })

  /* OIDC / SSO (public) */
  app.get('/api/auth/oidc/config', async () => ({ enabled: oidcEnabled(), issuer: config.oidc.issuer || null }))
  app.get('/api/auth/oidc/login', async (req, reply) => {
    if (!oidcEnabled()) return reply.code(404).send({ error: 'OIDC not configured' })
    try {
      return reply.redirect(await oidcLoginUrl())
    } catch (err) {
      return reply.code(500).send({ error: String(err) })
    }
  })
  app.get('/api/auth/oidc/callback', async (req, reply) => {
    const q = req.query as any
    try {
      const { token } = await oidcCallback(String(q.code), String(q.state))
      return reply.redirect(`${config.auth.dashboardUrl}/?sso_token=${encodeURIComponent(token)}`)
    } catch (err) {
      return reply.redirect(`${config.auth.dashboardUrl}/?sso_error=${encodeURIComponent(String(err))}`)
    }
  })

  app.register(async (secured) => {
    secured.addHook('preHandler', authenticate)
    // Generic audit trail for every mutating request.
    secured.addHook('onResponse', async (req, reply) => {
      if (req.method === 'GET') return
      const user = (req as any).user as AuthUser | undefined
      try {
        await prisma.auditLog.create({
          data: {
            actor: user?.email ?? 'unknown',
            role: user?.role ?? null,
            action: `${req.method} ${req.url.split('?')[0]}`,
            targetType: 'http',
            targetId: req.url.split('?')[0],
            detail: redact((req as any).body) as any,
            ip: req.ip,
            status: reply.statusCode,
          },
        })
      } catch {
        /* audit is best-effort */
      }
    })

    secured.get('/api/me', async (req) => (req as any).user)

    /* Users (admin only) */
    secured.get('/api/users', async () =>
      (await prisma.user.findMany({ orderBy: { createdAt: 'asc' } })).map(({ passwordHash, ...u }) => u),
    )
    secured.post('/api/users', async (req, reply) => {
      const b = (req.body ?? {}) as any
      if (!b.email || !b.password) return reply.code(400).send({ error: 'email and password required' })
      const exists = await prisma.user.findUnique({ where: { email: b.email } })
      if (exists) return reply.code(409).send({ error: 'email exists' })
      const { passwordHash, ...u } = await prisma.user.create({
        data: { email: b.email, name: b.name ?? null, role: b.role ?? 'viewer', provider: 'local', passwordHash: hashPassword(b.password) },
      })
      return reply.code(201).send(u)
    })
    secured.patch('/api/users/:id', async (req, reply) => {
      const id = (req.params as any).id
      const b = (req.body ?? {}) as any
      const data: any = {}
      if (b.role) data.role = b.role
      if ('name' in b) data.name = b.name
      if (b.password) data.passwordHash = hashPassword(b.password)
      const { passwordHash, ...u } = await prisma.user.update({ where: { id }, data })
      return u
    })
    secured.delete('/api/users/:id', async (req, reply) => {
      const id = (req.params as any).id
      const target = await prisma.user.findUnique({ where: { id } })
      if (!target) return reply.code(404).send({ error: 'not found' })
      if (target.role === 'admin') {
        const admins = await prisma.user.count({ where: { role: 'admin' } })
        if (admins <= 1) return reply.code(400).send({ error: 'cannot delete the last admin' })
      }
      await prisma.user.delete({ where: { id } })
      return { ok: true }
    })

    /* Audit log */
    secured.get('/api/audit', async (req) =>
      prisma.auditLog.findMany({ orderBy: { createdAt: 'desc' }, take: Math.min(Number((req.query as any).limit ?? 200), 1000) }),
    )

    secured.get('/api/overview', async () => {
      const [employees, objectives, tasks, events, projects, nodes, alerts, schedules, templates] = await Promise.all([
        prisma.employee.findMany({ orderBy: { createdAt: 'asc' } }),
        prisma.objective.findMany({ orderBy: { createdAt: 'desc' }, take: 20, include: { tasks: true } }),
        prisma.task.findMany({ orderBy: { createdAt: 'desc' }, take: 200 }),
        prisma.event.findMany({ orderBy: { createdAt: 'desc' }, take: 50 }),
        prisma.project.findMany({ orderBy: { createdAt: 'asc' } }),
        prisma.node.findMany({ include: { _count: { select: { employees: true } } }, orderBy: { createdAt: 'asc' } }),
        prisma.alert.findMany({ where: { acknowledged: false }, orderBy: { createdAt: 'desc' }, take: 30 }),
        prisma.schedule.findMany({ orderBy: { createdAt: 'asc' } }),
        prisma.template.findMany({ orderBy: [{ kind: 'asc' }, { name: 'asc' }] }),
      ])
      return { employees, objectives, tasks, events, projects, nodes, alerts, schedules, templates }
    })

    /* Nodes (infrastructure / scale-out) */
    secured.get('/api/nodes', async () =>
      prisma.node.findMany({ include: { _count: { select: { employees: true } } }, orderBy: { createdAt: 'asc' } }),
    )
    secured.post('/api/nodes', async (req, reply) => {
      const b = (req.body ?? {}) as any
      if (!b.name || !b.pveHost) return reply.code(400).send({ error: 'name and pveHost required' })
      const exists = await prisma.node.findUnique({ where: { name: b.name } })
      if (exists) return reply.code(409).send({ error: 'node name already exists' })
      const node = await prisma.node.create({
        data: {
          name: b.name,
          pveNode: b.pveNode ?? b.name,
          pveHost: b.pveHost,
          pveTokenId: b.pveTokenId ?? null,
          pveTokenSecret: b.pveTokenSecret ?? null,
          bridge: b.bridge ?? 'vmbr1',
          gateway: b.gateway ?? '10.10.0.1',
          ipPrefix: b.ipPrefix ?? '10.10.0',
          ipStart: Number(b.ipStart ?? 20),
          ipEnd: Number(b.ipEnd ?? 250),
          goldenCtid: Number(b.goldenCtid ?? 210),
          storage: b.storage ?? 'local-lvm',
          ctidBase: Number(b.ctidBase ?? 220),
          ctidMax: Number(b.ctidMax ?? 499),
          maxEmployees: Number(b.maxEmployees ?? 50),
          labels: (b.labels ?? []) as any,
          gpuDevices: (b.gpuDevices ?? []) as any,
        },
      })
      await logEvent('node.registered', `Node "${node.name}" registered (${node.pveHost})`, {})
      return reply.code(201).send(node)
    })
    secured.patch('/api/nodes/:id', async (req) => {
      const b = (req.body ?? {}) as any
      const data: any = {}
      for (const k of ['pveHost', 'pveTokenId', 'pveTokenSecret', 'bridge', 'gateway', 'ipPrefix', 'goldenCtid', 'storage', 'status', 'pveNode']) {
        if (k in b) data[k] = b[k]
      }
      for (const k of ['ipStart', 'ipEnd', 'ctidBase', 'ctidMax', 'maxEmployees']) if (k in b) data[k] = Number(b[k])
      if ('labels' in b) data.labels = b.labels
      if ('gpuDevices' in b) data.gpuDevices = b.gpuDevices
      return prisma.node.update({ where: { id: (req.params as any).id }, data })
    })
    secured.delete('/api/nodes/:id', async (req, reply) => {
      const id = (req.params as any).id
      const count = await prisma.employee.count({ where: { nodeId: id } })
      if (count > 0) return reply.code(409).send({ error: `node still hosts ${count} employees` })
      await prisma.node.delete({ where: { id } })
      return { ok: true }
    })
    secured.post('/api/nodes/:id/test', async (req, reply) => {
      const node = await prisma.node.findUnique({ where: { id: (req.params as any).id } })
      if (!node) return reply.code(404).send({ error: 'not found' })
      try {
        const s = await pveClientFor(node).nodeStatus()
        return { ok: true, node: node.name, pve: s }
      } catch (err) {
        return reply.code(502).send({ ok: false, error: String(err) })
      }
    })

    /* Employees */
    secured.get('/api/employees', async () => prisma.employee.findMany({ orderBy: { createdAt: 'asc' } }))

    secured.post('/api/employees', async (req, reply) => {
      const body = (req.body ?? {}) as any
      if (!body.name) return reply.code(400).send({ error: 'name required' })
      const exists = await prisma.employee.findUnique({ where: { name: body.name } })
      if (exists) return reply.code(409).send({ error: 'name already exists' })
      const emp = await createEmployee(body)
      return reply.code(201).send(emp)
    })

    secured.get('/api/employees/:id', async (req, reply) => {
      const { id } = req.params as { id: string }
      const emp = await prisma.employee.findUnique({ where: { id }, include: { tasks: { orderBy: { createdAt: 'desc' }, take: 20 } } })
      if (!emp) return reply.code(404).send({ error: 'not found' })
      return emp
    })

    secured.patch('/api/employees/:id', async (req) => {
      const { id } = req.params as { id: string }
      const body = (req.body ?? {}) as any
      const data: any = {}
      for (const k of ['role', 'title', 'model', 'status']) if (k in body) data[k] = body[k]
      if ('skills' in body) data.skills = body.skills
      if ('config' in body) data.config = body.config
      if ('monthlyBudgetUsd' in body) data.monthlyBudgetUsd = body.monthlyBudgetUsd == null ? null : Number(body.monthlyBudgetUsd)
      if ('gpu' in body) data.gpu = !!body.gpu
      if ('instructions' in body) data.instructions = body.instructions
      return prisma.employee.update({ where: { id }, data })
    })

    secured.delete('/api/employees/:id', async (req) => {
      const { id } = req.params as { id: string }
      await destroyEmployee(id, true)
      return { ok: true }
    })

    secured.post('/api/employees/:id/recycle', async (req) => {
      const { id } = req.params as { id: string }
      await recycleEmployee(id)
      return { ok: true }
    })

    secured.get('/api/employees/:id/events', async (req) => {
      const { id } = req.params as { id: string }
      return prisma.event.findMany({ where: { employeeId: id }, orderBy: { createdAt: 'desc' }, take: 200 })
    })

    /* Projects */
    secured.get('/api/projects', async () => prisma.project.findMany({ orderBy: { createdAt: 'asc' } }))
    secured.post('/api/projects', async (req, reply) => {
      const body = (req.body ?? {}) as any
      if (!body.name) return reply.code(400).send({ error: 'name required' })
      const project = await prisma.project.upsert({
        where: { name: body.name },
        update: { description: body.description, repoUrl: body.repoUrl, templateId: body.templateId ?? undefined },
        create: { name: body.name, description: body.description, repoUrl: body.repoUrl, templateId: body.templateId ?? null },
      })
      await ensureProject(project.name)
      if (body.templateId) {
        const tpl = await prisma.template.findUnique({ where: { id: body.templateId } })
        if (tpl?.kind === 'project') await seedFiles(project.name, (tpl.files as Record<string, string>) ?? {})
      }
      await logEvent('project.created', `Project "${project.name}" ready`, {})
      return project
    })

    async function projectById(id: string) {
      return prisma.project.findUnique({
        where: { id },
        include: { objectives: { orderBy: { createdAt: 'desc' }, include: { tasks: true } } },
      })
    }

    secured.get('/api/projects/:id', async (req, reply) => {
      const p = await projectById((req.params as any).id)
      if (!p) return reply.code(404).send({ error: 'not found' })
      return p
    })

    secured.get('/api/projects/:id/tree', async (req, reply) => {
      const p = await prisma.project.findUnique({ where: { id: (req.params as any).id } })
      if (!p) return reply.code(404).send({ error: 'not found' })
      await ensureProject(p.name)
      return { project: p.name, nodes: listTree(p.name, (req.query as any).path || '') }
    })

    secured.get('/api/projects/:id/file', async (req, reply) => {
      const p = await prisma.project.findUnique({ where: { id: (req.params as any).id } })
      if (!p) return reply.code(404).send({ error: 'not found' })
      const rel = (req.query as any).path
      if (!rel) return reply.code(400).send({ error: 'path required' })
      try {
        return readProjectFile(p.name, rel)
      } catch (err) {
        return reply.code(404).send({ error: String(err) })
      }
    })

    secured.get('/api/projects/:id/log', async (req, reply) => {
      const p = await prisma.project.findUnique({ where: { id: (req.params as any).id } })
      if (!p) return reply.code(404).send({ error: 'not found' })
      return gitLog(p.name, Number((req.query as any).limit ?? 50))
    })

    secured.get('/api/projects/:id/diff', async (req, reply) => {
      const p = await prisma.project.findUnique({ where: { id: (req.params as any).id } })
      if (!p) return reply.code(404).send({ error: 'not found' })
      const hash = (req.query as any).hash
      if (!hash) return reply.code(400).send({ error: 'hash required' })
      return { diff: await gitShow(p.name, hash) }
    })

    /* Project workspace: status, chat, files, terminal, preview */
    secured.get('/api/projects/:id/status', async (req, reply) => {
      const p = await prisma.project.findUnique({
        where: { id: (req.params as any).id },
        include: { objectives: { include: { tasks: true }, orderBy: { createdAt: 'desc' }, take: 10 } },
      })
      if (!p) return reply.code(404).send({ error: 'not found' })
      await ensureProject(p.name)
      const [commits, openTasks, doneTasks] = await Promise.all([
        gitLog(p.name, 8),
        prisma.task.count({ where: { projectId: p.id, state: { in: ['pending', 'assigned', 'running', 'blocked'] } } }),
        prisma.task.count({ where: { projectId: p.id, state: 'done' } }),
      ])
      return {
        project: { id: p.id, name: p.name, description: p.description, remoteUrl: p.remoteUrl, lastPushedAt: p.lastPushedAt, autoPush: p.autoPush },
        objectives: p.objectives,
        commits,
        fileCount: listTree(p.name).length,
        openTasks,
        doneTasks,
      }
    })

    // Suggest a dev-server command/port/mode for the project's stack.
    secured.get('/api/projects/:id/detect', async (req, reply) => {
      const p = await prisma.project.findUnique({ where: { id: (req.params as any).id } })
      if (!p) return reply.code(404).send({ error: 'not found' })
      const dir = projectDir(p.name)
      const publicBase = `/api/projects/${p.id}/app/`
      const has = (f: string) => fs.existsSync(path.join(dir, f))
      if (has('package.json')) {
        let pkg: any = {}
        try {
          pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'))
        } catch {
          /* ignore */
        }
        const deps = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) }
        if (deps.vite)
          return { framework: 'vite', port: 5173, mode: 'preserve', cmd: `npm install --no-audit --no-fund && npx vite --host 0.0.0.0 --port $PORT --base=${publicBase}` }
        if (deps.next) return { framework: 'next', port: 3000, mode: 'strip', cmd: `npm install --no-audit --no-fund && npx next dev -H 0.0.0.0 -p $PORT` }
        if (pkg.scripts?.dev)
          return { framework: 'node', port: 5173, mode: 'strip', cmd: `npm install --no-audit --no-fund && npm run dev -- --host 0.0.0.0 --port $PORT` }
      }
      if (has('manage.py')) return { framework: 'django', port: 8000, mode: 'strip', cmd: `pip install --break-system-packages -q -r requirements.txt 2>/dev/null; python3 manage.py runserver 0.0.0.0:$PORT` }
      return { framework: 'static', port: 8080, mode: 'strip', cmd: `python3 -m http.server $PORT` }
    })

    secured.get('/api/projects/:id/messages', async (req) =>
      prisma.projectMessage.findMany({ where: { projectId: (req.params as any).id }, orderBy: { createdAt: 'asc' }, take: 300 }),
    )

    secured.post('/api/projects/:id/chat', async (req, reply) => {
      const p = await prisma.project.findUnique({ where: { id: (req.params as any).id } })
      if (!p) return reply.code(404).send({ error: 'not found' })
      const text = String(((req.body ?? {}) as any).text ?? '').trim()
      if (!text) return reply.code(400).send({ error: 'text required' })
      await prisma.projectMessage.create({ data: { projectId: p.id, role: 'user', content: text } })
      await ensureProject(p.name)
      const [commits, objs, files] = await Promise.all([
        gitLog(p.name, 6),
        prisma.objective.findMany({ where: { projectId: p.id }, orderBy: { createdAt: 'desc' }, take: 5 }),
        Promise.resolve(listTree(p.name, '', 2).slice(0, 80)),
      ])
      const context = [
        `Project: ${p.name}`,
        p.description ? `Description: ${p.description}` : '',
        `Recent commits:\n${commits.map((c) => `- ${c.hash.slice(0, 7)} ${c.subject}`).join('\n') || '(none)'}`,
        `Files:\n${files.map((f) => `- ${f.path}`).join('\n') || '(empty)'}`,
        `Recent objectives:\n${objs.map((o) => `- [${o.status}] ${o.prompt}`).join('\n') || '(none)'}`,
      ]
        .filter(Boolean)
        .join('\n\n')
      const task = await prisma.task.create({
        data: {
          kind: 'chat',
          role: 'ceo',
          title: `Project chat: ${p.name}`,
          projectId: p.id,
          state: 'pending',
          description: `You are the CEO agent for the project "${p.name}". The user is talking to you in the project chat. Reply concisely and helpfully. If they ask for changes or a build, briefly say what you would do (they can then run it from the project or Command center). Never claim to have changed files unless you actually did.\n\n--- PROJECT CONTEXT ---\n${context}\n\n--- USER MESSAGE ---\n${text}`,
        },
      })
      await logEvent('project.chat', `New message in project "${p.name}"`, { data: { projectId: p.id, taskId: task.id } })
      void tick()
      return reply.code(201).send({ ok: true, taskId: task.id })
    })

    secured.put('/api/projects/:id/file', async (req, reply) => {
      const p = await prisma.project.findUnique({ where: { id: (req.params as any).id } })
      if (!p) return reply.code(404).send({ error: 'not found' })
      const { path: rel, content } = (req.body ?? {}) as { path?: string; content?: string }
      if (!rel) return reply.code(400).send({ error: 'path required' })
      try {
        const abs = safeJoin(p.name, rel)
        fs.mkdirSync(path.dirname(abs), { recursive: true })
        fs.writeFileSync(abs, content ?? '')
      } catch (err) {
        return reply.code(400).send({ error: String(err) })
      }
      const commit = await commitAll(p.name, `edit: ${rel}`)
      return { ok: true, commit }
    })

    secured.delete('/api/projects/:id/file', async (req, reply) => {
      const p = await prisma.project.findUnique({ where: { id: (req.params as any).id } })
      if (!p) return reply.code(404).send({ error: 'not found' })
      const rel = (req.query as any).path as string
      if (!rel) return reply.code(400).send({ error: 'path required' })
      try {
        const abs = safeJoin(p.name, rel)
        fs.rmSync(abs, { recursive: true, force: true })
      } catch (err) {
        return reply.code(400).send({ error: String(err) })
      }
      const commit = await commitAll(p.name, `delete: ${rel}`)
      return { ok: true, commit }
    })

    secured.post('/api/projects/:id/commit', async (req, reply) => {
      const p = await prisma.project.findUnique({ where: { id: (req.params as any).id } })
      if (!p) return reply.code(404).send({ error: 'not found' })
      const message = String(((req.body ?? {}) as any).message ?? 'update from dashboard')
      const commit = await commitAll(p.name, message)
      return { ok: true, commit }
    })

    secured.post('/api/projects/:id/exec', async (req, reply) => {
      const p = await prisma.project.findUnique({ where: { id: (req.params as any).id } })
      if (!p) return reply.code(404).send({ error: 'not found' })
      const cmd = String(((req.body ?? {}) as any).cmd ?? '').trim()
      if (!cmd) return reply.code(400).send({ error: 'cmd required' })
      // Prefer the isolated sandbox container when configured.
      if (config.sandbox.url) {
        const r = await fetch(`${config.sandbox.url}/exec`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ project: p.name, cmd }),
        })
        return reply.code(r.status).send(await r.json())
      }
      const dir = projectDir(p.name)
      fs.mkdirSync(dir, { recursive: true })
      const started = Date.now()
      try {
        const { stdout, stderr } = await execShell(cmd, { cwd: dir, timeout: 60_000, maxBuffer: 4 * 1024 * 1024, shell: '/bin/bash' })
        return { ok: true, code: 0, stdout, stderr, ms: Date.now() - started }
      } catch (err: any) {
        return {
          ok: false,
          code: err?.code ?? 1,
          stdout: err?.stdout ?? '',
          stderr: err?.stderr ?? String(err?.message ?? err),
          ms: Date.now() - started,
        }
      }
    })

    /* Dev servers (run in the sandbox, proxied here with HMR/WebSocket support) */
    const sandboxFetch = async (pathname: string, init?: RequestInit) => {
      if (!config.sandbox.url) throw new Error('sandbox not configured (set SANDBOX_URL)')
      const r = await fetch(`${config.sandbox.url}${pathname}`, init)
      return { status: r.status, body: await r.json().catch(() => ({})) }
    }

    secured.post('/api/projects/:id/run', async (req, reply) => {
      const p = await prisma.project.findUnique({ where: { id: (req.params as any).id } })
      if (!p) return reply.code(404).send({ error: 'not found' })
      const b = (req.body ?? {}) as any
      try {
        const r = await sandboxFetch('/run', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ project: p.name, cmd: b.cmd, port: b.port ? Number(b.port) : undefined, mode: b.mode }),
        })
        await logEvent('project.app.start', `Dev server started for "${p.name}"`, { data: { projectId: p.id, ...(r.body as Record<string, unknown>) } })
        return reply.code(r.status).send(r.body)
      } catch (err) {
        return reply.code(503).send({ error: String(err) })
      }
    })

    secured.post('/api/projects/:id/stop', async (req, reply) => {
      const p = await prisma.project.findUnique({ where: { id: (req.params as any).id } })
      if (!p) return reply.code(404).send({ error: 'not found' })
      try {
        const r = await sandboxFetch('/stop', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ project: p.name }),
        })
        await logEvent('project.app.stop', `Dev server stopped for "${p.name}"`, { data: { projectId: p.id } })
        return reply.code(r.status).send(r.body)
      } catch (err) {
        return reply.code(503).send({ error: String(err) })
      }
    })

    secured.get('/api/projects/:id/apps', async (req, reply) => {
      const p = await prisma.project.findUnique({ where: { id: (req.params as any).id } })
      if (!p) return reply.code(404).send({ error: 'not found' })
      try {
        const r = await sandboxFetch('/apps')
        const appsList = (Array.isArray(r.body) ? r.body : []).filter((a: any) => a.project === projectSlug(p.name))
        const logs = await sandboxFetch(`/logs?project=${encodeURIComponent(projectSlug(p.name))}`)
        return { apps: appsList, logs: (logs.body as any)?.logs ?? [] }
      } catch (err) {
        return { apps: [], logs: [], error: String(err) }
      }
    })

    // Reverse-proxy to the project's dev server (HTTP). WebSocket HMR is handled in index.ts.
    const appProxy = async (req: FastifyRequest, reply: FastifyReply) => {
      const p = await prisma.project.findUnique({ where: { id: (req.params as any).id } })
      if (!p) return reply.code(404).send({ error: 'not found' })
      if (!config.sandbox.url) return reply.code(503).send({ error: 'sandbox not configured' })
      const rest = ((req.params as any)['*'] as string) || ''
      const qs = req.url.includes('?') ? req.url.slice(req.url.indexOf('?')) : ''
      const method = req.method
      try {
        const r = await fetch(`${config.sandbox.url}/proxy/${projectSlug(p.name)}/${rest}${qs}`, {
          method,
          headers: {
            'content-type': (req.headers['content-type'] as string) || 'application/json',
            'x-aie-public-path': req.url.split('?')[0],
          },
          body: method === 'GET' || method === 'HEAD' ? undefined : JSON.stringify(req.body ?? {}),
        })
        reply.code(r.status)
        reply.header('content-type', r.headers.get('content-type') || 'application/octet-stream')
        return reply.send(Buffer.from(await r.arrayBuffer()))
      } catch (err) {
        return reply.code(502).send({ error: `dev server unreachable: ${String(err)}` })
      }
    }
    secured.get('/api/projects/:id/app', appProxy)
    secured.get('/api/projects/:id/app/*', appProxy)
    secured.post('/api/projects/:id/app', appProxy)
    secured.post('/api/projects/:id/app/*', appProxy)

    // Serve project files as a live preview (relative asset paths work).
    secured.get('/api/projects/:id/preview/*', async (req, reply) => {
      const p = await prisma.project.findUnique({ where: { id: (req.params as any).id } })
      if (!p) return reply.code(404).send('not found')
      let rel = ((req.params as any)['*'] as string) || ''
      if (!rel || rel.endsWith('/')) rel += 'index.html'
      if (config.sandbox.url) {
        try {
          const r = await fetch(`${config.sandbox.url}/static/${projectSlug(p.name)}/${rel}`)
          reply.code(r.status).header('content-type', r.headers.get('content-type') || 'application/octet-stream')
          return reply.send(Buffer.from(await r.arrayBuffer()))
        } catch (err) {
          return reply.code(502).send(`sandbox unreachable: ${String(err)}`)
        }
      }
      try {
        const abs = safeJoin(p.name, rel)
        if (!fs.existsSync(abs) || fs.statSync(abs).isDirectory()) return reply.code(404).send('not found')
        reply.header('content-type', MIME[path.extname(abs).toLowerCase()] ?? 'application/octet-stream')
        return reply.send(fs.createReadStream(abs))
      } catch {
        return reply.code(404).send('not found')
      }
    })

    secured.post('/api/projects/:id/push', async (req, reply) => {
      const p = await prisma.project.findUnique({ where: { id: (req.params as any).id } })
      if (!p) return reply.code(404).send({ error: 'not found' })
      const r = await pushProjectById(p.id)
      if (!r) return reply.code(400).send({ error: 'push failed or no Git remote configured' })
      return r
    })

    secured.patch('/api/projects/:id', async (req) => {
      const b = (req.body ?? {}) as any
      const data: any = {}
      if ('description' in b) data.description = b.description
      if ('autoPush' in b) data.autoPush = !!b.autoPush
      if ('remoteUrl' in b) data.remoteUrl = b.remoteUrl
      return prisma.project.update({ where: { id: (req.params as any).id }, data })
    })

    /* Objectives */
    secured.get('/api/objectives', async () =>
      prisma.objective.findMany({ orderBy: { createdAt: 'desc' }, include: { tasks: true } }),
    )
    secured.post('/api/objectives', async (req, reply) => {
      const body = (req.body ?? {}) as any
      if (!body.prompt) return reply.code(400).send({ error: 'prompt required' })
      const obj = await createObjective(body.prompt, body.projectId)
      return reply.code(201).send(obj)
    })
    secured.get('/api/objectives/:id', async (req, reply) => {
      const { id } = req.params as { id: string }
      const obj = await prisma.objective.findUnique({ where: { id }, include: { tasks: { orderBy: { createdAt: 'asc' } } } })
      if (!obj) return reply.code(404).send({ error: 'not found' })
      return obj
    })

    /* Tasks */
    secured.get('/api/tasks', async () => prisma.task.findMany({ orderBy: { createdAt: 'desc' }, take: 300 }))
    secured.post('/api/tasks', async (req, reply) => {
      const body = (req.body ?? {}) as any
      if (!body.title || !body.description) return reply.code(400).send({ error: 'title and description required' })
      const task = await prisma.task.create({
        data: {
          title: body.title,
          description: body.description,
          role: body.role ?? 'generalist',
          projectId: body.projectId ?? null,
          maxRetries: body.maxRetries ?? 2,
          state: 'pending',
        },
      })
      await logEvent('task.created', `Task "${task.title}" queued`, { taskId: task.id })
      void tick()
      return reply.code(201).send(task)
    })

    /* Events */
    secured.get('/api/events', async (req) => {
      const q = req.query as { limit?: string; taskId?: string }
      return prisma.event.findMany({
        where: q.taskId ? { taskId: q.taskId } : {},
        orderBy: { createdAt: 'desc' },
        take: Math.min(Number(q.limit ?? 100), 500),
      })
    })

    /* Usage & cost metering */
    secured.get('/api/usage', async () => usageSummary())

    /* Alerts */
    secured.get('/api/alerts', async (req) => {
      const q = req.query as { acknowledged?: string; limit?: string }
      return prisma.alert.findMany({
        where: q.acknowledged === 'false' ? { acknowledged: false } : q.acknowledged === 'true' ? { acknowledged: true } : {},
        orderBy: { createdAt: 'desc' },
        take: Math.min(Number(q.limit ?? 100), 300),
      })
    })
    secured.post('/api/alerts/:id/ack', async (req) =>
      prisma.alert.update({ where: { id: (req.params as any).id }, data: { acknowledged: true } }),
    )
    secured.post('/api/alerts/ack-all', async () => {
      const r = await prisma.alert.updateMany({ where: { acknowledged: false }, data: { acknowledged: true } })
      return { ok: true, count: r.count }
    })
    secured.delete('/api/alerts/:id', async (req) => {
      await prisma.alert.delete({ where: { id: (req.params as any).id } })
      return { ok: true }
    })

    /* Settings (budgets, alert webhook) */
    secured.get('/api/settings', async () => getSettings())
    secured.put('/api/settings', async (req) => setSettings((req.body ?? {}) as any))

    /* Direct chat with an employee */
    secured.get('/api/employees/:id/messages', async (req) =>
      prisma.message.findMany({ where: { employeeId: (req.params as any).id }, orderBy: { createdAt: 'asc' }, take: 200 }),
    )
    secured.post('/api/employees/:id/chat', async (req, reply) => {
      const body = (req.body ?? {}) as { text?: string }
      if (!body.text) return reply.code(400).send({ error: 'text required' })
      const task = await createChat((req.params as any).id, body.text)
      return reply.code(201).send(task)
    })

    /* Task detail with its event log */
    secured.get('/api/tasks/:id', async (req, reply) => {
      const t = await prisma.task.findUnique({
        where: { id: (req.params as any).id },
        include: { events: { orderBy: { createdAt: 'asc' }, take: 500 }, assignee: true },
      })
      if (!t) return reply.code(404).send({ error: 'not found' })
      return t
    })

    /* Per-employee performance stats */
    secured.get('/api/stats', async () => {
      const [employees, tasks, usage] = await Promise.all([
        prisma.employee.findMany({ orderBy: { createdAt: 'asc' } }),
        prisma.task.findMany({ where: { assigneeId: { not: null } } }),
        prisma.usage.groupBy({
          by: ['employeeId'],
          _sum: { cost: true, inputTokens: true, outputTokens: true, reasoningTokens: true },
        }),
      ])
      const umap = new Map(usage.map((u) => [u.employeeId, u._sum]))
      return employees.map((e) => {
        const et = tasks.filter((t) => t.assigneeId === e.id)
        const done = et.filter((t) => t.state === 'done')
        const failed = et.filter((t) => t.state === 'failed')
        const durations = done
          .filter((t) => t.startedAt && t.finishedAt)
          .map((t) => (new Date(t.finishedAt!).getTime() - new Date(t.startedAt!).getTime()) / 1000)
        const avg = durations.length ? durations.reduce((a, b) => a + b, 0) / durations.length : 0
        const u = umap.get(e.id)
        return {
          employeeId: e.id,
          name: e.name,
          role: e.role,
          model: e.model,
          done: done.length,
          failed: failed.length,
          successRate: et.length ? done.length / et.length : 0,
          avgSeconds: Math.round(avg),
          cost: u?.cost ?? 0,
          tokens: (u?.inputTokens ?? 0) + (u?.outputTokens ?? 0) + (u?.reasoningTokens ?? 0),
        }
      })
    })

    /* Schedules (recurring objectives) */
    secured.get('/api/schedules', async () =>
      (await prisma.schedule.findMany({ orderBy: { createdAt: 'asc' } })).map((s) => ({ ...s, description: describeCron(s.cron) })),
    )
    secured.post('/api/schedules', async (req, reply) => {
      const b = (req.body ?? {}) as any
      if (!b.name || !b.prompt || !b.cron) return reply.code(400).send({ error: 'name, prompt and cron are required' })
      if (!isValidCron(b.cron)) return reply.code(400).send({ error: 'invalid cron expression' })
      const s = await prisma.schedule.create({
        data: {
          name: b.name,
          prompt: b.prompt,
          cron: b.cron,
          projectId: b.projectId ?? null,
          enabled: b.enabled ?? true,
          nextRunAt: nextRun(b.cron, new Date()),
        },
      })
      await logEvent('schedule.created', `Schedule "${s.name}" created (${s.cron})`, {})
      return reply.code(201).send(s)
    })
    secured.patch('/api/schedules/:id', async (req, reply) => {
      const id = (req.params as any).id
      const b = (req.body ?? {}) as any
      const cur = await prisma.schedule.findUnique({ where: { id } })
      if (!cur) return reply.code(404).send({ error: 'not found' })
      const data: any = {}
      for (const k of ['name', 'prompt']) if (k in b) data[k] = b[k]
      if ('projectId' in b) data.projectId = b.projectId ?? null
      if ('enabled' in b) data.enabled = !!b.enabled
      if ('cron' in b) {
        if (!isValidCron(b.cron)) return reply.code(400).send({ error: 'invalid cron expression' })
        data.cron = b.cron
      }
      const cron = data.cron ?? cur.cron
      data.nextRunAt = nextRun(cron, new Date())
      return prisma.schedule.update({ where: { id }, data })
    })
    secured.delete('/api/schedules/:id', async (req) => {
      await prisma.schedule.delete({ where: { id: (req.params as any).id } })
      return { ok: true }
    })
    secured.post('/api/schedules/:id/run', async (req, reply) => {
      const obj = await runSchedule((req.params as any).id)
      if (!obj) return reply.code(404).send({ error: 'not found' })
      return { ok: true, objectiveId: obj.id }
    })

    /* Templates (role & project) */
    secured.get('/api/templates', async (req) => {
      const kind = (req.query as any).kind
      return prisma.template.findMany({ where: kind ? { kind } : {}, orderBy: [{ kind: 'asc' }, { name: 'asc' }] })
    })
    secured.post('/api/templates', async (req, reply) => {
      const b = (req.body ?? {}) as any
      if (!b.name) return reply.code(400).send({ error: 'name required' })
      const data = {
        name: b.name,
        kind: b.kind ?? 'role',
        role: b.role ?? null,
        description: b.description ?? null,
        model: b.model ?? null,
        instructions: b.instructions ?? null,
        skills: (b.skills ?? []) as any,
        files: (b.files ?? {}) as any,
      }
      return prisma.template.upsert({ where: { name: b.name }, update: data, create: data })
    })
    secured.delete('/api/templates/:id', async (req) => {
      await prisma.template.delete({ where: { id: (req.params as any).id } })
      return { ok: true }
    })

    /* Backups */
    secured.get('/api/backups', async () => prisma.backup.findMany({ orderBy: { createdAt: 'desc' }, take: 100 }))
    secured.post('/api/backup/run', async (req) => {
      const target = ((req.body ?? {}) as any).target ?? 'all'
      void runBackup(target)
      return { ok: true, message: `backup started (${target})` }
    })
    secured.post('/api/backup/prune', async () => pruneBackups())

    /* Manual scheduler nudge */
    secured.post('/api/tick', async () => {
      void tick()
      return { ok: true }
    })
  })
}
