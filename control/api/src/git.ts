import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import fs from 'node:fs'
import path from 'node:path'
import { config } from './config.js'

const exec = promisify(execFile)

export function projectSlug(name: string): string {
  return name.replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 60)
}

export function projectDir(name: string): string {
  return path.join(config.workspaceDir, projectSlug(name))
}

/** Resolve a path inside a project, refusing traversal outside the project dir. */
export function safeJoin(name: string, rel: string): string {
  const base = projectDir(name)
  const p = path.normalize(path.join(base, rel || '.'))
  if (p !== base && !p.startsWith(base + path.sep)) throw new Error('path escapes project')
  return p
}

async function git(args: string[], cwd: string): Promise<string> {
  const { stdout } = await exec('git', args, { cwd, maxBuffer: 16 * 1024 * 1024 })
  return stdout
}

export async function ensureProject(name: string): Promise<string> {
  const dir = projectDir(name)
  fs.mkdirSync(dir, { recursive: true })
  if (!fs.existsSync(path.join(dir, '.git'))) {
    await git(['init', '-q', '-b', 'main'], dir).catch(() => git(['init', '-q'], dir))
    await git(['config', 'user.email', 'agents@aie.local'], dir)
    await git(['config', 'user.name', 'AI Employee'], dir)
    fs.writeFileSync(
      path.join(dir, 'PROJECT.md'),
      `# ${name}\n\nWorkspace managed by the AI Employee Control Plane.\n`,
    )
    await git(['add', '-A'], dir)
    await git(['commit', '-qm', 'chore: initialize project'], dir)
  }
  return dir
}

export interface TreeNode {
  name: string
  path: string
  type: 'file' | 'dir'
  size: number
}

export function listTree(name: string, rel = '', depth = 3): TreeNode[] {
  const root = projectDir(name)
  const out: TreeNode[] = []
  const walk = (dir: string, prefix: string, d: number) => {
    if (d > depth) return
    let entries: fs.Dirent[]
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const e of entries.sort((a, b) => Number(b.isDirectory()) - Number(a.isDirectory()) || a.name.localeCompare(b.name))) {
      if (e.name === '.git' || e.name === 'node_modules') continue
      const abs = path.join(dir, e.name)
      const relPath = prefix ? `${prefix}/${e.name}` : e.name
      if (e.isDirectory()) {
        out.push({ name: e.name, path: relPath, type: 'dir', size: 0 })
        walk(abs, relPath, d + 1)
      } else {
        let size = 0
        try {
          size = fs.statSync(abs).size
        } catch {
          /* ignore */
        }
        out.push({ name: e.name, path: relPath, type: 'file', size })
      }
    }
  }
  walk(root, rel, 1)
  return out
}

export function readProjectFile(name: string, rel: string): { path: string; content: string; truncated: boolean } {
  const abs = safeJoin(name, rel)
  const stat = fs.statSync(abs)
  const max = 256 * 1024
  const buf = fs.readFileSync(abs)
  const truncated = buf.length > max
  return { path: rel, content: buf.slice(0, max).toString('utf8'), truncated }
}

export interface Commit {
  hash: string
  author: string
  date: string
  subject: string
}

export async function gitLog(name: string, limit = 50): Promise<Commit[]> {
  const dir = projectDir(name)
  if (!fs.existsSync(path.join(dir, '.git'))) return []
  try {
    const out = await git(['log', `-n`, String(limit), '--pretty=format:%H%x1f%an%x1f%ad%x1f%s', '--date=iso'], dir)
    return out
      .split('\n')
      .filter(Boolean)
      .map((line) => {
        const [hash, author, date, subject] = line.split('\x1f')
        return { hash, author, date, subject }
      })
  } catch {
    return []
  }
}

export async function gitShow(name: string, hash: string): Promise<string> {
  const dir = projectDir(name)
  try {
    return await git(['show', '--stat', '--patch', hash.slice(0, 40)], dir)
  } catch (err) {
    return String(err)
  }
}

/** Commit all outstanding changes (used by the worker runtime after a task). */
export async function commitAll(name: string, message: string): Promise<string | null> {
  const dir = projectDir(name)
  try {
    await git(['add', '-A'], dir)
    const status = await git(['status', '--porcelain'], dir)
    if (!status.trim()) return null
    await git(['commit', '-qm', message], dir)
    return (await git(['rev-parse', '--short', 'HEAD'], dir)).trim()
  } catch {
    return null
  }
}
