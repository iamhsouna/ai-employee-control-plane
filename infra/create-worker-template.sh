#!/usr/bin/env bash
# Build the golden worker LXC (CT 210): Ubuntu 24.04 + Node + OpenCode + employee runtime.
# Runs ON the Proxmox host. Expects /root/aie-worker/{runtime.mjs,ai-employee.service,id_ed25519.pub}.
set -euo pipefail

CTID=210
TEMPLATE="local:vztmpl/ubuntu-24.04-standard_24.04-2_amd64.tar.zst"
PUBKEY="$(cat /root/aie-worker/id_ed25519.pub)"

run() { pct exec "$CTID" -- bash -lc "$1"; }

if pct status "$CTID" >/dev/null 2>&1; then
  echo "CT ${CTID} already exists; reusing"
else
  echo "creating golden CT ${CTID}..."
  pct create "$CTID" "$TEMPLATE" \
    --hostname golden-worker \
    --cores 2 --memory 2048 --swap 1024 \
    --rootfs local-lvm:8 \
    --net0 name=eth0,bridge=vmbr1,ip=10.10.0.200/24,gw=10.10.0.1 \
    --nameserver 1.1.1.1 \
    --features nesting=1,keyctl=1 \
    --unprivileged 1 --onboot 0 \
    --ssh-public-keys /dev/stdin <<< "$PUBKEY"
fi

pct start "$CTID" 2>/dev/null || true
echo "waiting for network..."
for _ in $(seq 1 45); do
  if run "ip -4 addr show eth0 | grep -q 10.10.0.200" 2>/dev/null; then break; fi
  sleep 2
done
run "ip -br a | grep eth0"

echo "installing base packages + node..."
run "export DEBIAN_FRONTEND=noninteractive; apt-get update -qq && apt-get install -y -qq nodejs npm git curl ca-certificates unzip jq nfs-common >/dev/null 2>&1; node -v; npm -v"

echo "installing OpenCode..."
run "curl -fsSL https://opencode.ai/install | bash; ln -sf /root/.opencode/bin/opencode /usr/local/bin/opencode; /usr/local/bin/opencode --version"

echo "installing employee runtime..."
run "mkdir -p /opt/ai-employee /workspace /etc/ai-employee"
pct push "$CTID" /root/aie-worker/runtime.mjs /opt/ai-employee/runtime.mjs
pct push "$CTID" /root/aie-worker/ai-employee.service /etc/systemd/system/ai-employee.service
run "systemctl daemon-reload; systemctl enable ai-employee >/dev/null 2>&1; chmod +x /opt/ai-employee/runtime.mjs"

echo "smoke test: OpenCode free model..."
run "cd /workspace && timeout 120 /usr/local/bin/opencode run --auto --model opencode/big-pickle 'Reply with exactly: GOLDEN_OK'" || echo "(smoke test failed—will investigate)"

echo "cleaning and converting to template..."
run "rm -f /etc/ai-employee/identity.json; rm -rf /workspace/.git; systemctl stop ai-employee 2>/dev/null || true; truncate -s0 /var/log/ai-employee.log 2>/dev/null || true"
pct stop "$CTID"
sleep 2
pct template "$CTID"
echo "golden template ready: CT ${CTID}"
pct config "$CTID" | head -20
