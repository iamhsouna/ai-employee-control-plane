import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { prisma } from './db.js'
import { issueToken } from './provisioner.js'
import { completeTask, logEvent, markRunning } from './orchestrator.js'
import { recordUsage } from './metering.js'
import { raiseAlert } from './alerts.js'
import { roleInstructions } from './templates.js'

function normalizeIp(ip?: string): string | undefined {
  return ip?.replace(/^::ffff:/, '')
}

async function authWorker(req: FastifyRequest, reply: FastifyReply) {
  const token = req.headers['x-worker-token']
  if (!token || typeof token !== 'string') {
    reply.code(401).send({ error: 'missing worker token' })
    return null
  }
  const emp = await prisma.employee.findUnique({ where: { token } })
  if (!emp) {
    reply.code(401).send({ error: 'invalid worker token' })
    return null
  }
  return emp
}

export async function workerRoutes(app: FastifyInstance) {
  // Enroll: the worker identifies itself (by advertised or source IP), receives its identity + token.
  app.post('/api/worker/enroll', async (req, reply) => {
    const body = (req.body ?? {}) as { ip?: string; hostname?: string }
    const candidates = [normalizeIp(body.ip), normalizeIp(req.ip)].filter(Boolean) as string[]
    const emp = await prisma.employee.findFirst({ where: { ip: { in: candidates } } })
    if (!emp) return reply.code(404).send({ error: 'unknown worker', seenIp: candidates })
    const token = await issueToken(emp.id)
    await prisma.employee.update({
      where: { id: emp.id },
      data: { status: 'online', lastHeartbeat: new Date() },
    })
    await logEvent('employee.enrolled', `${emp.name} enrolled from ${candidates[0]}`, { employeeId: emp.id })
    return {
      employeeId: emp.id,
      name: emp.name,
      role: emp.role,
      model: emp.model,
      skills: emp.skills,
      config: emp.config,
      token,
    }
  })

  // Heartbeat
  app.post('/api/worker/heartbeat', async (req, reply) => {
    const emp = await authWorker(req, reply)
    if (!emp) return
    const body = (req.body ?? {}) as { status?: string; metrics?: unknown }
    const status = emp.currentTaskId ? 'busy' : body.status && emp.status !== 'busy' ? body.status : emp.status
    await prisma.employee.update({
      where: { id: emp.id },
      data: { lastHeartbeat: new Date(), metrics: (body.metrics ?? emp.metrics) as any, status },
    })
    return { ok: true }
  })

  // Pull the next assigned task (long-poll friendly)
  app.get('/api/worker/pull', async (req, reply) => {
    const emp = await authWorker(req, reply)
    if (!emp) return
    const task = await prisma.task.findFirst({
      where: { assigneeId: emp.id, state: 'assigned' },
      orderBy: { updatedAt: 'asc' },
    })
    if (!task) return reply.code(204).send()
    await markRunning(task.id, emp.id)
    const project = task.projectId ? await prisma.project.findUnique({ where: { id: task.projectId } }) : null
    const instructions = emp.instructions || (await roleInstructions(emp.role))
    return {
      task: {
        id: task.id,
        title: task.title,
        description: task.description,
        kind: task.kind,
        role: task.role,
        instructions,
        project: project ? { id: project.id, name: project.name, repoUrl: project.repoUrl } : null,
      },
    }
  })

  // Stream a log line / event for a running task
  app.post('/api/worker/events', async (req, reply) => {
    const emp = await authWorker(req, reply)
    if (!emp) return
    const body = (req.body ?? {}) as { taskId?: string; type?: string; message?: string; data?: any }
    if (!body.message) return reply.code(400).send({ error: 'message required' })
    await logEvent(body.type ?? 'worker.log', body.message, {
      taskId: body.taskId ?? null,
      employeeId: emp.id,
      data: body.data,
    })
    // Surface model/quota failures as alerts (deduped per model).
    if (body.type === 'worker.warn' && /failed/i.test(body.message)) {
      const model = body.data?.model ?? 'unknown'
      await raiseAlert({
        severity: 'warning',
        type: 'quota',
        title: `Model unavailable: ${model}`,
        message: `${emp.name}: ${body.message.slice(0, 200)}`,
        employeeId: emp.id,
        dedupeKey: `quota:${model}`,
        dedupeWindowMs: 30 * 60 * 1000,
      })
    }
    return { ok: true }
  })

  // Complete a task
  app.post('/api/worker/complete', async (req, reply) => {
    const emp = await authWorker(req, reply)
    if (!emp) return
    const body = (req.body ?? {}) as {
      taskId?: string
      output?: string
      error?: string
      model?: string
      usage?: Record<string, number>
    }
    if (!body.taskId) return reply.code(400).send({ error: 'taskId required' })
    const task = await prisma.task.findUnique({ where: { id: body.taskId } })
    if (!task || task.assigneeId !== emp.id) return reply.code(403).send({ error: 'not your task' })
    if (body.usage) {
      await recordUsage({
        employeeId: emp.id,
        taskId: task.id,
        projectId: task.projectId,
        model: body.model || emp.model,
        inputTokens: body.usage.inputTokens,
        outputTokens: body.usage.outputTokens,
        reasoningTokens: body.usage.reasoningTokens,
        cacheReadTokens: body.usage.cacheReadTokens,
        cacheWriteTokens: body.usage.cacheWriteTokens,
        cost: body.usage.cost,
      })
    }
    await completeTask(body.taskId, { output: body.output, error: body.error })
    return { ok: true }
  })
}
