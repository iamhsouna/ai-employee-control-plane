import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import fs from 'node:fs'
import path from 'node:path'
import { prisma } from './db.js'
import { config } from './config.js'
import { getSettings, setSettings } from './settings.js'
import { nodeExec } from './nodeSsh.js'
import { nextRun } from './cron.js'
import { logEvent } from './orchestrator.js'

const exec = promisify(execFile)

function size(p: string): number {
  try {
    return fs.statSync(p).size
  } catch {
    return 0
  }
}

export type BackupTarget = 'all' | 'db' | 'workspace' | 'ct'

/** Run a backup now: Postgres dump + workspace archive (+ optional container image via vzdump). */
export async function runBackup(target: BackupTarget = 'all'): Promise<void> {
  const s = await getSettings()
  fs.mkdirSync(config.backup.dir, { recursive: true })
  const ts = new Date().toISOString().replace(/[:.]/g, '-')
  await logEvent('backup.start', `Backup started (${target})`, {})

  if (target === 'all' || target === 'db') {
    const p = path.join(config.backup.dir, `db-${ts}.dump`)
    const rec = await prisma.backup.create({ data: { kind: 'db', target: 'postgres', path: p, status: 'running' } })
    try {
      // libpq does not understand Prisma's ?schema= query parameter.
      const dbUrl = config.databaseUrl.replace(/\?.*$/, '')
      await exec('pg_dump', ['--no-owner', '--format=custom', '-f', p, dbUrl])
      const bytes = size(p)
      if (bytes === 0) throw new Error('pg_dump produced an empty file')
      await prisma.backup.update({ where: { id: rec.id }, data: { status: 'ok', sizeBytes: bytes } })
      await logEvent('backup.db', `Database backup ok (${(bytes / 1e6).toFixed(1)} MB)`, {})
    } catch (err) {
      await prisma.backup.update({ where: { id: rec.id }, data: { status: 'failed', error: String(err).slice(0, 400) } })
      await logEvent('backup.error', `DB backup failed: ${String(err).slice(0, 200)}`, {})
    }
  }

  if (target === 'all' || target === 'workspace') {
    const p = path.join(config.backup.dir, `workspace-${ts}.tar.gz`)
    const rec = await prisma.backup.create({ data: { kind: 'workspace', target: config.workspaceDir, path: p, status: 'running' } })
    try {
      await exec('tar', ['-czf', p, '-C', config.workspaceDir, '.'])
      await prisma.backup.update({ where: { id: rec.id }, data: { status: 'ok', sizeBytes: size(p) } })
      await logEvent('backup.workspace', `Workspace backup ok (${(size(p) / 1e6).toFixed(1)} MB)`, {})
    } catch (err) {
      await prisma.backup.update({ where: { id: rec.id }, data: { status: 'failed', error: String(err).slice(0, 400) } })
    }
  }

  if (target === 'all' || target === 'ct') {
    const node = await prisma.node.findFirst({ orderBy: { createdAt: 'asc' } })
    const rec = await prisma.backup.create({
      data: { kind: 'ct', target: `ct${config.backup.controlCtid}`, path: s.backupStorage, status: 'running' },
    })
    try {
      if (!node) throw new Error('no node registered')
      // vzdump handles both directory and PBS storages.
      await nodeExec(node.pveHost, `vzdump ${config.backup.controlCtid} --storage ${s.backupStorage} --mode snapshot --compress zstd --quiet 1`)
      await prisma.backup.update({ where: { id: rec.id }, data: { status: 'ok' } })
      await logEvent('backup.ct', `Container backup CT ${config.backup.controlCtid} ok → ${s.backupStorage}`, {})
    } catch (err) {
      await prisma.backup.update({ where: { id: rec.id }, data: { status: 'failed', error: String(err).slice(0, 400) } })
      await logEvent('backup.error', `CT backup failed: ${String(err).slice(0, 200)}`, {})
    }
  }

  await setSettings({ lastBackupAt: new Date().toISOString() })
  await pruneBackups().catch(() => {})
}

/** Delete control-plane container dumps older than the retention window. */
export async function pruneBackups(): Promise<{ deleted: number }> {
  const days = config.backup.retentionDays
  if (!days || days <= 0) return { deleted: 0 }
  const node = await prisma.node.findFirst({ orderBy: { createdAt: 'asc' } })
  if (!node) return { deleted: 0 }
  const pattern = `vzdump-lxc-${config.backup.controlCtid}-*`
  const dir = config.backup.dumpDir
  const count = async () => {
    try {
      const out = await nodeExec(node.pveHost, `find ${dir} -maxdepth 1 -type f -name '${pattern}' | wc -l`)
      return Number(out.trim()) || 0
    } catch {
      return 0
    }
  }
  const before = await count()
  try {
    await nodeExec(
      node.pveHost,
      `find ${dir} -maxdepth 1 -type f -name '${pattern}' -mtime +${days} -delete 2>/dev/null; ` +
        `find ${dir} -maxdepth 1 -type d -name '${pattern}.tmp' -mtime +${days} -exec rm -rf {} + 2>/dev/null; true`,
    )
  } catch {
    /* best effort */
  }
  const after = await count()
  const deleted = Math.max(0, before - after)
  await logEvent('backup.prune', `Backup retention: kept the newest dumps, removed ${deleted} older than ${days}d`, {})
  return { deleted }
}

/** Called periodically: run when the configured cron is due. */
export async function runScheduledBackup(): Promise<void> {
  const s = await getSettings()
  if (!s.backupEnabled) return
  const now = new Date()
  if (!s.nextBackupAt) {
    await setSettings({ nextBackupAt: nextRun(s.backupCron, now)?.toISOString() ?? null })
    return
  }
  if (new Date(s.nextBackupAt) <= now) {
    await setSettings({ nextBackupAt: nextRun(s.backupCron, now)?.toISOString() ?? null })
    await runBackup('all')
  }
}
