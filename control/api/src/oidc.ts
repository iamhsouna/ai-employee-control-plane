import { randomBytes } from 'node:crypto'
import { createRemoteJWKSet, jwtVerify } from 'jose'
import { config } from './config.js'
import { prisma } from './db.js'
import { signToken, type Role } from './auth.js'

interface Discovery {
  authorization_endpoint: string
  token_endpoint: string
  jwks_uri: string
  issuer: string
  userinfo_endpoint?: string
}

let cached: { v: Discovery; at: number } | null = null
const states = new Map<string, number>()

export function oidcEnabled(): boolean {
  return !!(config.oidc.issuer && config.oidc.clientId)
}

async function discovery(): Promise<Discovery | null> {
  if (!oidcEnabled()) return null
  if (cached && Date.now() - cached.at < 3600_000) return cached.v
  const url = `${config.oidc.issuer.replace(/\/$/, '')}/.well-known/openid-configuration`
  const res = await fetch(url)
  if (!res.ok) throw new Error(`OIDC discovery failed: ${res.status}`)
  const v = (await res.json()) as Discovery
  cached = { v, at: Date.now() }
  return v
}

export async function oidcLoginUrl(): Promise<string> {
  const d = await discovery()
  if (!d) throw new Error('OIDC not configured')
  const state = randomBytes(16).toString('hex')
  states.set(state, Date.now() + 600_000)
  const params = new URLSearchParams({
    client_id: config.oidc.clientId,
    response_type: 'code',
    scope: config.oidc.scopes,
    redirect_uri: config.oidc.redirectUri,
    state,
  })
  return `${d.authorization_endpoint}?${params.toString()}`
}

export async function oidcCallback(code: string, state: string): Promise<{ token: string; email: string; role: Role }> {
  const exp = states.get(state)
  states.delete(state)
  if (!exp || exp < Date.now()) throw new Error('invalid or expired state')
  const d = await discovery()
  if (!d) throw new Error('OIDC not configured')

  const body = new URLSearchParams({
    grant_type: 'authorization_code',
    code,
    redirect_uri: config.oidc.redirectUri,
    client_id: config.oidc.clientId,
    client_secret: config.oidc.clientSecret,
  })
  const res = await fetch(d.token_endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body,
  })
  if (!res.ok) throw new Error(`token exchange failed: ${res.status} ${await res.text()}`)
  const tok = (await res.json()) as { id_token?: string; access_token?: string }

  let claims: any = {}
  if (tok.id_token) {
    const jwks = createRemoteJWKSet(new URL(d.jwks_uri))
    try {
      const { payload } = await jwtVerify(tok.id_token, jwks, { issuer: d.issuer, audience: config.oidc.clientId })
      claims = payload
    } catch (err: any) {
      throw new Error(`id_token verification failed: ${err?.message ?? err}`)
    }
  } else if (tok.access_token && d.userinfo_endpoint) {
    const ui = await fetch(d.userinfo_endpoint, { headers: { authorization: `Bearer ${tok.access_token}` } })
    claims = await ui.json()
  }

  const email: string | undefined = claims.email
  if (!email) throw new Error('no email claim in token')

  if (config.oidc.allowedDomains.length) {
    const domain = email.split('@')[1]
    if (!config.oidc.allowedDomains.includes(domain)) throw new Error(`email domain ${domain} is not allowed`)
  }

  let user = await prisma.user.findUnique({ where: { email } })
  if (user) {
    user = await prisma.user.update({
      where: { id: user.id },
      data: { lastLoginAt: new Date(), name: user.name ?? claims.name ?? null, provider: 'oidc', oidcSub: claims.sub ?? user.oidcSub },
    })
  } else {
    user = await prisma.user.create({
      data: {
        email,
        name: claims.name ?? claims.preferred_username ?? null,
        role: config.oidc.defaultRole,
        provider: 'oidc',
        oidcSub: claims.sub ?? null,
        lastLoginAt: new Date(),
      },
    })
  }
  return { token: signToken({ sub: user.id, email: user.email, role: user.role as Role }), email: user.email, role: user.role as Role }
}
