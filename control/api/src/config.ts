export const config = {
  port: Number(process.env.PORT ?? 4000),
  databaseUrl: process.env.DATABASE_URL!,
  redisUrl: process.env.REDIS_URL ?? 'redis://redis:6379',
  adminPassword: process.env.ADMIN_PASSWORD ?? 'changeme',
  jwtSecret: process.env.JWT_SECRET ?? 'dev-secret-change-me',
  controlUrl: process.env.CONTROL_URL ?? 'http://10.10.0.10:4000',
  workspaceDir: process.env.WORKSPACE_DIR ?? '/srv/workspaces',
  github: {
    token: process.env.GITHUB_TOKEN ?? '',
    owner: process.env.GITHUB_OWNER ?? '',
    autoPush: process.env.AUTO_PUSH !== '0',
  },
  alerts: {
    webhookUrl: process.env.ALERT_WEBHOOK_URL ?? '',
    intervalMs: Number(process.env.ALERT_INTERVAL_MS ?? 30000),
    offlineAfterMs: Number(process.env.OFFLINE_AFTER_MS ?? 90_000),
  },
  budgets: {
    monthlyUsd: process.env.MONTHLY_BUDGET_USD ? Number(process.env.MONTHLY_BUDGET_USD) : null,
    dailyUsd: process.env.DAILY_BUDGET_USD ? Number(process.env.DAILY_BUDGET_USD) : null,
    enforce: process.env.BUDGET_ENFORCE !== '0',
  },
  worker: {
    cpu: Number(process.env.WORKER_CPU ?? 2),
    memory: Number(process.env.WORKER_MEMORY ?? 2048),
    disk: Number(process.env.WORKER_DISK ?? 8),
    nameserver: process.env.WORKER_DNS ?? '1.1.1.1',
  },
  pve: {
    url: process.env.PVE_API_URL ?? 'https://192.168.0.50:8006',
    tokenId: process.env.PVE_TOKEN_ID ?? 'opencode@pve!provisioning',
    tokenSecret: process.env.PVE_TOKEN_SECRET ?? '',
    node: process.env.PVE_NODE ?? 'macmini',
    storage: process.env.PVE_STORAGE ?? 'local-lvm',
    goldenCtid: Number(process.env.GOLDEN_CTID ?? 210),
    bridge: process.env.WORKER_BRIDGE ?? 'vmbr1',
    gw: process.env.WORKER_GW ?? '10.10.0.1',
    ipPrefix: process.env.WORKER_IP_PREFIX ?? '10.10.0',
    ctidBase: Number(process.env.WORKER_CT_BASE ?? 220),
    ctidMax: Number(process.env.WORKER_CT_MAX ?? 499),
    sharedWorkspaceHost: process.env.SHARED_WORKSPACE_HOST ?? '/srv/aie-workspaces',
    sharedWorkspaceGuest: process.env.SHARED_WORKSPACE_GUEST ?? '/workspace',
    // Bind mounts can only be applied as root@pam, so the control plane applies
    // them over SSH using a key authorized on each Proxmox node.
    sshKeyPath: process.env.NODE_SSH_KEY ?? '/keys/id_ed25519',
    sshUser: process.env.NODE_SSH_USER ?? 'root',
  },
  scheduler: {
    intervalMs: Number(process.env.SCHEDULER_INTERVAL_MS ?? 3000),
    taskTimeoutMs: Number(process.env.TASK_TIMEOUT_MS ?? 45 * 60 * 1000),
  },
}
