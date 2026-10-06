import Fastify from 'fastify'
import cors from '@fastify/cors'
import websocket from '@fastify/websocket'
import net from 'node:net'
import { config } from './config.js'
import { bus } from './bus.js'
import { prisma } from './db.js'
import { projectSlug } from './git.js'
import { adminRoutes } from './routes.admin.js'
import { workerRoutes } from './routes.worker.js'
import { ensureNode } from './provisioner.js'
import { tick } from './orchestrator.js'
import { evaluateAlerts } from './alerts.js'
import { runDueSchedules } from './schedules.js'
import { ensureBootstrapUser } from './auth.js'
import { seedTemplates } from './templates.js'
import { runScheduledBackup } from './backup.js'

const app = Fastify({ logger: { level: process.env.LOG_LEVEL ?? 'info' }, trustProxy: true })

await app.register(cors, { origin: true })
await app.register(websocket)

// WebSocket passthrough to project dev servers (HMR), without breaking /ws.
// We wrap the upgrade listener that @fastify/websocket installed: requests under
// /api/projects/:id/app are tunneled to the sandbox; everything else is dispatched
// to the original handler.
if (config.sandbox.url) {
  const sb = new URL(config.sandbox.url)
  const original = app.server.listeners('upgrade')
  app.server.removeAllListeners('upgrade')
  app.server.on('upgrade', (req: any, socket: any, head: any) => {
    const m = (req.url || '').match(/^\/api\/projects\/([^/?]+)\/app(?:\/([^?]*))?(\?.*)?$/)
    if (!m) {
      for (const l of original) (l as any).call(app.server, req, socket, head)
      return
    }
    ;(async () => {
      try {
        const project = await prisma.project.findUnique({ where: { id: m[1] } })
        if (!project) return socket.destroy()
        const rest = '/' + (m[2] || '') + (m[3] || '')
        const target = net.connect(Number(sb.port || 7000), sb.hostname, () => {
          const publicPath = (req.url || '').split('?')[0]
          let raw = `${req.method} /proxy/${projectSlug(project.name)}${rest} HTTP/1.1\r\n`
          raw += `x-aie-public-path: ${publicPath}\r\n`
          for (const [k, v] of Object.entries(req.headers)) raw += `${k}: ${v}\r\n`
          raw += '\r\n'
          target.write(raw)
          if (head && head.length) target.write(head)
          socket.pipe(target)
          target.pipe(socket)
        })
        target.on('error', () => socket.destroy())
        socket.on('error', () => target.destroy())
      } catch {
        socket.destroy()
      }
    })()
  })
}

app.get('/health', async () => ({ ok: true }))
app.get('/api/info', async () => ({ name: 'AI Employee Control Plane', version: '0.1.0' }))

await app.register(adminRoutes)
await app.register(workerRoutes)

app.get('/ws', { websocket: true }, (socket) => {
  const handler = (ev: unknown) => {
    try {
      socket.send(JSON.stringify(ev))
    } catch {
      /* socket closing */
    }
  }
  bus.on('event', handler)
  socket.on('close', () => bus.off('event', handler))
})

await ensureNode()
await ensureBootstrapUser()
await seedTemplates()
setInterval(() => void tick(), config.scheduler.intervalMs)
setInterval(() => void evaluateAlerts(), config.alerts.intervalMs)
setInterval(() => void runDueSchedules(), 30_000)
setInterval(() => void runScheduledBackup(), 60_000)

await app.listen({ host: '0.0.0.0', port: config.port })
app.log.info(`AI Employee Control Plane API listening on :${config.port}`)
