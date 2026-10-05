import Fastify from 'fastify'
import cors from '@fastify/cors'
import websocket from '@fastify/websocket'
import { config } from './config.js'
import { bus } from './bus.js'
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
