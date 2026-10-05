# AI Employee Control Plane

A self-hosted system that runs a fleet of **AI employees** as Proxmox LXC containers, each
driving **OpenCode** as its coding agent, and orchestrates them from one web command center.

> **Proxmox = company infrastructure · LXC containers = AI employees · OpenCode = each employee's coding agent · Control plane = CEO/Manager**

Give the CEO an objective (**"Build X"**). It decomposes the objective into a task graph,
selects employees by role, dispatches work to their OpenCode instances, waits on dependencies,
retries failures, and writes a final report.

---

## Status (working MVP)

| Capability | State |
|---|---|
| Proxmox host + internal worker network (`vmbr1` + NAT) | ✅ |
| Control-plane LXC (Docker: Postgres, Redis, API, dashboard) | ✅ |
| Golden worker image (Ubuntu + OpenCode + runtime) | ✅ |
| Provision employee → clone → boot → enroll → online (~30s) | ✅ |
| Fleet dashboard with live WebSocket events, metrics, task graphs | ✅ |
| CEO "Build X" objective → DAG → parallel execution → report | ✅ |
| Retries, timeouts, **model fallback** | ✅ |
| Shared project workspace across all employees | ✅ |
| **Projects**: git-backed repos with per-task commits, file browser, diff log | ✅ |
| **Auto-push** finished projects to a private GitHub remote | ✅ |
| **Multi-node**: node registry, per-node Proxmox clients, capacity placement | ✅ |

---

## Access

| What | URL |
|---|---|
| **Dashboard** | http://192.168.0.60:8080 |
| REST API | http://192.168.0.60:4000 |
| Proxmox UI | https://192.168.0.50:8006 |

Admin password lives in `control/.env` (`ADMIN_PASSWORD`). Change it there and redeploy.

---

## Architecture

```
                    ┌──────────────── LAN 192.168.0.0/24 ────────────────┐
   browser ───────► │  CT 200 cp-core  192.168.0.60                      │
                    │    Caddy/nginx :8080  →  dashboard (Next/Vite)     │
                    │    Fastify API  :4000  →  Postgres · Redis         │
                    │    Orchestrator (planner, scheduler, dispatcher)   │
                    └───────────────┬───────────────────────────────────┘
                                    │ vmbr1  10.10.0.0/24 (internal + NAT)
        ┌───────────────┬───────────┴──────────┬───────────────┬─────────┐
   CT 210 golden    CT 220 ceo           CT 221 dev-1     CT 222 dev-2   ...
   (clone source)   OpenCode+runtime     OpenCode+runtime  OpenCode+runtime
```

- **Control plane (CT 200)** — `control/docker-compose.yml`: `postgres`, `redis`, `api`
  (Fastify + Prisma + WS), `web` (nginx-served SPA). Dual-homed on LAN + `vmbr1`.
- **Golden worker (CT 210)** — Ubuntu 24.04 + Node + OpenCode + `employee-runtime`.
  Cloned (full copy) for every employee. Kept as a Proxmox **template**.
- **Employees (CT 220+)** — unprivileged LXCs, `nesting=1,keyctl=1`, on `vmbr1`,
  `/workspace` bind-mounted from the host `/srv/aie-workspaces` so all employees
  share project files.
- **Runtime** (`worker/runtime.mjs`) — enrolls by container IP, heartbeats with CPU/RAM
  metrics, long-polls for tasks, runs `opencode run --auto`, streams logs, reports results,
  and falls back through a list of free models on failure.

### Orchestration flow

1. `POST /api/objectives {prompt}` → objective (`planning`) + a `plan` task (role `ceo`).
2. Scheduler assigns the plan task; the CEO runs OpenCode with a planner prompt and returns
   a JSON task graph.
3. Control materializes `work` tasks (+ a `report` task depending on all of them), sets
   objective `running`.
4. Scheduler assigns ready tasks by role/availability; respects `dependsOn`.
5. Failures retry up to `maxRetries`, then fail the objective. Timeouts are recovered.
6. When all work tasks are done, the CEO runs the report task → objective `done` + report.

### Projects & deliverables

A **project** is a git repository in the shared workspace (`/srv/aie-workspaces`, bind-mounted
into the control plane at `/srv/workspaces` and into every worker at `/workspace`). Creating a
project initializes the repo with an initial commit. Every completed task is committed by the
worker that ran it (`work: <task title>`), so the fleet's output accumulates in one reviewable
history. The dashboard **Projects** tab lets you browse the file tree, read any file, and inspect
per-commit diffs. Endpoints: `GET /api/projects/:id/{tree,file,log,diff}`.

### Remote sync

When an objective finishes, if its project has `autoPush` enabled the control plane creates
a **private GitHub repo** for it (if missing) and pushes the full history, recording `remoteUrl`
and `lastPushedAt`. Push manually with `POST /api/projects/:id/push`. Configure via
`GITHUB_TOKEN`, `GITHUB_OWNER`, and `AUTO_PUSH` in `control/.env`.

### Multi-node scale-out

`Node` records every Proxmox node with its own API endpoint, token, bridge, gateway, worker IP
range, CTID range, storage, golden template, and `maxEmployees`. The control plane builds a
per-node Proxmox client, and `pickNode()` places each new employee on the online node with the
most free capacity. The scheduler is node-agnostic — it assigns by role/idle status, so adding a
node immediately adds capacity. Endpoints: `GET/POST /api/nodes`, `PATCH/DELETE /api/nodes/:id`,
`POST /api/nodes/:id/test`.

Two Proxmox-specific restrictions shaped the worker design:

- Bind mount points and non-`nesting` feature flags are hard-coded to **root@pam**, so the API
  token cannot set them. The control plane therefore applies the shared `/workspace` bind mount
  over **SSH with a key authorized on each node** (`NODE_SSH_KEY`, `NODE_SSH_USER`).
- Unprivileged containers cannot mount NFS themselves, so shared storage must be mounted on the
  node and bind-mounted in (or delivered some other way). For geographically separate nodes,
  mount the same export at `/srv/aie-workspaces` on each node.

---

## Repository layout

```
infra/     host-networking.sh (vmbr1+NAT), create-controlplane.sh, create-worker-template.sh,
           pve.conf, lib.sh, keys/
control/   docker-compose.yml, .env, api/ (Fastify + Prisma + orchestrator)
worker/    runtime.mjs, ai-employee.service
dashboard/ Vite + React + Tailwind SPA (nginx)
docs/      (this file lives at repo root)
```

## Operations

```bash
# Redeploy the control plane app after editing control/ or dashboard/
rsync -az control/  root@192.168.0.60:/opt/aie/control/
rsync -az --exclude node_modules --exclude dist dashboard/ root@192.168.0.60:/opt/aie/dashboard/
ssh root@192.168.0.60 "cd /opt/aie/control && docker compose up -d --build"

# Push an updated worker runtime to running employees
for id in 220 221 222 223; do
  pct push $id /root/aie-worker/runtime.mjs /opt/ai-employee/runtime.mjs
  pct exec $id -- systemctl restart ai-employee
done
# ...and rebuild the golden template (see infra/create-worker-template.sh) for future clones.
```

### Free-model routing

Free models work **without an API key** and are limited by source IP, not by container.
Recycling a container does **not** reset quota. Capacity is therefore handled by:

- **Model fallback** in the worker (rotates through `opencode/big-pickle`,
  `space-bunny-free`, `longcat-2.5-preview-free`, `fledge-alpha-free`,
  `nemotron-3.5-lightning-free`, `ling-3.1-flash-free`).
- Per-employee `model` (set at provision time or via `PATCH /api/employees/:id`).

Avoid `opencode/mimo-*` models — they return server errors.

---

## Security notes

- **Rotate the Proxmox root password** — it was shared in plaintext during setup.
- Workers are isolated on `vmbr1` with outbound NAT only (no inbound LAN exposure).
- The Proxmox API token `opencode@pve!provisioning` (role PVEAdmin) is used by the control
  plane; tighten its role for production and rotate it if leaked.
- The dashboard uses a single admin password + JWT. Add OIDC/RBAC for real use.

## Roadmap

- Cost/quota metering per employee + alerts; budget dashboard
- OIDC/RBAC, audit log, per-task approval gates
- GPU passthrough for future nodes; PBS backups of the control plane
