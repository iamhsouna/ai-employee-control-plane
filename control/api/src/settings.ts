import { prisma } from './db.js'
import { config } from './config.js'

export interface Settings {
  monthlyBudgetUsd: number | null
  dailyBudgetUsd: number | null
  enforce: boolean
  webhookUrl: string
  backupEnabled: boolean
  backupCron: string
  backupStorage: string
  lastBackupAt: string | null
  nextBackupAt: string | null
}

const DEFAULTS: Settings = {
  monthlyBudgetUsd: config.budgets.monthlyUsd,
  dailyBudgetUsd: config.budgets.dailyUsd,
  enforce: config.budgets.enforce,
  webhookUrl: config.alerts.webhookUrl,
  backupEnabled: config.backup.enabled,
  backupCron: config.backup.cron,
  backupStorage: config.backup.storage,
  lastBackupAt: null,
  nextBackupAt: null,
}

let cache: { v: Settings; at: number } | null = null

/** Effective settings: DB overrides merged over env defaults (cached briefly). */
export async function getSettings(): Promise<Settings> {
  if (cache && Date.now() - cache.at < 5000) return cache.v
  let value: Partial<Settings> = {}
  try {
    const row = await prisma.setting.findUnique({ where: { key: 'app' } })
    value = (row?.value as Partial<Settings>) ?? {}
  } catch {
    /* table may not exist yet */
  }
  const v: Settings = { ...DEFAULTS, ...value }
  cache = { v, at: Date.now() }
  return v
}

export async function setSettings(patch: Partial<Settings>): Promise<Settings> {
  const cur = await getSettings()
  const v: Settings = { ...cur, ...patch }
  await prisma.setting.upsert({
    where: { key: 'app' },
    update: { value: v as any },
    create: { key: 'app', value: v as any },
  })
  cache = { v, at: Date.now() }
  return v
}
