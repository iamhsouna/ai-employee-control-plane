const KEY = 'aie_token'

export function getToken(): string {
  return localStorage.getItem(KEY) || ''
}
export function setToken(t: string) {
  if (t) {
    localStorage.setItem(KEY, t)
    document.cookie = `aie_token=${encodeURIComponent(t)}; path=/; SameSite=Lax`
  } else {
    localStorage.removeItem(KEY)
    document.cookie = 'aie_token=; path=/; Max-Age=0'
  }
}

export async function api<T = any>(path: string, opts: RequestInit = {}): Promise<T> {
  const token = getToken()
  const res = await fetch(path.startsWith('/api') ? path : `/api${path}`, {
    ...opts,
    headers: {
      ...(opts.body ? { 'content-type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(opts.headers || {}),
    },
  })
  if (res.status === 401) {
    setToken('')
    window.location.reload()
  }
  const text = await res.text()
  const json = text ? JSON.parse(text) : null
  if (res.status >= 400) throw Object.assign(new Error(json?.error || `HTTP ${res.status}`), { status: res.status, body: json })
  return json as T
}

export async function login(password: string, email?: string): Promise<string> {
  const r = await fetch('/api/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(email ? { email, password } : { password }),
  })
  if (!r.ok) throw new Error('invalid credentials')
  return (await r.json()).token
}

export function wsUrl(): string {
  const proto = location.protocol === 'https:' ? 'wss' : 'ws'
  return `${proto}://${location.host}/ws`
}
