import { randomBytes } from 'node:crypto'
import { prisma } from './db.js'
import { pve } from './pve.js'
import { config } from './config.js'
import { publishEvent } from './bus.js'

function sanitizeHostname(name: string): string {
  return (
    name
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40) || 'employee'
  )
}

export async function ensureNode() {
  return prisma.node.upsert({
    where: { name: config.pve.node },
    update: {},
    create: { name: config.pve.node, pveHost: config.pve.url },
  })
}

async function allocateCtid(): Promise<number> {
  const rows = await prisma.employee.findMany({ select: { ctid: true } })
  const used = new Set<number>([config.pve.goldenCtid])
  for (const r of rows) if (r.ctid) used.add(r.ctid)
  let id = config.pve.ctidBase
  while (used.has(id)) id++
  if (id > config.pve.ctidMax) throw new Error('no free container ids')
  return id
}

async function allocateIp(): Promise<string> {
  const rows = await prisma.employee.findMany({ select: { ip: true } })
  const used = new Set<string>()
  for (const r of rows) if (r.ip) used.add(r.ip)
  for (let host = 20; host <= 250; host++) {
    const ip = `${config.pve.ipPrefix}.${host}`
    if (!used.has(ip)) return ip
  }
  throw new Error('no free worker IPs')
}

export interface CreateEmployeeInput {
  name: string
  role?: string
  title?: string
  model?: string
  skills?: unknown[]
  config?: Record<string, unknown>
}

export async function createEmployee(input: CreateEmployeeInput) {
  const node = await ensureNode()
  const ctid = await allocateCtid()
  const ip = await allocateIp()
  const emp = await prisma.employee.create({
    data: {
      name: input.name,
      role: input.role ?? 'generalist',
      title: input.title ?? null,
      model: input.model ?? 'opencode/big-pickle',
      skills: (input.skills ?? []) as any,
      config: (input.config ?? {}) as any,
      status: 'provisioning',
      ctid,
      ip,
      nodeId: node.id,
    },
  })
  publishEvent({
    type: 'employee.provisioning',
    message: `Provisioning ${emp.name} (CT ${ctid}, ${ip})`,
    employeeId: emp.id,
    at: new Date().toISOString(),
  })
  void provision(emp.id).catch((err) => failProvision(emp.id, err))
  return emp
}

async function failProvision(employeeId: string, err: unknown) {
  const employee = await prisma.employee.findUnique({ where: { id: employeeId } })
  await prisma.employee.update({
    where: { id: employeeId },
    data: { status: 'error', config: { ...((employee?.config as any) ?? {}), error: String(err) } },
  })
  publishEvent({
    type: 'employee.error',
    message: `${employee?.name ?? employeeId}: ${String(err)}`,
    employeeId,
    at: new Date().toISOString(),
  })
}

/** Serialize provisioning: Proxmox locks the source template during a clone. */
let provisionChain: Promise<void> = Promise.resolve()
export function provision(employeeId: string): Promise<void> {
  const run = provisionChain.then(() => doProvision(employeeId))
  provisionChain = run.catch(() => {})
  return run
}

async function cloneWithRetry(ctid: number, hostname: string): Promise<void> {
  for (let i = 0; i < 30; i++) {
    try {
      const upid = await pve.clone(config.pve.goldenCtid, ctid, hostname)
      await pve.waitTask(upid)
      return
    } catch (err) {
      if (String(err).includes('locked')) {
        await new Promise((r) => setTimeout(r, 2000))
        continue
      }
      throw err
    }
  }
  throw new Error('clone timed out waiting for the golden template lock')
}

async function doProvision(employeeId: string): Promise<void> {
  const emp = await prisma.employee.findUniqueOrThrow({ where: { id: employeeId } })
  if (!emp.ctid || !emp.ip) throw new Error('employee missing ctid/ip')
  const ctid = emp.ctid
  const ip = emp.ip
  const hostname = sanitizeHostname(emp.name)

  publishEvent({
    type: 'employee.provisioning',
    message: `Cloning golden template into CT ${ctid}…`,
    employeeId,
    at: new Date().toISOString(),
  })

  await cloneWithRetry(ctid, hostname)
  await pve.setConfig(ctid, {
    hostname,
    onboot: '1',
    nameserver: config.worker.nameserver,
    net0: `name=eth0,bridge=${config.pve.bridge},ip=${ip}/24,gw=${config.pve.gw}`,
    // Shared project workspace bind-mounted from the PVE host so every
    // employee works on the same files.
    mp0: `${config.pve.sharedWorkspaceHost},mp=${config.pve.sharedWorkspaceGuest}`,
  })
  await pve.start(ctid)

  await prisma.employee.update({ where: { id: employeeId }, data: { status: 'provisioning' } })
  publishEvent({
    type: 'employee.booted',
    message: `CT ${ctid} started, waiting for worker to enroll`,
    employeeId,
    at: new Date().toISOString(),
  })
}

export async function destroyEmployee(employeeId: string, hardDelete = true): Promise<void> {
  const emp = await prisma.employee.findUnique({ where: { id: employeeId } })
  if (!emp) return
  publishEvent({
    type: 'employee.destroying',
    message: `Destroying ${emp.name} (CT ${emp.ctid})`,
    employeeId,
    at: new Date().toISOString(),
  })
  if (emp.ctid) {
    try {
      await pve.destroy(emp.ctid)
    } catch (err) {
      publishEvent({
        type: 'employee.error',
        message: `${emp.name}: destroy failed: ${String(err)}`,
        employeeId,
        at: new Date().toISOString(),
      })
    }
  }
  if (hardDelete) {
    await prisma.employee.delete({ where: { id: employeeId } })
  } else {
    await prisma.employee.update({ where: { id: employeeId }, data: { status: 'offline', ctid: null, ip: null, token: null } })
  }
}

/** Fresh identity: destroy the container and provision a brand new one for the same role. */
export async function recycleEmployee(employeeId: string): Promise<void> {
  const emp = await prisma.employee.findUniqueOrThrow({ where: { id: employeeId } })
  await prisma.employee.update({ where: { id: employeeId }, data: { status: 'recycling', token: null } })
  publishEvent({
    type: 'employee.recycling',
    message: `Recycling ${emp.name}: fresh container, fresh quota identity`,
    employeeId,
    at: new Date().toISOString(),
  })
  if (emp.ctid) {
    try {
      await pve.destroy(emp.ctid)
    } catch {
      /* ignore */
    }
  }
  const ctid = await allocateCtid()
  const ip = await allocateIp()
  await prisma.employee.update({
    where: { id: employeeId },
    data: { ctid, ip, status: 'provisioning', currentTaskId: null },
  })
  await provision(employeeId)
}

/** Generate and persist a fresh worker token. */
export async function issueToken(employeeId: string): Promise<string> {
  const token = randomBytes(24).toString('hex')
  await prisma.employee.update({ where: { id: employeeId }, data: { token } })
  return token
}
