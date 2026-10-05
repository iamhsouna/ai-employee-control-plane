import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { prisma } from './db.js'
import { bearer, signAdmin, verifyAdmin } from './auth.js'
import { config } from './config.js'
import { createEmployee, destroyEmployee, recycleEmployee } from './provisioner.js'
import { createObjective, logEvent, tick } from './orchestrator.js'

async function authAdmin(req: FastifyRequest, reply: FastifyReply) {
  if (!verifyAdmin(bearer(req.headers.authorization))) {
    reply.code(401).send({ error: 'unauthorized' })
  }
}

export async function adminRoutes(app: FastifyInstance) {
  app.post('/api/login', async (req, reply) => {
    const body = (req.body ?? {}) as { password?: string }
    if (body.password !== config.adminPassword) {
      return reply.code(401).send({ error: 'invalid password' })
    }
    return { token: signAdmin() }
  })

  app.register(async (secured) => {
    secured.addHook('preHandler', authAdmin)

    secured.get('/api/overview', async () => {
      const [employees, objectives, tasks, events] = await Promise.all([
        prisma.employee.findMany({ orderBy: { createdAt: 'asc' } }),
        prisma.objective.findMany({ orderBy: { createdAt: 'desc' }, take: 20 }),
        prisma.task.findMany({ orderBy: { createdAt: 'desc' }, take: 200 }),
        prisma.event.findMany({ orderBy: { createdAt: 'desc' }, take: 50 }),
      ])
      return { employees, objectives, tasks, events }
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
      return prisma.project.upsert({
        where: { name: body.name },
        update: { description: body.description, repoUrl: body.repoUrl },
        create: { name: body.name, description: body.description, repoUrl: body.repoUrl },
      })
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

    /* Manual scheduler nudge */
    secured.post('/api/tick', async () => {
      void tick()
      return { ok: true }
    })
  })
}
