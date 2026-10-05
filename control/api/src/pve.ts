import { Agent, request } from 'undici'
import { config } from './config.js'

// Proxmox API client. Uses a pveum API token with a relaxed TLS agent
// (the PVE node uses a self-signed certificate on the LAN).
const agent = new Agent({ connect: { rejectUnauthorized: false } })

async function api<T = any>(method: string, path: string, body?: Record<string, unknown>): Promise<T> {
  const url = `${config.pve.url}/api2/json${path}`
  const form = body ? new URLSearchParams(body as Record<string, string>).toString() : undefined
  const res = await request(url, {
    method: method as any,
    dispatcher: agent,
    headers: {
      Authorization: `PVEAPIToken=${config.pve.tokenId}=${config.pve.tokenSecret}`,
      ...(form ? { 'content-type': 'application/x-www-form-urlencoded' } : {}),
    },
    body: form,
  })
  const text = await res.body.text()
  if (res.statusCode >= 400) {
    throw new Error(`PVE ${method} ${path} -> ${res.statusCode}: ${text}`)
  }
  const json = text ? JSON.parse(text) : {}
  return json.data as T
}

export const pve = {
  node: () => config.pve.node,

  async nextId(): Promise<number> {
    return api<number>('GET', '/cluster/nextid')
  },

  async status(vmid: number): Promise<{ status: string }> {
    return api('GET', `/nodes/${config.pve.node}/lxc/${vmid}/status/current`)
  },

  async clone(srcId: number, newId: number, hostname: string): Promise<string> {
    return api<string>('POST', `/nodes/${config.pve.node}/lxc/${srcId}/clone`, {
      newid: String(newId),
      hostname,
      full: '1',
      storage: config.pve.storage,
    })
  },

  /** Wait for an async Proxmox task (UPID) to finish. */
  async waitTask(upid: string, tries = 180): Promise<void> {
    if (!upid) return
    const enc = encodeURIComponent(upid)
    for (let i = 0; i < tries; i++) {
      const s = await api<{ status: string; exitstatus?: string }>(
        'GET',
        `/nodes/${config.pve.node}/tasks/${enc}/status`,
      )
      if (s.status === 'stopped') {
        if (s.exitstatus && s.exitstatus !== 'OK') throw new Error(`PVE task failed: ${s.exitstatus}`)
        return
      }
      await new Promise((r) => setTimeout(r, 1000))
    }
    throw new Error(`PVE task did not finish: ${upid}`)
  },

  async setConfig(vmid: number, cfg: Record<string, string>): Promise<void> {
    for (let i = 0; i < 30; i++) {
      try {
        await api('PUT', `/nodes/${config.pve.node}/lxc/${vmid}/config`, cfg)
        return
      } catch (err) {
        const msg = String(err)
        if (msg.includes('locked')) {
          await new Promise((r) => setTimeout(r, 1000))
          continue
        }
        throw err
      }
    }
    throw new Error(`CT ${vmid} still locked after waiting`)
  },

  async start(vmid: number): Promise<void> {
    await api('POST', `/nodes/${config.pve.node}/lxc/${vmid}/status/start`)
  },

  async stop(vmid: number): Promise<void> {
    await api('POST', `/nodes/${config.pve.node}/lxc/${vmid}/status/stop`)
  },

  async destroy(vmid: number): Promise<void> {
    try {
      await api('POST', `/nodes/${config.pve.node}/lxc/${vmid}/status/stop`)
    } catch {
      /* already stopped */
    }
    await api('DELETE', `/nodes/${config.pve.node}/lxc/${vmid}?purge=1`)
  },

  async template(vmid: number): Promise<void> {
    await api('POST', `/nodes/${config.pve.node}/lxc/${vmid}/template`)
  },

  /** Wait until the API reports the container as running. */
  async waitRunning(vmid: number, tries = 60): Promise<void> {
    for (let i = 0; i < tries; i++) {
      try {
        const s = await this.status(vmid)
        if (s.status === 'running') return
      } catch {
        /* not ready */
      }
      await new Promise((r) => setTimeout(r, 1000))
    }
    throw new Error(`timed out waiting for CT ${vmid} to run`)
  },
}
