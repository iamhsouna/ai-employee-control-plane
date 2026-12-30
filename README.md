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
| **Project workspace**: chat with the CEO, file editor, live preview, terminal, git, tasks | ✅ |
| **Isolated sandbox** for exec + dev-server previews (separate LXC) | ✅ |
| **Auto-push** finished projects to a private GitHub remote | ✅ |
| **Multi-node**: node registry, per-node Proxmox clients, capacity placement | ✅ |
| **Metering**: per-model/employee/project token & cost tracking (from OpenCode) | ✅ |
| **Budgets** with enforcement (dispatch pauses when over budget) | ✅ |
| **Alerts** engine + optional webhook + dashboard panel | ✅ |
| **Direct chat** with any employee + per-employee performance stats | ✅ |
| **Scheduled/recurring objectives** (cron) with overlap protection | ✅ |
| **RBAC + users** (admin/operator/viewer) + **audit log** | ✅ |
| **OIDC/SSO** (bundled Dex for testing) | ✅ |
| **Role & project templates** | ✅ |
| **GPU passthrough** with GPU-aware placement | ✅ |
| **Backups**: DB dump + workspace archive + container image, scheduled | ✅ |

---

## Access

Default example LAN endpoints (the installer prints the actual URLs for your subnet / `CP_LAN_IP`):

| What | Example URL |
|---|---|
| **Dashboard** | `http://<control-plane-ip>:8080` (default `http://192.168.0.60:8080`) |
| REST API | `http://<control-plane-ip>:4000` (default `http://192.168.0.60:4000`) |
| Proxmox UI | `https://<proxmox-host-ip>:8006` (default `https://192.168.0.50:8006`) |

Admin password lives in `control/.env` (`ADMIN_PASSWORD`). Change it there and redeploy.

---

## Quick install (fresh Proxmox)

On a bare Proxmox VE host (as root), one line — clones the repo and runs the installer, which
creates `vmbr1`+NAT, the control-plane LXC (Docker + Postgres + Redis + API + dashboard), the
golden worker image, the isolated sandbox LXC, and starts the stack:

```bash
git clone https://github.com/iamhsouna/ai-employee-control-plane.git /root/aie && bash /root/aie/infra/install.sh
```

From an existing clone instead:

```bash
sudo bash infra/install.sh
```

The installer is **idempotent** (safe to re-run; it preserves `control/.env`) and finishes by
printing the dashboard URL and admin password. Override defaults with env vars: `ADMIN_PASSWORD`,
`CP_LAN_IP`, `CP_INT_IP`, `LAN_BRIDGE`, `INT_BRIDGE`, `STORAGE`, `CP_CTID`, `GOLDEN_CTID`,
`WORKER_CT_BASE`, `GITHUB_TOKEN`, `GITHUB_OWNER`.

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
per-commit diffs. Endpoints: `GET /api/projects/:id/{tree,file,log,diff}`. In the **Command center**,
pick a project before dispatching so the objective's deliverables land in that project (and
auto-push on completion); otherwise it runs in the shared `scratch` workspace.

### Project workspace (builder)

Click a project card to open a full-screen workspace — a Replit/Bolt-style builder:

- **Chat** — talk to the CEO in a project-scoped thread; replies are grounded in the project's
  files, recent commits, and objectives (`GET/POST /api/projects/:id/chat|messages`).
- **Files** — file tree with a code editor; saving writes the file and commits it (`PUT/DELETE
  /api/projects/:id/file`).
- **Preview** — live iframe of the project served over HTTP (`/api/projects/:id/preview/*`), with
  relative assets working (e.g. an `index.html` + `style.css`). Same-origin iframes authenticate
  via an auth cookie set alongside the JWT.
- **Terminal** — run shell commands with cwd = project root (`POST /api/projects/:id/exec`; the API
  image ships bash, git, node, python3, ripgrep).
- **Git** — commit history with per-commit diffs and a push button.
- **Tasks** — the project's objectives and their task states, plus a "Build here" bar that
  dispatches a new objective straight into this project.
- **Status** — file count, open/done tasks, remote URL (`GET /api/projects/:id/status`).

### Sandbox (exec + dev-server preview)

Terminal commands and previews run in a **dedicated sandbox LXC** (CT 205, `aie-sandbox`),
separate from the control plane — it has no database credentials. It mounts the shared workspace
and runs `worker/sandbox.mjs`, exposing `/exec`, `/run`, `/stop`, `/apps`, `/logs`, `/static/*`
and `/proxy/*` on `:7000`. The control plane proxies to it via `SANDBOX_URL`; if `SANDBOX_URL` is
unset it falls back to running commands locally in the API container.

The Preview tab has two modes: **Static files** (serves the repo) and **Dev server**. Dev servers
are **zero-config**: click **Detect** and the control plane inspects the project and fills in the
command, port, and mode (Vite, Next, Django, or a static server). For **Vite** it passes the correct
`--base` and mode so assets *and* hot-reload work automatically; Next/Django/static use strip mode.
Then hit **Start** for a live iframe through `/api/projects/:id/app/`.

**WebSocket upgrades are tunneled end-to-end** — the control plane wraps Fastify's upgrade listener
(so `/ws` keeps working) and nginx passes `Upgrade`, so HMR sockets reach the sandbox dev server.
Verified with Vite: the HMR client connects and receives `{"type":"connected"}`.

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

### Metering, budgets & alerts

Workers run OpenCode with `--format json`, so every task reports **real token usage and cost**
(input/output/reasoning/cache) per model. `Usage` rows are stored per task/employee/project and
aggregated for the dashboard (**Usage** tab): spend, tokens, requests, tokens by model/employee/
project, a 30-day chart, and an employee performance table (success rate, avg duration, tokens).
Chat requests are metered too.

Budgets (org monthly/daily and per-employee monthly) are editable from the dashboard and stored
in `Setting`. When a budget is exceeded an alert is raised; with **enforce** on, dispatch pauses
(no new tasks are assigned) until it is lifted.

The `Alert` engine evaluates every 30s and on key events: employee offline, node near capacity,
budget exceeded, task/objective failures, and model/quota errors (deduped). Alerts show in the
dashboard bell (with acknowledge / ack-all) and can be pushed to a webhook (Discord/Slack
compatible) via `ALERT_WEBHOOK_URL`. Endpoints: `GET /api/usage`, `GET /api/stats`,
`GET /api/alerts`, `POST /api/alerts/:id/ack`, `GET/PUT /api/settings`.

### Direct chat & performance

`POST /api/employees/:id/chat` runs a message as a `chat` task and stores the reply in the
employee's thread (`GET /api/employees/:id/messages`). The employee drawer shows the conversation
plus lifetime stats. Useful for quick questions, spot checks, or nudging an employee.

### Scheduled / recurring objectives

A **Schedule** stores `{name, prompt, cron, project, enabled}`. The control plane evaluates due
schedules every 30s and launches an objective from the prompt (into the chosen project). Standard
5-field cron is supported (`*`, ranges, lists, steps), with descriptions like *"weekdays at 09:00"*.
If the previous run is still in flight, the schedule **defers instead of piling up**. The dashboard
**Schedules** tab lets you create, pause/resume, run now, and delete them;
`GET/POST /api/schedules`, `PATCH/DELETE /api/schedules/:id`, `POST /api/schedules/:id/run`.

### Access control, SSO & audit

Local users have a role: **viewer** (read-only), **operator** (mutations), **admin**
(users, settings, deletes). A bootstrap admin is created on first boot from `ADMIN_PASSWORD` /
`ADMIN_EMAIL`. JWT sessions; role is enforced per request. **OIDC/SSO** is supported via
discovery + JWKS id_token verification (`OIDC_ISSUER`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET`,
optional `OIDC_ALLOWED_DOMAINS`, `OIDC_DEFAULT_ROLE`); users are auto-provisioned on first login.
A bundled **Dex** provider is included for testing: `docker compose --profile oidc up -d`
(login `admin@example.com` / `password`). Every mutating request is written to an **audit log**
(`GET /api/audit`). The dashboard hides admin-only controls and shows the current role.

### Templates

**Role templates** (`kind: role`) attach instructions + a default model + skills to a role; the
control plane prepends the instructions to that employee's task prompts. **Project templates**
(`kind: project`) seed a starter file tree when a project is created (e.g. `project:python-cli`,
`project:node-app`). Manage them with `GET/POST/DELETE /api/templates` or the dashboard Security
tab; pick a role template when provisioning an employee and a project template when creating a
project.

### GPU passthrough

A node lists `gpuDevices` (e.g. `["/dev/dri/renderD128"]`). An employee with `gpu: true` is
**placed on a GPU-capable node** and gets the device attached (`dev0`, applied over SSH since
device passthrough is root@pam-only). The worker reports GPU presence in its metrics.

### Backups

`POST /api/backup/run` (or the schedule set by `BACKUP_CRON`) produces three artifacts into
`BACKUP_DIR` (host `/srv/aie-backups`): a **Postgres dump** (`pg_dump`), a **workspace archive**
(`tar.gz` of all projects), and a **container image** via `vzdump` of the control-plane CT into the
configured storage (`BACKUP_STORAGE`, e.g. `local` or a PBS datastore). History is stored in the
`Backup` table and shown in the dashboard. PBS deployments just point `BACKUP_STORAGE` at the PBS
storage. Old container dumps are **pruned automatically** after each backup
(`BACKUP_RETENTION_DAYS`, default 7; `POST /api/backup/prune` to run it manually), so disk usage
stays bounded.

---

## Repository layout

```
infra/     install.sh (fresh-host installer), host-networking.sh (vmbr1+NAT),
           create-controlplane.sh, create-worker-template.sh, pve.conf, lib.sh
control/   docker-compose.yml, .env.example, dex/ (test OIDC provider),
           api/ (Fastify + Prisma + orchestrator)
worker/    runtime.mjs, ai-employee.service, sandbox.mjs, aie-sandbox.service
dashboard/ Vite + React + Tailwind SPA (nginx)
```

## Operations

```bash
# Redeploy the control plane app after editing control/ or dashboard/
rsync -az --exclude=.env control/  root@192.168.0.60:/opt/aie/control/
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

- Keep `control/.env`, SSH keys (`infra/keys/`), and `PVE_PASS` out of version control; pass `PVE_PASS` via environment variables only when invoking the standalone `infra/` helper scripts, or prefer running `infra/install.sh` directly on the Proxmox host.
- Workers are isolated on `vmbr1` with outbound NAT only (no inbound LAN exposure).
- The Proxmox API token `opencode@pve!provisioning` (role `PVEAdmin`) is used by the control plane; scope its privileges for production and rotate it if exposed.
- Authentication supports bootstrap admin + JWT sessions, local RBAC (`admin` / `operator` / `viewer`), OIDC/SSO, and a full mutating-request audit log. Enable HTTPS (via reverse proxy) and OIDC/SSO before exposing the dashboard beyond a trusted LAN.

## Roadmap

- Per-task approval gates and per-role model/tool policies
- Point backups at a Proxmox Backup Server (PBS) datastore
- Template gallery + scheduled project snapshots

## License

Released under the [MIT License](LICENSE).
