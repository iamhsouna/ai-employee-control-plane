import { prisma } from './db.js'
import { config } from './config.js'
import { getSettings } from './settings.js'

export function startOfMonth(d = new Date()): Date {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1))
}
export function startOfDay(d = new Date()): Date {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()))
}

export interface UsageInput {
  employeeId?: string | null
  taskId?: string | null
  projectId?: string | null
  model: string
  inputTokens?: number
  outputTokens?: number
  reasoningTokens?: number
  cacheReadTokens?: number
  cacheWriteTokens?: number
  cost?: number
}

/** Persist a usage record and update the task's cost/token counters. */
export async function recordUsage(u: UsageInput): Promise<void> {
  const total = (u.inputTokens ?? 0) + (u.outputTokens ?? 0) + (u.reasoningTokens ?? 0)
  await prisma.usage.create({
    data: {
      employeeId: u.employeeId ?? null,
      taskId: u.taskId ?? null,
      projectId: u.projectId ?? null,
      model: u.model,
      inputTokens: u.inputTokens ?? 0,
      outputTokens: u.outputTokens ?? 0,
      reasoningTokens: u.reasoningTokens ?? 0,
      cacheReadTokens: u.cacheReadTokens ?? 0,
      cacheWriteTokens: u.cacheWriteTokens ?? 0,
      cost: u.cost ?? 0,
    },
  })
  if (u.taskId) {
    await prisma.task
      .update({ where: { id: u.taskId }, data: { cost: { increment: u.cost ?? 0 }, tokens: { increment: total } } })
      .catch(() => {})
  }
}

interface Bucket {
  key: string
  cost: number
  tokens: number
  requests: number
}

function bump(map: Map<string, Bucket>, key: string, cost: number, tokens: number) {
  const b = map.get(key) ?? { key, cost: 0, tokens: 0, requests: 0 }
  b.cost += cost
  b.tokens += tokens
  b.requests += 1
  map.set(key, b)
}

export interface UsageSummary {
  monthCost: number
  dayCost: number
  monthTokens: number
  dayTokens: number
  requests: number
  byModel: Bucket[]
  byEmployee: Bucket[]
  byProject: Bucket[]
  byDay: Bucket[]
  budgets: { monthlyUsd: number | null; dailyUsd: number | null; enforce: boolean }
  topSpenders: { employeeId: string; name: string; cost: number; tokens: number }[]
}

export async function usageSummary(): Promise<UsageSummary> {
  const monthStart = startOfMonth()
  const dayStart = startOfDay()
  const [rows, employees] = await Promise.all([
    prisma.usage.findMany({ where: { createdAt: { gte: monthStart } }, orderBy: { createdAt: 'asc' } }),
    prisma.employee.findMany({ select: { id: true, name: true } }),
  ])
  const empName = new Map(employees.map((e) => [e.id, e.name]))

  const byModel = new Map<string, Bucket>()
  const byEmployee = new Map<string, Bucket>()
  const byProject = new Map<string, Bucket>()
  const byDay = new Map<string, Bucket>()
  let monthCost = 0
  let monthTokens = 0
  let dayCost = 0
  let dayTokens = 0

  for (const r of rows) {
    const tokens = r.inputTokens + r.outputTokens + r.reasoningTokens
    monthCost += r.cost
    monthTokens += tokens
    if (r.createdAt >= dayStart) {
      dayCost += r.cost
      dayTokens += tokens
    }
    bump(byModel, r.model, r.cost, tokens)
    if (r.employeeId) bump(byEmployee, empName.get(r.employeeId) ?? r.employeeId, r.cost, tokens)
    if (r.projectId) bump(byProject, r.projectId, r.cost, tokens)
    bump(byDay, r.createdAt.toISOString().slice(0, 10), r.cost, tokens)
  }

  const topSpenders = [...byEmployee.values()]
    .map((b) => ({ employeeId: b.key, name: b.key, cost: b.cost, tokens: b.tokens }))
    .sort((a, b) => b.cost - a.cost || b.tokens - a.tokens)
    .slice(0, 10)

  const sortNum = (m: Map<string, Bucket>) => [...m.values()].sort((a, b) => b.tokens - a.tokens)
  return {
    monthCost,
    dayCost,
    monthTokens,
    dayTokens,
    requests: rows.length,
    byModel: sortNum(byModel),
    byEmployee: [...byEmployee.values()].sort((a, b) => b.tokens - a.tokens),
    byProject: [...byProject.values()].sort((a, b) => b.tokens - a.tokens),
    byDay: [...byDay.values()].sort((a, b) => a.key.localeCompare(b.key)).slice(-30),
    budgets: await getSettings().then((s) => ({
      monthlyUsd: s.monthlyBudgetUsd,
      dailyUsd: s.dailyBudgetUsd,
      enforce: s.enforce,
    })),
    topSpenders,
  }
}

/** Current-month spend for each employee (for budget enforcement). */
export async function employeeMonthSpend(): Promise<Map<string, number>> {
  const rows = await prisma.usage.groupBy({
    by: ['employeeId'],
    where: { createdAt: { gte: startOfMonth() }, employeeId: { not: null } },
    _sum: { cost: true },
  })
  const map = new Map<string, number>()
  for (const r of rows) if (r.employeeId) map.set(r.employeeId, r._sum.cost ?? 0)
  return map
}

export async function orgMonthSpend(): Promise<number> {
  const r = await prisma.usage.aggregate({ where: { createdAt: { gte: startOfMonth() } }, _sum: { cost: true } })
  return r._sum.cost ?? 0
}

export async function orgDaySpend(): Promise<number> {
  const r = await prisma.usage.aggregate({ where: { createdAt: { gte: startOfDay() } }, _sum: { cost: true } })
  return r._sum.cost ?? 0
}
