#!/usr/bin/env bash
# Shared SSH helpers for talking to the Proxmox host.
set -euo pipefail

INFRA_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=pve.conf
source "${INFRA_DIR}/pve.conf"

SSH_OPTS=(-o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null -o LogLevel=ERROR -o ConnectTimeout=15)

pve() {
  : "${PVE_PASS:?Set PVE_PASS in the environment before running this script}"
  sshpass -p "${PVE_PASS}" ssh "${SSH_OPTS[@]}" "${PVE_USER}@${PVE_HOST}" "$@"
}

pve_script() {
  # Pipe a local script to the host and run it with bash -s
  : "${PVE_PASS:?Set PVE_PASS in the environment before running this script}"
  sshpass -p "${PVE_PASS}" ssh "${SSH_OPTS[@]}" "${PVE_USER}@${PVE_HOST}" 'bash -s'
}

wait_for_ct() {
  local ctid="$1" tries="${2:-60}"
  for _ in $(seq 1 "$tries"); do
    if pve "pct status ${ctid} 2>/dev/null | grep -q running"; then return 0; fi
    sleep 2
  done
  echo "timeout waiting for CT ${ctid}" >&2
  return 1
}
