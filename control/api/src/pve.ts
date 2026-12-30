import { Agent, request } from 'undici'

export interface PveConfig {
  host: string // e.g. https://192.168.0.50:8006
  tokenId: string // e.g. opencode@pve!provisioning
  tokenSecret: string
  pveNode: string // Proxmox node name, e.g. pve-node
  storage: string // e.g. local-lvm
}

export interface PveClient {
  pveNode: string
  status(vmid: number): Promise<{ status: string }>
  clone(srcId: number, newId: number, hostname: string): Promise<string>
  waitTask(upid: string, tries?: number): Promise<void>
  setConfig(vmid: number, cfg: Record<string, string>): Promise<void>
  start(vmid: number): Promise<void>
  stop(vmid: number): Promise<void>
  destroy(vmid: number): Promise<void>
  template(vmid: number): Promise<void>
  waitRunning(vmid: number, tries?: number): Promise<void>
  nodeStatus(): Promise<{ status: string }>
}

/**
 * Build a Proxmox API client for one node. The control plane can hold one
 * client per registered node, which is what makes multi-node scale-out work.
 */
export function createPve(cfg: PveConfig): PveClient {
  const agent = new Agent({ connect: { rejectUnauthorized: false } })

  async function api<T = any>(method: string, path: string, body?: Record<string, unknown>): Promise<T> {
    const url = `${cfg.host}/api2/json${path}`
    const form = body ? new URLSearchParams(body as Record<string, string>).toString() : undefined
    const res = await request(url, {
      method: method as any,
      dispatcher: agent,
      headers: {
        Authorization: `PVEAPIToken=${cfg.tokenId}=${cfg.tokenSecret}`,
        ...(form ? { 'content-type': 'application/x-www-form-urlencoded' } : {}),
      },
      body: form,
    })
    const text = await res.body.text()
    if (res.statusCode >= 400) throw new Error(`PVE ${method} ${path} -> ${res.statusCode}: ${text}`)
    const json = text ? JSON.parse(text) : {}
    return json.data as T
  }

  const client: PveClient = {
    pveNode: cfg.pveNode,

    nodeStatus: () => api('GET', `/nodes/${cfg.pveNode}/status`),

    status: (vmid) => api('GET', `/nodes/${cfg.pveNode}/lxc/${vmid}/status/current`),

    clone: (srcId, newId, hostname) =>
      api('POST', `/nodes/${cfg.pveNode}/lxc/${srcId}/clone`, {
        newid: String(newId),
        hostname,
        full: '1',
        storage: cfg.storage,
      }),

    async waitTask(upid, tries = 300) {
      if (!upid) return
      const enc = encodeURIComponent(upid)
      for (let i = 0; i < tries; i++) {
        const s = await api<{ status: string; exitstatus?: string }>('GET', `/nodes/${cfg.pveNode}/tasks/${enc}/status`)
        if (s.status === 'stopped') {
          if (s.exitstatus && s.exitstatus !== 'OK') throw new Error(`PVE task failed: ${s.exitstatus}`)
          return
        }
        await new Promise((r) => setTimeout(r, 1000))
      }
      throw new Error(`PVE task did not finish: ${upid}`)
    },

    async setConfig(vmid, conf) {
      for (let i = 0; i < 30; i++) {
        try {
          await api('PUT', `/nodes/${cfg.pveNode}/lxc/${vmid}/config`, conf)
          return
        } catch (err) {
          if (String(err).includes('locked')) {
            await new Promise((r) => setTimeout(r, 1000))
            continue
          }
          throw err
        }
      }
      throw new Error(`CT ${vmid} still locked after waiting`)
    },

    start: (vmid) => api('POST', `/nodes/${cfg.pveNode}/lxc/${vmid}/status/start`),
    stop: (vmid) => api('POST', `/nodes/${cfg.pveNode}/lxc/${vmid}/status/stop`),
    template: (vmid) => api('POST', `/nodes/${cfg.pveNode}/lxc/${vmid}/template`),

    async destroy(vmid) {
      try {
        await api('POST', `/nodes/${cfg.pveNode}/lxc/${vmid}/status/stop`)
      } catch {
        /* already stopped */
      }
      await api('DELETE', `/nodes/${cfg.pveNode}/lxc/${vmid}?purge=1`)
    },

    async waitRunning(vmid, tries = 60) {
      for (let i = 0; i < tries; i++) {
        try {
          const s = await client.status(vmid)
          if (s.status === 'running') return
        } catch {
          /* not ready */
        }
        await new Promise((r) => setTimeout(r, 1000))
      }
      throw new Error(`timed out waiting for CT ${vmid} to run`)
    },
  }

  return client
}
