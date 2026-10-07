import React, { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { cx } from './lib'

/* --------------------------------- icons ---------------------------------- */
const PATHS: Record<string, string> = {
  dashboard: 'M4 4h7v7H4zM13 4h7v4h-7zM13 10h7v10h-7zM4 13h7v7H4z',
  build: 'M12 3v3M12 18v3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M3 12h3M18 12h3M5.6 18.4l2.1-2.1M16.3 7.7l2.1-2.1M12 9a3 3 0 100 6 3 3 0 000-6z',
  fleet: 'M17 20v-1a4 4 0 00-4-4H6a4 4 0 00-4 4v1M9.5 11a3.5 3.5 0 100-7 3.5 3.5 0 000 7zM22 20v-1a4 4 0 00-3-3.87M16 4.13A4 4 0 0119 8',
  projects: 'M3 7a2 2 0 012-2h4l2 2h8a2 2 0 012 2v8a2 2 0 01-2 2H5a2 2 0 01-2-2z',
  calendar: 'M7 3v3M17 3v3M4 8h16M5 5h14a1 1 0 011 1v13a1 1 0 01-1 1H5a1 1 0 01-1-1V6a1 1 0 011-1z',
  server: 'M4 5h16v5H4zM4 14h16v5H4zM7.5 7.5h.01M7.5 16.5h.01',
  chart: 'M4 20V10M10 20V4M16 20v-7M22 20H2',
  shield: 'M12 3l7 3v5c0 4.5-3 8-7 10-4-2-7-5.5-7-10V6z',
  bell: 'M18 8a6 6 0 10-12 0c0 7-3 9-3 9h18s-3-2-3-9M13.7 21a2 2 0 01-3.4 0',
  activity: 'M22 12h-4l-3 9L9 3l-3 9H2',
  search: 'M11 19a8 8 0 100-16 8 8 0 000 16zM21 21l-4.3-4.3',
  plus: 'M12 5v14M5 12h14',
  x: 'M6 6l12 12M18 6L6 18',
  play: 'M6 4l14 8-14 8z',
  stop: 'M6 6h12v12H6z',
  refresh: 'M3 12a9 9 0 0115-6.7L21 8M21 3v5h-5M21 12a9 9 0 01-15 6.7L3 16M3 21v-5h5',
  trash: 'M4 7h16M10 11v6M14 11v6M5 7l1 13h12l1-13M9 7V4h6v3',
  external: 'M14 4h6v6M20 4l-9 9M18 14v4a2 2 0 01-2 2H6a2 2 0 01-2-2V8a2 2 0 012-2h4',
  chevron: 'M9 6l6 6-6 6',
  chevronDown: 'M6 9l6 6 6-6',
  check: 'M20 6L9 17l-5-5',
  alert: 'M12 9v4M12 17h.01M10.3 3.9L1.8 18a2 2 0 001.7 3h17a2 2 0 001.7-3L13.7 3.9a2 2 0 00-3.4 0z',
  rocket: 'M5 13c-1.5 1.5-2 5-2 5s3.5-.5 5-2M9 15l-3-3a11 11 0 016-8 11 11 0 018 2 11 11 0 01-8 8zM14 9a1 1 0 100-2 1 1 0 000 2z',
  terminal: 'M4 17l6-6-6-6M12 19h8',
  git: 'M6 3v12M18 9v12M6 21a3 3 0 100-6 3 3 0 000 6zM18 9a3 3 0 100-6 3 3 0 000 6zM12 12a3 3 0 100-6 3 3 0 000 6z',
  file: 'M14 3v5h5M14 3H6a2 2 0 00-2 2v14a2 2 0 002 2h12a2 2 0 002-2V8z',
  chat: 'M21 12a8 8 0 01-8 8H7l-4 3v-6.5A8 8 0 0121 12z',
  send: 'M22 2L11 13M22 2l-7 20-4-9-9-4z',
  logout: 'M9 21H5a2 2 0 01-2-2V5a2 2 0 012-2h4M16 17l5-5-5-5M21 12H9',
  menu: 'M3 6h18M3 12h18M3 18h18',
  cpu: 'M9 9h6v6H9zM4 9h1M4 15h1M19 9h1M19 15h1M9 4v1M15 4v1M9 19v1M15 19v1M6 6h12v12H6z',
  dollar: 'M12 2v20M17 6.5c0-2-2.2-3-5-3s-5 1-5 3 2 3 5 3 5 1 5 3-2.2 3-5 3-5-1-5-3',
  clock: 'M12 7v5l3 2M12 21a9 9 0 100-18 9 9 0 000 18z',
  eye: 'M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7zM12 15a3 3 0 100-6 3 3 0 000 6z',
  database: 'M12 3c4.4 0 8 1.3 8 3s-3.6 3-8 3-8-1.3-8-3 3.6-3 8-3zM4 6v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3',
  upload: 'M12 15V3M7 8l5-5 5 5M5 21h14',
  dots: 'M12 6h.01M12 12h.01M12 18h.01',
  copy: 'M9 9h10a1 1 0 011 1v10a1 1 0 01-1 1H9a1 1 0 01-1-1V10a1 1 0 011-1zM5 15H4a1 1 0 01-1-1V4a1 1 0 011-1h10a1 1 0 011 1v1',
  power: 'M12 3v9M7.1 6.1a8 8 0 1010.9 0',
}

export function Icon({ name, className = 'h-4 w-4', strokeWidth = 1.8 }: { name: keyof typeof PATHS | string; className?: string; strokeWidth?: number }) {
  const d = PATHS[name] || PATHS.dots
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden>
      <path d={d} />
    </svg>
  )
}

/* -------------------------------- primitives ------------------------------ */
export function Card({ className, children, ...rest }: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div className={cx('rounded-xl border border-line bg-panel shadow-soft', className)} {...rest}>
      {children}
    </div>
  )
}

const TONES: Record<string, string> = {
  success: 'border-success/30 bg-success/10 text-success',
  warn: 'border-warn/30 bg-warn/10 text-warn',
  danger: 'border-danger/30 bg-danger/10 text-danger',
  info: 'border-info/30 bg-info/10 text-info',
  primary: 'border-primary/40 bg-primary-soft text-primary-hover',
  neutral: 'border-line bg-elevated text-muted',
}
export function Badge({ children, tone = 'neutral', className }: { children: React.ReactNode; tone?: string; className?: string }) {
  return <span className={cx('chip', TONES[tone] || TONES.neutral, className)}>{children}</span>
}

export function Button({
  variant = 'primary',
  className,
  children,
  ...rest
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary' | 'ghost' | 'danger' }) {
  const v = variant === 'primary' ? 'btn-primary' : variant === 'danger' ? 'btn-danger' : 'btn-ghost'
  return (
    <button className={cx(v, className)} {...rest}>
      {children}
    </button>
  )
}

export function Field({ label, hint, children, className }: { label?: string; hint?: string; children: React.ReactNode; className?: string }) {
  return (
    <label className={cx('block', className)}>
      {label && <span className="label">{label}</span>}
      {children}
      {hint && <span className="mt-1 block text-[11px] text-faint">{hint}</span>}
    </label>
  )
}

export function Input(props: React.InputHTMLAttributes<HTMLInputElement>) {
  return <input {...props} className={cx('input', props.className)} />
}
export function Textarea(props: React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea {...props} className={cx('input', props.className)} />
}
export function Select(props: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return <select {...props} className={cx('input', props.className)} />
}

export function Spinner({ className = 'h-4 w-4' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={cx('animate-spin', className)} fill="none">
      <circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="3" opacity="0.2" />
      <path d="M21 12a9 9 0 00-9-9" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
    </svg>
  )
}

export function Empty({ icon = 'dots', title, hint, action }: { icon?: string; title: string; hint?: string; action?: React.ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-line px-6 py-14 text-center">
      <div className="grid h-10 w-10 place-items-center rounded-full border border-line bg-elevated text-faint">
        <Icon name={icon} className="h-5 w-5" />
      </div>
      <div className="text-sm font-medium text-text">{title}</div>
      {hint && <div className="max-w-sm text-xs text-faint">{hint}</div>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  )
}

export function Stat({ label, value, sub, icon, tone = 'primary' }: { label: string; value: React.ReactNode; sub?: string; icon?: string; tone?: string }) {
  return (
    <Card className="p-4">
      <div className="flex items-start justify-between">
        <div className="text-[11px] font-medium uppercase tracking-wide text-faint">{label}</div>
        {icon && (
          <span className={cx('grid h-7 w-7 place-items-center rounded-lg border', TONES[tone] || TONES.primary)}>
            <Icon name={icon} className="h-4 w-4" />
          </span>
        )}
      </div>
      <div className="mt-2 text-2xl font-semibold tracking-tight text-text">{value}</div>
      {sub && <div className="mt-0.5 text-xs text-faint">{sub}</div>}
    </Card>
  )
}

export function Progress({ value, tone = 'primary', className }: { value: number; tone?: string; className?: string }) {
  const pct = Math.max(0, Math.min(100, value))
  const bg = tone === 'success' ? 'bg-success' : tone === 'danger' ? 'bg-danger' : 'bg-primary'
  return (
    <div className={cx('h-1.5 w-full overflow-hidden rounded-full bg-elevated', className)}>
      <div className={cx('h-full rounded-full transition-all', bg)} style={{ width: `${pct}%` }} />
    </div>
  )
}

export function Modal({ open, onClose, title, children, width = 'max-w-lg' }: { open: boolean; onClose: () => void; title?: string; children: React.ReactNode; width?: string }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    if (open) window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])
  if (!open) return null
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/60 p-4 pt-[8vh] backdrop-blur-sm" onMouseDown={onClose}>
      <div className={cx('fade-in w-full rounded-2xl border border-line bg-panel shadow-pop', width)} onMouseDown={(e) => e.stopPropagation()}>
        {title && (
          <div className="flex items-center justify-between border-b border-line px-5 py-3.5">
            <h3 className="text-sm font-semibold">{title}</h3>
            <button onClick={onClose} className="text-faint hover:text-text">
              <Icon name="x" />
            </button>
          </div>
        )}
        <div className="p-5">{children}</div>
      </div>
    </div>
  )
}

export function Drawer({ open, onClose, title, children, width = 'max-w-xl' }: { open: boolean; onClose: () => void; title?: React.ReactNode; children: React.ReactNode; width?: string }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    if (open) window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])
  if (!open) return null
  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/60 backdrop-blur-sm" onMouseDown={onClose}>
      <div className={cx('fade-in flex h-full w-full flex-col border-l border-line bg-panel shadow-pop', width)} onMouseDown={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between border-b border-line px-5 py-3.5">
          <div className="min-w-0">{title}</div>
          <button onClick={onClose} className="text-faint hover:text-text">
            <Icon name="x" />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-5">{children}</div>
      </div>
    </div>
  )
}

export function Tabs<T extends string>({ tabs, value, onChange }: { tabs: { id: T; label: string; icon?: string; count?: number }[]; value: T; onChange: (t: T) => void }) {
  return (
    <div className="flex flex-wrap gap-1 rounded-lg border border-line bg-surface p-1">
      {tabs.map((t) => (
        <button
          key={t.id}
          onClick={() => onChange(t.id)}
          className={cx(
            'inline-flex items-center gap-1.5 whitespace-nowrap rounded-md px-3 py-1.5 text-[13px] font-medium transition',
            value === t.id ? 'bg-primary text-white shadow-soft' : 'text-muted hover:bg-elevated hover:text-text',
          )}
        >
          {t.icon && <Icon name={t.icon} className="h-3.5 w-3.5" />}
          {t.label}
          {t.count != null && <span className={cx('rounded px-1 text-[10px]', value === t.id ? 'bg-white/20' : 'bg-elevated')}>{t.count}</span>}
        </button>
      ))}
    </div>
  )
}

/* ---------------------------------- toast --------------------------------- */
export interface ToastItem {
  id: number
  kind: 'info' | 'success' | 'error' | 'warn'
  msg: string
}
let toasts: ToastItem[] = []
let toastId = 0
const toastListeners = new Set<() => void>()
function emitToast() {
  toastListeners.forEach((l) => l())
}
export function toast(msg: string, kind: ToastItem['kind'] = 'info') {
  const id = ++toastId
  toasts = [...toasts, { id, kind, msg }]
  emitToast()
  setTimeout(() => {
    toasts = toasts.filter((t) => t.id !== id)
    emitToast()
  }, 4200)
}
export function Toaster() {
  const items = useSyncExternalStore(
    (cb) => {
      toastListeners.add(cb)
      return () => toastListeners.delete(cb)
    },
    () => toasts,
  )
  return (
    <div className="pointer-events-none fixed bottom-4 right-4 z-[100] flex w-80 flex-col gap-2">
      {items.map((t) => (
        <div
          key={t.id}
          className={cx(
            'fade-in pointer-events-auto flex items-start gap-2 rounded-lg border px-3 py-2 text-[13px] shadow-pop',
            t.kind === 'success' && 'border-success/40 bg-success/10 text-success',
            t.kind === 'error' && 'border-danger/40 bg-danger/10 text-danger',
            t.kind === 'warn' && 'border-warn/40 bg-warn/10 text-warn',
            t.kind === 'info' && 'border-line bg-elevated text-text',
          )}
        >
          <Icon name={t.kind === 'error' ? 'alert' : t.kind === 'success' ? 'check' : 'bell'} className="mt-0.5 h-4 w-4 shrink-0" />
          <span className="min-w-0 break-words">{t.msg}</span>
        </div>
      ))}
    </div>
  )
}

/* --------------------------------- confirm -------------------------------- */
interface ConfirmState {
  msg: string
  danger?: boolean
  resolve: (v: boolean) => void
}
let confirmState: ConfirmState | null = null
const confirmListeners = new Set<() => void>()
function emitConfirm() {
  confirmListeners.forEach((l) => l())
}
export function confirmDialog(msg: string, danger = true): Promise<boolean> {
  return new Promise((resolve) => {
    confirmState = { msg, danger, resolve }
    emitConfirm()
  })
}
export function ConfirmHost() {
  const state = useSyncExternalStore(
    (cb) => {
      confirmListeners.add(cb)
      return () => confirmListeners.delete(cb)
    },
    () => confirmState,
  )
  if (!state) return null
  const done = (v: boolean) => {
    state.resolve(v)
    confirmState = null
    emitConfirm()
  }
  return (
    <Modal open onClose={() => done(false)} title="Confirm" width="max-w-sm">
      <p className="text-sm text-muted">{state.msg}</p>
      <div className="mt-4 flex justify-end gap-2">
        <Button variant="ghost" onClick={() => done(false)}>
          Cancel
        </Button>
        <Button variant={state.danger ? 'danger' : 'primary'} onClick={() => done(true)}>
          Confirm
        </Button>
      </div>
    </Modal>
  )
}

/* ------------------------------- mini hook -------------------------------- */
export function usePoll(fn: () => void, ms: number, deps: any[] = []) {
  const stable = useMemo(() => fn, deps)
  useEffect(() => {
    stable()
    const iv = setInterval(stable, ms)
    return () => clearInterval(iv)
  }, [stable, ms])
}
export function useLocal<T>(key: string, initial: T) {
  const [v, setV] = useState<T>(() => {
    try {
      const raw = localStorage.getItem(key)
      return raw ? (JSON.parse(raw) as T) : initial
    } catch {
      return initial
    }
  })
  useEffect(() => {
    localStorage.setItem(key, JSON.stringify(v))
  }, [key, v])
  return [v, setV] as const
}
