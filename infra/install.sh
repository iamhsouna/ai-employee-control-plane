#!/usr/bin/env bash
# =============================================================================
# AI Employee Control Plane — fresh Proxmox installer
#
# Runs ON a Proxmox VE host as root, from a checkout of this repository.
# Idempotent: safe to re-run; it preserves an existing control/.env.
#
#   git clone https://github.com/iamhsouna/ai-employee-control-plane.git /root/aie
#   bash /root/aie/infra/install.sh
#
# Optional environment overrides:
#   ADMIN_PASSWORD, CP_LAN_IP, CP_INT_IP, INT_BRIDGE, LAN_BRIDGE, STORAGE,
#   CP_CTID, GOLDEN_CTID, WORKER_CT_BASE, GITHUB_TOKEN, GITHUB_OWNER
# =============================================================================
set -euo pipefail

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
LOG() { echo -e "\n\033[1;36m==> $*\033[0m"; }
WARN() { echo -e "\033[1;33m[warn] $*\033[0m"; }
die() { echo -e "\033[1;31m[error] $*\033[0m" >&2; exit 1; }

[ "$(id -u)" = "0" ] || die "run as root"
command -v pveversion >/dev/null || die "this host is not Proxmox VE"
[ -d "$REPO/control" ] && [ -d "$REPO/worker" ] || die "cannot find control/ and worker/ next to infra/ (run from the repo)"

# ---------------------------------------------------------------- configuration
PVE_NODE="${PVE_NODE:-$(hostname -s)}"
CP_CTID="${CP_CTID:-200}"
GOLDEN_CTID="${GOLDEN_CTID:-210}"
WORKER_CT_BASE="${WORKER_CT_BASE:-220}"
INT_BRIDGE="${INT_BRIDGE:-vmbr1}"
INT_HOST_IP="10.10.0.1"
CP_INT_IP="${CP_INT_IP:-10.10.0.10}"
SB_CTID="${SB_CTID:-205}"
SB_IP="${SB_IP:-10.10.0.5}"
STORAGE="${STORAGE:-local-lvm}"

HOSTIP="$(ip -4 route get 1.1.1.1 2>/dev/null | awk '{for(i=1;i<=NF;i++) if($i=="src"){print $(i+1); exit}}')"
[ -n "$HOSTIP" ] || HOSTIP="$(hostname -I | awk '{print $1}')"
PREFIX="$(echo "$HOSTIP" | cut -d. -f1-3)"
LAN_GW="$(ip route | awk '/^default/{print $3; exit}')"
LAN_BRIDGE="${LAN_BRIDGE:-$(ip -o link show type bridge 2>/dev/null | awk -F': ' '{print $2}' | head -1)}"
[ -n "$LAN_BRIDGE" ] || LAN_BRIDGE="vmbr0"
CP_LAN_IP="${CP_LAN_IP:-$PREFIX.60}"
DASHBOARD_URL="http://$CP_LAN_IP:8080"

log_summary() {
  cat <<EOF

  ────────────────────────────────────────────────────────────────
   AI Employee Control Plane installed
  ────────────────────────────────────────────────────────────────
   Dashboard : $DASHBOARD_URL
   API       : http://$CP_LAN_IP:4000
   Admin pw  : $ADMIN_PASSWORD
   Proxmox   : https://$HOSTIP:8006   (opencode@pve API token created)

   Next: open the dashboard, go to Fleet → register/provision employees,
   then use the Command center to give the CEO an objective.
  ────────────────────────────────────────────────────────────────
EOF
}

LOG "Installing AI Employee Control Plane"
echo "  Proxmox node : $PVE_NODE"
echo "  LAN          : $LAN_BRIDGE $HOSTIP (gateway $LAN_GW)"
echo "  Control plane: CT $CP_CTID  ($CP_LAN_IP / $CP_INT_IP)"
echo "  Internal net : $INT_BRIDGE 10.10.0.0/24"
echo "  Golden image : CT $GOLDEN_CTID, workers from $WORKER_CT_BASE"

# ---------------------------------------------------------------- host packages
LOG "Ensuring host packages"
export DEBIAN_FRONTEND=noninteractive
apt-get install -y -qq curl ca-certificates tar >/dev/null 2>&1 || true

# ---------------------------------------------------------------- LXC template
LOG "Ensuring Ubuntu 24.04 LXC template"
TEMPLATE="$(pveam list local 2>/dev/null | awk '/ubuntu-24.04-standard/{print $1}' | head -1)"
if [ -z "$TEMPLATE" ]; then
  pveam update >/dev/null 2>&1 || true
  TNAME="$(pveam available --section system 2>/dev/null | awk '/ubuntu-24.04-standard/{print $2}' | head -1)"
  [ -n "$TNAME" ] || die "no ubuntu-24.04-standard template available"
  pveam download local "$TNAME" >/dev/null
  TEMPLATE="local:vztmpl/$TNAME"
fi
echo "  using $TEMPLATE"

# ---------------------------------------------------------------- worker network
LOG "Configuring internal worker network ($INT_BRIDGE + NAT)"
IFACES=/etc/network/interfaces
if ! grep -q "ai-employees $INT_BRIDGE" "$IFACES"; then
  cp -a "$IFACES" "${IFACES}.bak.$(date +%s)"
  cat >>"$IFACES" <<EOF

# BEGIN ai-employees $INT_BRIDGE
auto $INT_BRIDGE
iface $INT_BRIDGE inet static
	address $INT_HOST_IP/24
	bridge-ports none
	bridge-stp off
	bridge-fd 0
	post-up   sysctl -w net.ipv4.ip_forward=1
	post-up   iptables -t nat -C POSTROUTING -s 10.10.0.0/24 -o $LAN_BRIDGE -j MASQUERADE 2>/dev/null || iptables -t nat -A POSTROUTING -s 10.10.0.0/24 -o $LAN_BRIDGE -j MASQUERADE
	post-up   iptables -C FORWARD -i $INT_BRIDGE -o $LAN_BRIDGE -j ACCEPT 2>/dev/null || iptables -A FORWARD -i $INT_BRIDGE -o $LAN_BRIDGE -j ACCEPT
	post-up   iptables -C FORWARD -i $LAN_BRIDGE -o $INT_BRIDGE -m state --state RELATED,ESTABLISHED -j ACCEPT 2>/dev/null || iptables -A FORWARD -i $LAN_BRIDGE -o $INT_BRIDGE -m state --state RELATED,ESTABLISHED -j ACCEPT
	post-down iptables -t nat -D POSTROUTING -s 10.10.0.0/24 -o $LAN_BRIDGE -j MASQUERADE || true
	post-down iptables -D FORWARD -i $INT_BRIDGE -o $LAN_BRIDGE -j ACCEPT || true
	post-down iptables -D FORWARD -i $LAN_BRIDGE -o $INT_BRIDGE -m state --state RELATED,ESTABLISHED -j ACCEPT || true
# END ai-employees $INT_BRIDGE
EOF
fi
echo "net.ipv4.ip_forward=1" >/etc/sysctl.d/99-ai-employees.conf
sysctl -p /etc/sysctl.d/99-ai-employees.conf >/dev/null
ifreload -a

# ---------------------------------------------------------------- shared storage
LOG "Preparing shared workspace + backup directories"
mkdir -p /srv/aie-workspaces /srv/aie-backups
chown 100000:100000 /srv/aie-workspaces /srv/aie-backups
chmod 775 /srv/aie-workspaces /srv/aie-backups

# ---------------------------------------------------------------- SSH key for node ops
LOG "Preparing control-plane SSH key"
SECRETS_DIR=/root/aie-secrets
mkdir -p "$SECRETS_DIR" && chmod 700 "$SECRETS_DIR"
if [ ! -f "$SECRETS_DIR/id_ed25519" ]; then
  ssh-keygen -t ed25519 -N '' -C 'ai-employees' -f "$SECRETS_DIR/id_ed25519" >/dev/null
fi
grep -qF "$(cat "$SECRETS_DIR/id_ed25519.pub")" /root/.ssh/authorized_keys 2>/dev/null || {
  mkdir -p /root/.ssh && chmod 700 /root/.ssh
  cat "$SECRETS_DIR/id_ed25519.pub" >>/root/.ssh/authorized_keys
  chmod 600 /root/.ssh/authorized_keys
}

# ---------------------------------------------------------------- control plane CT
LOG "Creating control-plane container CT $CP_CTID"
if pct status "$CP_CTID" >/dev/null 2>&1; then
  echo "  CT $CP_CTID already exists — reusing"
else
  pct create "$CP_CTID" "$TEMPLATE" \
    --hostname cp-core \
    --cores 4 --memory 8192 --swap 2048 \
    --rootfs "$STORAGE:48" \
    --net0 name=eth0,bridge="$LAN_BRIDGE",ip="$CP_LAN_IP/24",gw="$LAN_GW" \
    --net1 name=eth1,bridge="$INT_BRIDGE",ip="$CP_INT_IP/24" \
    --nameserver "$LAN_GW" \
    --features nesting=1,keyctl=1 \
    --unprivileged 1 --onboot 1 \
    --ssh-public-keys "$SECRETS_DIR/id_ed25519.pub"
fi
pct set "$CP_CTID" -mp0 /srv/aie-workspaces,mp=/srv/workspaces
pct set "$CP_CTID" -mp1 /srv/aie-backups,mp=/srv/aie-backups
pct start "$CP_CTID" 2>/dev/null || true
for _ in $(seq 1 45); do pct exec "$CP_CTID" -- ip -4 addr show eth0 2>/dev/null | grep -q "$CP_LAN_IP" && break; sleep 2; done
pct exec "$CP_CTID" -- ip -br a | grep eth0 || true

LOG "Installing Docker inside the control plane"
pct exec "$CP_CTID" -- bash -lc '
  export DEBIAN_FRONTEND=noninteractive
  apt-get update -qq
  apt-get install -y -qq docker.io docker-compose-v2 git curl jq rsync ca-certificates >/dev/null 2>&1
  systemctl enable --now docker >/dev/null 2>&1
  docker --version'

# Proxmox API token + control-plane configuration (preserved across re-runs)
LOG "Preparing Proxmox API token and configuration"
if [ ! -f /root/aie-secrets/control.env ] && pct exec "$CP_CTID" -- test -f /opt/aie/control/.env 2>/dev/null; then
  pct pull "$CP_CTID" /opt/aie/control/.env /root/aie-secrets/control.env
  chmod 600 /root/aie-secrets/control.env
fi

if [ -f /root/aie-secrets/control.env ]; then
  echo "  reusing existing configuration (secrets preserved)"
  ADMIN_PASSWORD="$(grep '^ADMIN_PASSWORD=' /root/aie-secrets/control.env | cut -d= -f2-)"
else
  ADMIN_PASSWORD="${ADMIN_PASSWORD:-aie-$(openssl rand -hex 6)}"
  JWT_SECRET="$(openssl rand -hex 32)"
  pveum user add opencode@pve --comment "AI employee control plane" 2>/dev/null || true
  pveum acl modify / --users opencode@pve --roles PVEAdmin 2>/dev/null || pveum aclmod / --users opencode@pve --roles PVEAdmin || true
  pveum user token remove opencode@pve provisioning 2>/dev/null || true
  PVE_TOKEN_SECRET="$(pveum user token add opencode@pve provisioning --privsep 0 --output-format json 2>/dev/null | python3 -c 'import sys,json;print(json.load(sys.stdin).get("value",""))' 2>/dev/null || true)"
  if [ -z "$PVE_TOKEN_SECRET" ]; then
    PVE_TOKEN_SECRET="$(pveum user token add opencode@pve provisioning --privsep 0 2>/dev/null | awk -F'│' '/value/{gsub(/^ +| +$/,"",$3);print $3}' | tail -1)"
  fi
  [ -n "$PVE_TOKEN_SECRET" ] || die "could not create Proxmox API token"
  cat >/root/aie-secrets/control.env <<EOF
ADMIN_PASSWORD=$ADMIN_PASSWORD
JWT_SECRET=$JWT_SECRET
PVE_TOKEN_ID=opencode@pve!provisioning
PVE_TOKEN_SECRET=$PVE_TOKEN_SECRET
PVE_NODE=$PVE_NODE
GOLDEN_CTID=$GOLDEN_CTID
WORKER_CT_BASE=$WORKER_CT_BASE
WORKER_IP_PREFIX=$(echo "$CP_INT_IP" | cut -d. -f1-3)
DASHBOARD_URL=$DASHBOARD_URL
ADMIN_EMAIL=admin@aie.local
CONTROL_CTID=$CP_CTID
BACKUP_ENABLED=1
BACKUP_STORAGE=local
EOF
  if [ -n "${GITHUB_TOKEN:-}" ]; then echo "GITHUB_TOKEN=$GITHUB_TOKEN" >>/root/aie-secrets/control.env; fi
  if [ -n "${GITHUB_OWNER:-}" ]; then echo "GITHUB_OWNER=$GITHUB_OWNER" >>/root/aie-secrets/control.env; fi
  chmod 600 /root/aie-secrets/control.env
fi

# Ensure the sandbox URL is configured (append if missing).
grep -q '^SANDBOX_URL=' /root/aie-secrets/control.env || echo "SANDBOX_URL=http://$SB_IP:7000" >>/root/aie-secrets/control.env

# ---------------------------------------------------------------- ship the app
LOG "Copying control plane + dashboard into CT $CP_CTID"
tar -cz --exclude=control/.env --exclude=node_modules --exclude=dist -C "$REPO" control dashboard | pct exec "$CP_CTID" -- bash -lc 'mkdir -p /opt/aie && tar -xz -C /opt/aie'
pct exec "$CP_CTID" -- bash -lc 'mkdir -p /opt/aie/keys && chmod 700 /opt/aie/keys'
pct push "$CP_CTID" "$SECRETS_DIR/id_ed25519" /opt/aie/keys/id_ed25519
pct exec "$CP_CTID" -- bash -lc 'chmod 600 /opt/aie/keys/id_ed25519'

LOG "Writing control-plane configuration"
pct push "$CP_CTID" /root/aie-secrets/control.env /opt/aie/control/.env
pct exec "$CP_CTID" -- bash -lc 'chmod 600 /opt/aie/control/.env'

LOG "Building and starting the control plane (this can take a few minutes)"
pct exec "$CP_CTID" -- bash -lc 'cd /opt/aie/control && docker compose up -d --build 2>&1 | tail -5'

# ---------------------------------------------------------------- golden worker image
LOG "Building the golden worker image (CT $GOLDEN_CTID)"
if pct status "$GOLDEN_CTID" >/dev/null 2>&1 && grep -q template "/etc/pve/lxc/$GOLDEN_CTID.conf" 2>/dev/null; then
  echo "  golden template already present"
else
  if pct status "$GOLDEN_CTID" >/dev/null 2>&1; then pct destroy "$GOLDEN_CTID" --purge || true; fi
  pct create "$GOLDEN_CTID" "$TEMPLATE" \
    --hostname golden-worker \
    --cores 2 --memory 2048 --swap 1024 \
    --rootfs "$STORAGE:8" \
    --net0 name=eth0,bridge="$INT_BRIDGE",ip=10.10.0.200/24,gw=$INT_HOST_IP \
    --nameserver 1.1.1.1 \
    --features nesting=1,keyctl=1,mount=nfs \
    --unprivileged 1 --onboot 0 \
    --ssh-public-keys "$SECRETS_DIR/id_ed25519.pub"
  pct start "$GOLDEN_CTID"
  for _ in $(seq 1 45); do pct exec "$GOLDEN_CTID" -- ip -4 addr show eth0 2>/dev/null | grep -q 10.10.0.200 && break; sleep 2; done
  pct exec "$GOLDEN_CTID" -- bash -lc '
    export DEBIAN_FRONTEND=noninteractive
    apt-get update -qq && apt-get install -y -qq nodejs npm git curl ca-certificates unzip jq nfs-common >/dev/null 2>&1
    curl -fsSL https://opencode.ai/install | bash
    ln -sf /root/.opencode/bin/opencode /usr/local/bin/opencode
    mkdir -p /opt/ai-employee /workspace /etc/ai-employee
    /usr/local/bin/opencode --version'
  pct push "$GOLDEN_CTID" "$REPO/worker/runtime.mjs" /opt/ai-employee/runtime.mjs
  pct push "$GOLDEN_CTID" "$REPO/worker/ai-employee.service" /etc/systemd/system/ai-employee.service
  pct exec "$GOLDEN_CTID" -- bash -lc 'chmod +x /opt/ai-employee/runtime.mjs; systemctl daemon-reload; systemctl enable ai-employee >/dev/null 2>&1'
  LOG "Smoke-testing OpenCode in the worker image"
  pct exec "$GOLDEN_CTID" -- bash -lc "cd /workspace && timeout 120 /usr/local/bin/opencode run --auto --model opencode/big-pickle 'Reply with exactly: GOLDEN_OK'" || WARN "smoke test failed (you can rebuild later)"
  pct exec "$GOLDEN_CTID" -- bash -lc 'systemctl stop ai-employee 2>/dev/null || true; rm -f /etc/ai-employee/identity.json; rm -rf /workspace/* /workspace/.git; truncate -s0 /var/log/ai-employee.log 2>/dev/null || true'
  pct stop "$GOLDEN_CTID"
  sleep 2
  pct template "$GOLDEN_CTID"
  pct set "$GOLDEN_CTID" -features nesting=1,keyctl=1,mount=nfs
fi

# ---------------------------------------------------------------- sandbox container
LOG "Building the project sandbox (CT $SB_CTID)"
SB_TEMPLATE_OK=0
if pct status "$SB_CTID" >/dev/null 2>&1; then
  echo "  sandbox CT $SB_CTID already exists — reusing"
  SB_TEMPLATE_OK=1
else
  pct create "$SB_CTID" "$TEMPLATE" \
    --hostname aie-sandbox \
    --cores 2 --memory 2048 --swap 512 \
    --rootfs "$STORAGE:12" \
    --net0 name=eth0,bridge="$INT_BRIDGE",ip=$SB_IP/24,gw=$INT_HOST_IP \
    --nameserver 1.1.1.1 \
    --features nesting=1,keyctl=1 \
    --unprivileged 1 --onboot 1 \
    --ssh-public-keys "$SECRETS_DIR/id_ed25519.pub"
fi
pct set "$SB_CTID" -mp0 /srv/aie-workspaces,mp=/srv/workspaces
pct start "$SB_CTID" 2>/dev/null || true
for _ in $(seq 1 45); do pct exec "$SB_CTID" -- ip -4 addr show eth0 2>/dev/null | grep -q "$SB_IP" && break; sleep 2; done
pct exec "$SB_CTID" -- bash -lc '
  export DEBIAN_FRONTEND=noninteractive
  apt-get update -qq
  apt-get install -y -qq nodejs npm git curl ca-certificates python3 python3-pip python3-venv build-essential unzip jq >/dev/null 2>&1
  node -v; python3 --version'
pct exec "$SB_CTID" -- bash -lc 'mkdir -p /opt/ai-sandbox /srv/workspaces'
pct push "$SB_CTID" "$REPO/worker/sandbox.mjs" /opt/ai-sandbox/sandbox.mjs
pct push "$SB_CTID" "$REPO/worker/aie-sandbox.service" /etc/systemd/system/aie-sandbox.service
pct exec "$SB_CTID" -- bash -lc 'systemctl daemon-reload; systemctl enable --now aie-sandbox >/dev/null 2>&1; sleep 2; systemctl is-active aie-sandbox; curl -s http://127.0.0.1:7000/health'

# ---------------------------------------------------------------- wait + verify
LOG "Waiting for the control-plane API"
for _ in $(seq 1 60); do
  if curl -fsS --max-time 5 "http://$CP_LAN_IP:4000/health" >/dev/null 2>&1; then break; fi
  sleep 3
done
if curl -fsS --max-time 5 "http://$CP_LAN_IP:4000/health" >/dev/null 2>&1; then
  curl -fsS "http://$CP_LAN_IP:4000/api/auth/oidc/config" >/dev/null 2>&1 || true
  log_summary
else
  WARN "API not reachable yet. Check: pct exec $CP_CTID -- docker logs aie-control-api-1"
  log_summary
fi
