import { prisma } from './db.js'
import { config } from './config.js'
import { publishEvent } from './bus.js'
import { employeeMonthSpend, orgDaySpend, orgMonthSpend } from './metering.js'
import { getSettings } from './settings.js'

export interface AlertInput {
  severity?: 'info' | 'warning' | 'critical'
  type: string
  title: string
  message: string
  dedupeKey?: string
  dedupeWindowMs?: number
  data?: unknown
  employeeId?: string
  projectId?: string
}

const SEV_ICON: Record<string, string> = { info: 'ℹ', warning: '⚠', critical: '⛔' }

/** Create an alert, suppressing duplicates within the dedupe window, and fan out. */
export async function raiseAlert(a: AlertInput) {
  const severity = a.severity ?? 'warning'
  if (a.dedupeKey) {
    const window = a.dedupeWindowMs ?? 60 * 60 * 1000
    const recent = await prisma.alert.findFirst({
      where: { dedupeKey: a.dedupeKey, acknowledged: false, createdAt: { gte: new Date(Date.now() - window) } },
    })
    if (recent) return null
  }
  const alert = await prisma.alert.create({
    data: {
      severity,
      type: a.type,
      title: a.title,
      message: a.message,
      dedupeKey: a.dedupeKey ?? null,
      data: (a.data ?? undefined) as any,
      employeeId: a.employeeId ?? null,
      projectId: a.projectId ?? null,
    },
  })
  publishEvent({
    type: 'alert',
    message: `${SEV_ICON[severity] ?? ''} [${severity}] ${a.title}: ${a.message}`,
    employeeId: a.employeeId ?? null,
    data: { alertId: alert.id, severity, alertType: a.type },
    at: alert.createdAt.toISOString(),
  })
  const s = await getSettings()
  if (s.webhookUrl) {
    postWebhook(s.webhookUrl, alert).catch(() => {})
  }
  return alert
}

async function postWebhook(url: string, alert: { severity: string; title: string; message: string; type: string }) {
  const text = `${SEV_ICON[alert.severity] ?? ''} [${alert.severity.toUpperCase()}] ${alert.title}\n${alert.message}`
  await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ content: text, text, username: 'AI Employee Control Plane' }),
  })
}

/* ------------------------------ rule engine ------------------------------- */

let evaluating = false

export async function evaluateAlerts(): Promise<void> {
  if (evaluating) return
  evaluating = true
  try {
    await checkOffline()
    await checkNodeCapacity()
    await checkBudgets()
  } catch (err) {
    console.error('alert evaluation error', err)
  } finally {
    evaluating = false
  }
}

async function checkOffline() {
  const cutoff = new Date(Date.now() - config.alerts.offlineAfterMs)
  const stale = await prisma.employee.findMany({
    where: {
      status: { in: ['online', 'busy'] },
      OR: [{ lastHeartbeat: { lt: cutoff } }, { lastHeartbeat: null }],
      createdAt: { lt: cutoff },
    },
  })
  for (const e of stale) {
    await prisma.employee.update({ where: { id: e.id }, data: { status: 'offline' } }).catch(() => {})
    await raiseAlert({
      severity: 'warning',
      type: 'employee_offline',
      title: `${e.name} is offline`,
      message: `No heartbeat since ${e.lastHeartbeat ? e.lastHeartbeat.toISOString() : 'provisioning'}`,
      employeeId: e.id,
      dedupeKey: `offline:${e.id}`,
      dedupeWindowMs: 15 * 60 * 1000,
    })
  }
}

async function checkNodeCapacity() {
  const nodes = await prisma.node.findMany({ include: { _count: { select: { employees: true } } } })
  for (const n of nodes) {
    const used = n._count.employees
    if (n.maxEmployees > 0 && used >= n.maxEmployees * 0.9) {
      await raiseAlert({
        severity: 'info',
        type: 'node',
        title: `Node ${n.name} near capacity`,
        message: `${used}/${n.maxEmployees} employees provisioned`,
        data: { nodeId: n.id },
        dedupeKey: `capacity:${n.id}`,
        dedupeWindowMs: 6 * 60 * 60 * 1000,
      })
    }
  }
}

async function checkBudgets() {
  const s = await getSettings()
  const month = new Date().toISOString().slice(0, 7)
  if (s.monthlyBudgetUsd != null) {
    const spend = await orgMonthSpend()
    if (spend >= s.monthlyBudgetUsd) {
      await raiseAlert({
        severity: 'critical',
        type: 'budget',
        title: 'Monthly budget exceeded',
        message: `$${spend.toFixed(2)} spent of $${s.monthlyBudgetUsd.toFixed(2)} this month${s.enforce ? ' — dispatch paused' : ''}`,
        dedupeKey: `budget:month:${month}`,
        dedupeWindowMs: 31 * 24 * 60 * 60 * 1000,
      })
    }
  }
  if (s.dailyBudgetUsd != null) {
    const spend = await orgDaySpend()
    if (spend >= s.dailyBudgetUsd) {
      await raiseAlert({
        severity: 'critical',
        type: 'budget',
        title: 'Daily budget exceeded',
        message: `$${spend.toFixed(2)} spent of $${s.dailyBudgetUsd.toFixed(2)} today`,
        dedupeKey: `budget:day:${new Date().toISOString().slice(0, 10)}`,
        dedupeWindowMs: 24 * 60 * 60 * 1000,
      })
    }
  }
  const employees = await prisma.employee.findMany({ where: { monthlyBudgetUsd: { not: null } } })
  if (employees.length) {
    const spendByEmp = await employeeMonthSpend()
    for (const e of employees) {
      const spend = spendByEmp.get(e.id) ?? 0
      if (e.monthlyBudgetUsd != null && spend >= e.monthlyBudgetUsd) {
        await raiseAlert({
          severity: 'warning',
          type: 'budget',
          title: `${e.name} over budget`,
          message: `$${spend.toFixed(2)} of $${e.monthlyBudgetUsd.toFixed(2)} this month`,
          employeeId: e.id,
          dedupeKey: `budget:emp:${e.id}:${month}`,
          dedupeWindowMs: 31 * 24 * 60 * 60 * 1000,
        })
      }
    }
  }
}
