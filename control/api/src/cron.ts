/**
 * Minimal 5-field cron parser + next-run calculator.
 *
 * Fields: minute hour day-of-month month day-of-week
 * Supports: `*`, `a`, `a-b`, `a-b/n`, `* /n`, and comma lists.
 * Day-of-week: 0-6 (Sunday=0), 7 also accepted as Sunday.
 */
export interface ParsedCron {
  minutes: number[]
  hours: number[]
  doms: number[]
  months: number[]
  dows: number[]
  domRestricted: boolean
  dowRestricted: boolean
}

function parseField(spec: string, min: number, max: number): number[] {
  const out = new Set<number>()
  for (const part of spec.split(',')) {
    const [rangePart, stepPart] = part.split('/')
    const step = stepPart ? Number(stepPart) : 1
    if (!Number.isInteger(step) || step < 1) throw new Error(`bad step in "${part}"`)
    let lo = min
    let hi = max
    if (rangePart !== '*') {
      const [a, b] = rangePart.split('-')
      lo = Number(a)
      hi = b !== undefined ? Number(b) : Number(a)
      if (!Number.isInteger(lo) || !Number.isInteger(hi)) throw new Error(`bad range in "${part}"`)
    }
    for (let v = lo; v <= hi; v += step) {
      if (v < min || v > max) throw new Error(`value ${v} out of range ${min}-${max}`)
      out.add(v)
    }
  }
  if (!out.size) throw new Error(`empty field "${spec}"`)
  return [...out].sort((a, b) => a - b)
}

export function parseCron(expr: string): ParsedCron {
  const parts = expr.trim().split(/\s+/)
  if (parts.length !== 5) throw new Error('cron must have 5 fields: minute hour day-of-month month day-of-week')
  const [mi, ho, dom, mo, dow] = parts
  const dows = parseField(dow, 0, 7).map((d) => (d === 7 ? 0 : d))
  return {
    minutes: parseField(mi, 0, 59),
    hours: parseField(ho, 0, 23),
    doms: parseField(dom, 1, 31),
    months: parseField(mo, 1, 12),
    dows: [...new Set(dows)].sort((a, b) => a - b),
    domRestricted: dom !== '*',
    dowRestricted: dow !== '*',
  }
}

export function isValidCron(expr: string): boolean {
  try {
    parseCron(expr)
    return true
  } catch {
    return false
  }
}

/** Next matching time strictly after `from`, or null if none within a year. */
export function nextRun(expr: string, from: Date = new Date()): Date | null {
  const c = parseCron(expr)
  const d = new Date(from.getTime())
  d.setSeconds(0, 0)
  d.setMinutes(d.getMinutes() + 1)
  for (let i = 0; i < 366 * 24 * 60; i++) {
    const mm = d.getMinutes()
    const hh = d.getHours()
    const day = d.getDate()
    const mon = d.getMonth() + 1
    const dow = d.getDay()
    let dayOk: boolean
    if (c.domRestricted && c.dowRestricted) dayOk = c.doms.includes(day) || c.dows.includes(dow)
    else if (c.domRestricted) dayOk = c.doms.includes(day)
    else if (c.dowRestricted) dayOk = c.dows.includes(dow)
    else dayOk = true
    if (c.months.includes(mon) && dayOk && c.hours.includes(hh) && c.minutes.includes(mm)) {
      return new Date(d.getTime())
    }
    d.setMinutes(d.getMinutes() + 1)
  }
  return null
}

/** Human-friendly description for common patterns. */
export function describeCron(expr: string): string {
  const p = expr.trim().split(/\s+/)
  if (p.length !== 5) return expr
  const [mi, ho, dom, mo, dow] = p
  if (expr.trim() === '* * * * *') return 'every minute'
  if (mi.startsWith('*/') && ho === '*' && dom === '*' && mo === '*' && dow === '*') return `every ${mi.slice(2)} minutes`
  if (ho.startsWith('*/') && dom === '*' && mo === '*' && dow === '*') return `every ${ho.slice(2)} hours`
  if (/^\d+$/.test(mi) && ho === '*' && dom === '*' && mo === '*' && dow === '*') return `hourly at :${mi.padStart(2, '0')}`
  if (/^\d+$/.test(mi) && /^\d+$/.test(ho) && dom === '*' && mo === '*' && dow === '*') return `daily at ${ho.padStart(2, '0')}:${mi.padStart(2, '0')}`
  if (/^\d+$/.test(mi) && /^\d+$/.test(ho) && dom === '*' && mo === '*' && dow === '1-5') return `weekdays at ${ho.padStart(2, '0')}:${mi.padStart(2, '0')}`
  return expr
}
