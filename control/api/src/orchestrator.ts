import { prisma } from './db.js'
import { publishEvent } from './bus.js'
import { config } from './config.js'
import { pushProject } from './git.js'
import { employeeMonthSpend, orgMonthSpend } from './metering.js'
import { raiseAlert } from './alerts.js'
import { getSettings } from './settings.js'

/* ------------------------------------------------------------------ */
/* Event log                                                           */
/* ------------------------------------------------------------------ */

export async function logEvent(
  type: string,
  message: string,
  opts: { employeeId?: string | null; taskId?: string | null; data?: unknown } = {},
) {
  const ev = await prisma.event.create({
    data: {
      type,
      message,
      employeeId: opts.employeeId ?? null,
      taskId: opts.taskId ?? null,
      data: (opts.data ?? undefined) as any,
    },
  })
  publishEvent({
    type,
    message,
    employeeId: opts.employeeId ?? null,
    taskId: opts.taskId ?? null,
    data: opts.data,
    at: ev.createdAt.toISOString(),
  })
  return ev
}

/* ------------------------------------------------------------------ */
/* Planning (the "CEO")                                                */
/* ------------------------------------------------------------------ */

export async function buildPlanPrompt(objective: string, roles: string[]): Promise<string> {
  const roleList = roles.length ? roles.join(', ') : 'generalist'
  return `You are the CEO agent of an AI software company. Decompose the following objective into a small, concrete task graph for your AI employees.

OBJECTIVE:
${objective}

Available employee roles: ${roleList}
Rules:
- Produce 2-6 tasks. Each task must be independently executable by a coding agent in a workspace.
- Use "dependsOn" with the local task ids to express ordering. Aim for some parallelism.
- Assign each task a "role" from the available roles (or "generalist").
- Keep each task description specific and self-contained.

Respond with ONLY a JSON object, no prose, in exactly this shape:
{
  "summary": "one line describing the plan",
  "tasks": [
    { "id": "t1", "title": "short title", "description": "what to do", "role": "developer", "dependsOn": [] },
    { "id": "t2", "title": "...", "description": "...", "role": "reviewer", "dependsOn": ["t1"] }
  ]
}`
}

export function buildReportPrompt(objective: string, results: { title: string; output: string | null }[]): string {
  const body = results.map((r, i) => `## Task ${i + 1}: ${r.title}\n${(r.output ?? '').slice(0, 4000)}`).join('\n\n')
  return `You are the CEO agent. Write a concise final report for the objective below based on your team's task results. Include what was done, any blockers, and recommended next steps.

OBJECTIVE:
${objective}

TASK RESULTS:
${body}

Respond in markdown.`
}

interface PlannedTask {
  id: string
  title: string
  description: string
  role?: string
  dependsOn?: string[]
}

export function parsePlan(raw: string): { summary?: string; tasks: PlannedTask[] } {
  const candidates: string[] = []
  const fenced = [...raw.matchAll(/```(?:json)?\s*([\s\S]*?)```/gi)].map((m) => m[1])
  candidates.push(...fenced)
  const first = raw.indexOf('{')
  const last = raw.lastIndexOf('}')
  if (first >= 0 && last > first) candidates.push(raw.slice(first, last + 1))
  for (const c of candidates) {
    try {
      const obj = JSON.parse(c.trim())
      if (obj && Array.isArray(obj.tasks)) return { summary: obj.summary, tasks: obj.tasks as PlannedTask[] }
    } catch {
      /* try next */
    }
  }
  return { tasks: [] }
}

/* ------------------------------------------------------------------ */
/* Objective lifecycle                                                 */
/* ------------------------------------------------------------------ */

export async function createObjective(prompt: string, projectId?: string) {
  const project = projectId ? await prisma.project.findUnique({ where: { id: projectId } }) : null
  const roles = [...new Set((await prisma.employee.findMany({ select: { role: true } })).map((e) => e.role))]
  const planPrompt = await buildPlanPrompt(prompt, roles)
  const objective = await prisma.objective.create({
    data: { prompt, projectId: project?.id ?? null, status: 'planning' },
  })
  await prisma.task.create({
    data: {
      objectiveId: objective.id,
      projectId: project?.id ?? null,
      kind: 'plan',
      role: 'ceo',
      title: 'Plan objective',
      description: planPrompt,
      state: 'pending',
    },
  })
  await logEvent('objective.created', `New objective: ${prompt.slice(0, 120)}`, { data: { objectiveId: objective.id } })
  void tick()
  return objective
}

/** Send a direct message to an employee; runs as a chat task and replies into the thread. */
export async function createChat(employeeId: string, text: string) {
  const emp = await prisma.employee.findUniqueOrThrow({ where: { id: employeeId } })
  await prisma.message.create({ data: { employeeId, role: 'user', content: text } })
  const task = await prisma.task.create({
    data: {
      kind: 'chat',
      role: emp.role,
      title: `Chat with ${emp.name}`,
      description: text,
      state: 'assigned',
      assigneeId: emp.id,
    },
  })
  await logEvent('chat.message', `${emp.name} received a message`, { employeeId, taskId: task.id })
  void tick()
  return task
}

async function materializePlan(
  planTask: { id: string; objectiveId: string | null; projectId: string | null },
  output: string,
) {
  if (!planTask.objectiveId) return
  const { summary, tasks } = parsePlan(output)
  if (!tasks.length) {
    await prisma.objective.update({
      where: { id: planTask.objectiveId },
      data: { status: 'failed', error: 'Planner produced no parseable task graph' },
    })
    await logEvent('objective.failed', 'Planner output could not be parsed', { taskId: planTask.id })
    return
  }

  const idMap = new Map<string, string>()
  const created: string[] = []
  for (const t of tasks) {
    const row = await prisma.task.create({
      data: {
        objectiveId: planTask.objectiveId,
        projectId: planTask.projectId,
        kind: 'work',
        title: t.title || 'Untitled task',
        description: t.description || t.title || '',
        role: t.role || 'generalist',
        state: 'pending',
        dependsOn: [],
      },
    })
    idMap.set(t.id, row.id)
    created.push(row.id)
    // stash local dependsOn in input, resolved in a second pass
    await prisma.task.update({ where: { id: row.id }, data: { input: { localDeps: t.dependsOn ?? [] } } })
  }
  // resolve dependencies
  for (const t of tasks) {
    const rowId = idMap.get(t.id)
    if (!rowId) continue
    const deps = (t.dependsOn ?? []).map((d) => idMap.get(d)).filter(Boolean) as string[]
    if (deps.length) await prisma.task.update({ where: { id: rowId }, data: { dependsOn: deps } })
  }

  // report task
  const results = await prisma.task.findMany({ where: { objectiveId: planTask.objectiveId } })
  const objective = await prisma.objective.findUniqueOrThrow({ where: { id: planTask.objectiveId } })
  await prisma.task.create({
    data: {
      objectiveId: planTask.objectiveId,
      projectId: planTask.projectId,
      kind: 'report',
      role: 'ceo',
      title: 'Synthesize final report',
      description: buildReportPrompt(objective.prompt, []),
      state: 'pending',
      dependsOn: created,
    },
  })

  await prisma.objective.update({ where: { id: planTask.objectiveId }, data: { status: 'running' } })
  await logEvent('objective.planned', `${tasks.length} tasks planned${summary ? `: ${summary}` : ''}`, {
    taskId: planTask.id,
    data: { taskIds: created },
  })
  void results
}

async function finishObjective(reportTask: { id: string; objectiveId: string | null }, output: string) {
  if (!reportTask.objectiveId) return
  const obj = await prisma.objective.update({
    where: { id: reportTask.objectiveId },
    data: { status: 'done', report: output },
    include: { project: true },
  })
  await logEvent('objective.done', 'Objective completed', { taskId: reportTask.id })
  if (obj.projectId && obj.project?.autoPush && config.github.autoPush) {
    void pushProjectById(obj.projectId)
  }
}

/** Push a project's history to its remote (GitHub). Safe to call repeatedly. */
export async function pushProjectById(projectId: string): Promise<{ url: string; commit: string } | null> {
  const project = await prisma.project.findUnique({ where: { id: projectId } })
  if (!project) return null
  if (!config.github.token || !config.github.owner) {
    await logEvent('project.push.skipped', `Push skipped for "${project.name}": no Git remote configured`, { data: { projectId } })
    return null
  }
  try {
    const r = await pushProject(project.name, config.github.token, config.github.owner)
    await prisma.project.update({ where: { id: project.id }, data: { remoteUrl: r.url, lastPushedAt: new Date() } })
    await logEvent('project.pushed', `Pushed "${project.name}" → ${r.url} (${r.commit})`, { data: { projectId } })
    return r
  } catch (err) {
    await logEvent('project.push.failed', `Push failed for "${project.name}": ${String(err)}`, { data: { projectId } })
    return null
  }
}

/* ------------------------------------------------------------------ */
/* Task completion / failure                                           */
/* ------------------------------------------------------------------ */

async function releaseEmployee(task: { assigneeId: string | null; id: string }) {
  if (!task.assigneeId) return
  const emp = await prisma.employee.findUnique({ where: { id: task.assigneeId } })
  if (emp && emp.currentTaskId === task.id) {
    await prisma.employee.update({ where: { id: task.assigneeId }, data: { status: 'online', currentTaskId: null } })
  }
}

export async function completeTask(taskId: string, result: { output?: string; error?: string }) {
  const task = await prisma.task.findUniqueOrThrow({ where: { id: taskId } })
  if (task.state === 'done' || task.state === 'failed') return

  if (result.error) {
    await handleFailure(task, result.error)
    return
  }

  await prisma.task.update({
    where: { id: task.id },
    data: { state: 'done', output: result.output ?? '', error: null, finishedAt: new Date() },
  })
  await logEvent('task.done', `Task "${task.title}" completed`, { taskId: task.id, employeeId: task.assigneeId })

  if (task.kind === 'chat' && task.assigneeId) {
    const emp = await prisma.employee.findUnique({ where: { id: task.assigneeId } })
    if (task.projectId) {
      await prisma.projectMessage.create({
        data: { projectId: task.projectId, employeeId: task.assigneeId, role: 'assistant', content: result.output ?? '' },
      })
      await logEvent('project.chat.reply', `${emp?.name ?? 'employee'} replied in the project`, {
        employeeId: task.assigneeId,
        taskId: task.id,
      })
    } else {
      await prisma.message.create({ data: { employeeId: task.assigneeId, role: 'assistant', content: result.output ?? '' } })
      await logEvent('chat.reply', `${emp?.name ?? 'employee'} replied`, { employeeId: task.assigneeId, taskId: task.id })
    }
  }

  await releaseEmployee(task)

  if (task.kind === 'plan') await materializePlan(task, result.output ?? '')
  else if (task.kind === 'report') await finishObjective(task, result.output ?? '')

  void tick()
}

async function handleFailure(task: { id: string; title: string; assigneeId: string | null; objectiveId: string | null; attempts: number; maxRetries: number }, error: string) {
  await releaseEmployee(task)
  if (task.attempts <= task.maxRetries) {
    await prisma.task.update({
      where: { id: task.id },
      data: { state: 'pending', assigneeId: null, error, updatedAt: new Date() },
    })
    await logEvent('task.retry', `Task "${task.title}" failed (attempt ${task.attempts}/${task.maxRetries + 1}); retrying`, {
      taskId: task.id,
      data: { error },
    })
  } else {
    await prisma.task.update({
      where: { id: task.id },
      data: { state: 'failed', error, finishedAt: new Date() },
    })
    await logEvent('task.failed', `Task "${task.title}" failed permanently: ${error}`, { taskId: task.id, data: { error } })
    await raiseAlert({
      severity: 'warning',
      type: 'task_failed',
      title: `Task failed: ${task.title}`,
      message: error.slice(0, 200),
      data: { taskId: task.id },
      dedupeKey: `task_failed:${task.id}`,
    })
    if (task.objectiveId) {
      await prisma.objective.update({
        where: { id: task.objectiveId },
        data: { status: 'failed', error: `Task "${task.title}" failed: ${error}` },
      })
    }
  }
}

/** Called when a worker reports a task it is executing. */
export async function markRunning(taskId: string, employeeId: string) {
  await prisma.task.update({
    where: { id: taskId },
    data: { state: 'running', startedAt: new Date(), attempts: { increment: 1 } },
  })
  await prisma.employee.update({ where: { id: employeeId }, data: { status: 'busy', currentTaskId: taskId } })
  const t = await prisma.task.findUnique({ where: { id: taskId } })
  await logEvent('task.running', `Task "${t?.title}" started`, { taskId, employeeId })
}

/* ------------------------------------------------------------------ */
/* Scheduler                                                           */
/* ------------------------------------------------------------------ */

let ticking = false

export async function tick(): Promise<void> {
  if (ticking) return
  ticking = true
  try {
    await recoverStale()
    await assignReady()
    await finalizeObjectives()
  } catch (err) {
    console.error('scheduler tick error', err)
  } finally {
    ticking = false
  }
}

async function recoverStale() {
  const cutoff = new Date(Date.now() - config.scheduler.taskTimeoutMs)
  const stale = await prisma.task.findMany({
    where: { state: 'running', startedAt: { lt: cutoff } },
  })
  for (const t of stale) {
    await logEvent('task.timeout', `Task "${t.title}" timed out`, { taskId: t.id })
    await handleFailure(t, 'timeout')
  }
}

async function assignReady() {
  const pending = await prisma.task.findMany({
    where: { state: 'pending' },
    orderBy: [{ priority: 'desc' }, { createdAt: 'asc' }],
  })
  if (!pending.length) return

  const all = await prisma.task.findMany({ select: { id: true, state: true } })
  const states = new Map(all.map((t) => [t.id, t.state]))

  const heartbeatCutoff = new Date(Date.now() - 60_000)

  // Budget enforcement: pause the whole queue if the org is over its monthly
  // budget, and never assign to an employee over its own budget.
  let empSpend = new Map<string, number>()
  const settings = await getSettings()
  if (settings.monthlyBudgetUsd != null) {
    const spend = await orgMonthSpend()
    if (settings.enforce && spend >= settings.monthlyBudgetUsd) return
  }
  empSpend = await employeeMonthSpend()

  const employees = (
    await prisma.employee.findMany({
      where: { status: 'online', currentTaskId: null, lastHeartbeat: { gt: heartbeatCutoff } },
    })
  ).filter((e) => !(e.monthlyBudgetUsd != null && (empSpend.get(e.id) ?? 0) >= e.monthlyBudgetUsd))
  if (!employees.length) return

  const available = [...employees]

  for (const task of pending) {
    const deps = task.dependsOn ?? []
    let blocked = false
    let ready = true
    for (const dep of deps) {
      const st = states.get(dep)
      if (st === 'failed' || st === 'cancelled' || st === 'blocked') blocked = true
      if (st !== 'done') ready = false
    }
    if (blocked) {
      await prisma.task.update({ where: { id: task.id }, data: { state: 'blocked' } })
      await logEvent('task.blocked', `Task "${task.title}" blocked by a failed dependency`, { taskId: task.id })
      continue
    }
    if (!ready) continue

    let idx = -1
    if (task.role) idx = available.findIndex((e) => e.role === task.role)
    if (idx === -1) idx = available.findIndex((e) => e.role === 'generalist')
    if (idx === -1) idx = 0
    const emp = available[idx]
    if (!emp) continue
    available.splice(idx, 1)

    // The report task needs the actual work results, which only exist now.
    if (task.kind === 'report' && task.objectiveId) {
      const obj = await prisma.objective.findUnique({ where: { id: task.objectiveId } })
      const workTasks = await prisma.task.findMany({
        where: { objectiveId: task.objectiveId, kind: 'work' },
        orderBy: { createdAt: 'asc' },
      })
      const desc = buildReportPrompt(
        obj?.prompt ?? '',
        workTasks.map((t) => ({ title: t.title, output: t.output })),
      )
      await prisma.task.update({ where: { id: task.id }, data: { description: desc } })
    }

    await prisma.task.update({
      where: { id: task.id },
      data: { state: 'assigned', assigneeId: emp.id, updatedAt: new Date() },
    })
    await prisma.employee.update({ where: { id: emp.id }, data: { status: 'busy', currentTaskId: task.id } })
    await logEvent('task.assigned', `Task "${task.title}" assigned to ${emp.name}`, { taskId: task.id, employeeId: emp.id })
  }
}

async function finalizeObjectives() {
  const running = await prisma.objective.findMany({ where: { status: 'running' }, include: { tasks: true } })
  for (const obj of running) {
    const tasks = obj.tasks.filter((t) => t.kind === 'work')
    if (!tasks.length) continue
    const anyFailed = tasks.some((t) => t.state === 'failed')
    const allDone = tasks.every((t) => t.state === 'done')
    if (anyFailed) {
      await prisma.objective.update({ where: { id: obj.id }, data: { status: 'failed', error: 'one or more tasks failed' } })
    } else if (allDone) {
      // report task will finish it; if no report task exists, finish now
      const hasReport = obj.tasks.some((t) => t.kind === 'report')
      if (!hasReport) {
        await prisma.objective.update({ where: { id: obj.id }, data: { status: 'done' } })
      }
    }
  }
}
