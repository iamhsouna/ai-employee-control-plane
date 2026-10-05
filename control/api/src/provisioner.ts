import { randomBytes } from 'node:crypto'
import { prisma } from './db.js'
import { createPve, type PveClient } from './pve.js'
import { nodeExec } from './nodeSsh.js'
import { config } from './config.js'
import { publishEvent } from './bus.js'
import type { Node } from '@prisma/client'

function sanitizeHostname(name: string): string {
  return (
    name
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40) || 'employee'
  )
}

export function nodePveConfig(node: Node) {
  return {
    host: node.pveHost,
    tokenId: node.pveTokenId || config.pve.tokenId,
    tokenSecret: node.pveTokenSecret || config.pve.tokenSecret,
    pveNode: node.pveNode || node.name,
    storage: node.storage,
  }
}

export function pveClientFor(node: Node): PveClient {
  return createPve(nodePveConfig(node))
}

/** Seed the default node from environment config; fill in any missing fields. */
export async function ensureNode(): Promise<Node> {
  const existing = await prisma.node.findUnique({ where: { name: config.pve.node } })
  if (existing) {
    if (!existing.pveNode) {
      return prisma.node.update({ where: { id: existing.id }, data: { pveNode: config.pve.node } })
    }
    return existing
  }
  return prisma.node.create({
    data: {
      name: config.pve.node,
      pveNode: config.pve.node,
      pveHost: config.pve.url,
      pveTokenId: config.pve.tokenId,
      pveTokenSecret: config.pve.tokenSecret,
      bridge: config.pve.bridge,
      gateway: config.pve.gw,
      ipPrefix: config.pve.ipPrefix,
      ipStart: 20,
      ipEnd: 250,
      goldenCtid: config.pve.goldenCtid,
      storage: config.pve.storage,
      ctidBase: config.pve.ctidBase,
      ctidMax: config.pve.ctidMax,
    },
  })
}

/** Choose a node for a new employee: most free capacity among online eligible nodes. */
export async function pickNode(nodeId?: string, requireGpu = false): Promise<Node> {
  if (nodeId) {
    const n = await prisma.node.findUnique({ where: { id: nodeId } })
    if (!n) throw new Error('node not found')
    if (n.status !== 'online') throw new Error(`node ${n.name} is ${n.status}`)
    return n
  }
  const nodes = await prisma.node.findMany({
    where: { status: 'online' },
    include: { _count: { select: { employees: true } } },
  })
  let eligible = nodes.filter((n) => n._count.employees < n.maxEmployees)
  if (requireGpu) {
    const withGpu = eligible.filter((n) => Array.isArray(n.gpuDevices) && (n.gpuDevices as unknown[]).length > 0)
    if (withGpu.length) eligible = withGpu
  }
  if (!eligible.length) throw new Error('no node has free capacity')
  eligible.sort((a, b) => a._count.employees - b._count.employees)
  return eligible[0]
}

async function allocateCtid(node: Node): Promise<number> {
  const rows = await prisma.employee.findMany({ where: { nodeId: node.id }, select: { ctid: true } })
  const used = new Set<number>([node.goldenCtid])
  for (const r of rows) if (r.ctid) used.add(r.ctid)
  let id = node.ctidBase
  while (used.has(id)) id++
  if (id > node.ctidMax) throw new Error(`node ${node.name}: no free container ids`)
  return id
}

async function allocateIp(node: Node): Promise<string> {
  const rows = await prisma.employee.findMany({ select: { ip: true } })
  const used = new Set<string>()
  for (const r of rows) if (r.ip) used.add(r.ip)
  for (let host = node.ipStart; host <= node.ipEnd; host++) {
    const ip = `${node.ipPrefix}.${host}`
    if (!used.has(ip)) return ip
  }
  throw new Error(`node ${node.name}: no free worker IPs`)
}

export interface CreateEmployeeInput {
  name: string
  role?: string
  title?: string
  model?: string
  skills?: unknown[]
  config?: Record<string, unknown>
  nodeId?: string
  monthlyBudgetUsd?: number
  gpu?: boolean
  instructions?: string
}

export async function createEmployee(input: CreateEmployeeInput) {
  await ensureNode()
  const node = await pickNode(input.nodeId, input.gpu ?? false)
  const ctid = await allocateCtid(node)
  const ip = await allocateIp(node)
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
      monthlyBudgetUsd: input.monthlyBudgetUsd ?? null,
      gpu: input.gpu ?? false,
      instructions: input.instructions ?? null,
    },
  })
  publishEvent({
    type: 'employee.provisioning',
    message: `Provisioning ${emp.name} on ${node.name} (CT ${ctid}, ${ip})`,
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

/** Serialize provisioning: Proxmox locks the golden template during a clone. */
let provisionChain: Promise<void> = Promise.resolve()
export function provision(employeeId: string): Promise<void> {
  const run = provisionChain.then(() => doProvision(employeeId))
  provisionChain = run.catch(() => {})
  return run
}

async function cloneWithRetry(client: PveClient, goldenCtid: number, ctid: number, hostname: string): Promise<void> {
  for (let i = 0; i < 30; i++) {
    try {
      const upid = await client.clone(goldenCtid, ctid, hostname)
      await client.waitTask(upid)
      return
    } catch (err) {
      const msg = String(err)
      if (msg.includes('already exists')) {
        // Orphaned container from an earlier failed attempt — remove and retry.
        await client.destroy(ctid).catch(() => {})
        continue
      }
      if (msg.includes('locked')) {
        await new Promise((r) => setTimeout(r, 2000))
        continue
      }
      throw err
    }
  }
  throw new Error('clone timed out waiting for the golden template lock')
}

async function doProvision(employeeId: string): Promise<void> {
  const emp = await prisma.employee.findUniqueOrThrow({ where: { id: employeeId }, include: { node: true } })
  if (!emp.ctid || !emp.ip) throw new Error('employee missing ctid/ip')
  const node = emp.node ?? (await ensureNode())
  const client = pveClientFor(node)
  const ctid = emp.ctid
  const ip = emp.ip
  const hostname = sanitizeHostname(emp.name)

  publishEvent({
    type: 'employee.provisioning',
    message: `Cloning golden template into CT ${ctid} on ${node.name}…`,
    employeeId,
    at: new Date().toISOString(),
  })

  await cloneWithRetry(client, node.goldenCtid, ctid, hostname)
  // GPU passthrough (device passthrough is also root@pam-only, so use SSH).
  if (emp.gpu) {
    const devices = (node.gpuDevices as string[]) || []
    if (devices.length) {
      try {
        await nodeExec(node.pveHost, `pct set ${ctid} -dev0 ${devices[0]}`)
      } catch (err) {
        publishEvent({
          type: 'employee.warn',
          message: `CT ${ctid}: GPU attach failed: ${String(err).slice(0, 140)}`,
          employeeId,
          at: new Date().toISOString(),
        })
      }
    }
  }
  // Apply the shared /workspace bind mount as root@pam over SSH (the API token
  // is not permitted to set bind mount points), then configure networking.
  try {
    await nodeExec(node.pveHost, `pct set ${ctid} -mp0 ${config.pve.sharedWorkspaceHost},mp=${config.pve.sharedWorkspaceGuest}`)
  } catch (err) {
    publishEvent({
      type: 'employee.warn',
      message: `CT ${ctid}: could not apply shared workspace mount: ${String(err).slice(0, 160)}`,
      employeeId,
      at: new Date().toISOString(),
    })
  }
  await client.setConfig(ctid, {
    hostname,
    onboot: '1',
    nameserver: config.worker.nameserver,
    net0: `name=eth0,bridge=${node.bridge},ip=${ip}/24,gw=${node.gateway}`,
  })
  await client.start(ctid)

  await prisma.employee.update({ where: { id: employeeId }, data: { status: 'provisioning' } })
  publishEvent({
    type: 'employee.booted',
    message: `CT ${ctid} started on ${node.name}, waiting for worker to enroll`,
    employeeId,
    at: new Date().toISOString(),
  })
}

export async function destroyEmployee(employeeId: string, hardDelete = true): Promise<void> {
  const emp = await prisma.employee.findUnique({ where: { id: employeeId }, include: { node: true } })
  if (!emp) return
  publishEvent({
    type: 'employee.destroying',
    message: `Destroying ${emp.name} (CT ${emp.ctid})`,
    employeeId,
    at: new Date().toISOString(),
  })
  if (emp.ctid && emp.node) {
    try {
      await pveClientFor(emp.node).destroy(emp.ctid)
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
  const emp = await prisma.employee.findUniqueOrThrow({ where: { id: employeeId }, include: { node: true } })
  await prisma.employee.update({ where: { id: employeeId }, data: { status: 'recycling', token: null } })
  publishEvent({
    type: 'employee.recycling',
    message: `Recycling ${emp.name}: fresh container, fresh quota identity`,
    employeeId,
    at: new Date().toISOString(),
  })
  if (emp.ctid && emp.node) {
    try {
      await pveClientFor(emp.node).destroy(emp.ctid)
    } catch {
      /* ignore */
    }
  }
  const node = emp.node ?? (await pickNode())
  const ctid = await allocateCtid(node)
  const ip = await allocateIp(node)
  await prisma.employee.update({
    where: { id: employeeId },
    data: { ctid, ip, status: 'provisioning', currentTaskId: null, nodeId: node.id },
  })
  void provision(employeeId).catch((err) => failProvision(employeeId, err))
}

/** Generate and persist a fresh worker token. */
export async function issueToken(employeeId: string): Promise<string> {
  const token = randomBytes(24).toString('hex')
  await prisma.employee.update({ where: { id: employeeId }, data: { token } })
  return token
}
