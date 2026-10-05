import { prisma } from './db.js'
import { nextRun } from './cron.js'
import { createObjective, logEvent } from './orchestrator.js'
import { publishEvent } from './bus.js'

/** Run a schedule immediately regardless of its next-run time. */
export async function runSchedule(id: string) {
  const s = await prisma.schedule.findUnique({ where: { id } })
  if (!s) return null
  const now = new Date()
  const obj = await createObjective(s.prompt, s.projectId ?? undefined)
  await prisma.schedule.update({
    where: { id },
    data: { lastRunAt: now, lastObjectiveId: obj.id, nextRunAt: nextRun(s.cron, now), runs: { increment: 1 } },
  })
  await logEvent('schedule.run', `Schedule "${s.name}" triggered objective`, { data: { scheduleId: s.id, objectiveId: obj.id } })
  return obj
}

/** Fire every enabled schedule whose next run is due. Skips if the previous run is still going. */
export async function runDueSchedules(): Promise<void> {
  const now = new Date()
  const due = await prisma.schedule.findMany({
    where: { enabled: true, OR: [{ nextRunAt: null }, { nextRunAt: { lte: now } }] },
  })
  for (const s of due) {
    try {
      if (s.lastObjectiveId) {
        const last = await prisma.objective.findUnique({ where: { id: s.lastObjectiveId } })
        if (last && (last.status === 'running' || last.status === 'planning')) {
          // Previous run still in flight — defer instead of piling up.
          await prisma.schedule.update({ where: { id: s.id }, data: { nextRunAt: nextRun(s.cron, now) } })
          continue
        }
      }
      const obj = await createObjective(s.prompt, s.projectId ?? undefined)
      await prisma.schedule.update({
        where: { id: s.id },
        data: { lastRunAt: now, lastObjectiveId: obj.id, nextRunAt: nextRun(s.cron, now), runs: { increment: 1 } },
      })
      await logEvent('schedule.run', `Schedule "${s.name}" triggered objective`, {
        data: { scheduleId: s.id, objectiveId: obj.id },
      })
    } catch (err) {
      publishEvent({ type: 'schedule.error', message: `Schedule "${s.name}" failed: ${String(err)}`, at: now.toISOString() })
    }
  }
}
