#!/usr/bin/env bash
# Create the control-plane LXC (CT 200) on the Proxmox host.
# Idempotent: skips creation if the CT already exists.
set -euo pipefail
INFRA_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=lib.sh
source "${INFRA_DIR}/lib.sh"

TEMPLATE="local:vztmpl/ubuntu-24.04-standard_24.04-2_amd64.tar.zst"
PUBKEY="$(cat "${INFRA_DIR}/keys/id_ed25519.pub")"

if pve "pct status ${CT_CP} >/dev/null 2>&1"; then
  echo "CT ${CT_CP} already exists"
else
  echo "creating CT ${CT_CP} (control plane)..."
  pve "pct create ${CT_CP} ${TEMPLATE} \
    --hostname cp-core \
    --cores 4 --memory 8192 --swap 2048 \
    --rootfs local-lvm:48 \
    --net0 name=eth0,bridge=${LAN_BRIDGE},ip=${CP_LAN_IP},gw=${LAN_GW} \
    --net1 name=eth1,bridge=${INT_BRIDGE},ip=${CP_INT_IP} \
    --nameserver ${LAN_GW} \
    --features nesting=1,keyctl=1 \
    --unprivileged 1 --onboot 1 \
    --ssh-public-keys /dev/stdin" <<< "${PUBKEY}"
fi

echo "starting CT ${CT_CP}..."
pve "pct start ${CT_CP} 2>/dev/null || true"
wait_for_ct "${CT_CP}"

echo "--- waiting for network inside CT ---"
for i in $(seq 1 30); do
  if pve "pct exec ${CT_CP} -- ip -4 addr show eth0 | grep -q '192.168.0.60'"; then break; fi
  sleep 2
done
pve "pct exec ${CT_CP} -- ip -br a"
echo "--- connectivity ---"
pve "pct exec ${CT_CP} -- ping -c1 -W2 ${INT_HOST_IP} >/dev/null && echo vmbr1-ok || echo vmbr1-FAIL"
pve "pct exec ${CT_CP} -- ping -c1 -W2 ${LAN_GW} >/dev/null && echo lan-ok || echo lan-FAIL"
pve "pct exec ${CT_CP} -- ping -c1 -W2 1.1.1.1 >/dev/null && echo internet-ok || echo internet-FAIL"
