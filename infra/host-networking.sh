#!/usr/bin/env bash
# Configure the internal worker network (vmbr1) with NAT on a Proxmox host.
# Idempotent. Run as root ON the Proxmox host.
set -euo pipefail

IFACES=/etc/network/interfaces
MARK="# BEGIN ai-employees vmbr1"

if grep -qF "$MARK" "$IFACES"; then
  echo "vmbr1 config already present"
else
  cp -a "$IFACES" "${IFACES}.bak.$(date +%s)"
  cat >> "$IFACES" <<'EOF'

# BEGIN ai-employees vmbr1
auto vmbr1
iface vmbr1 inet static
	address 10.10.0.1/24
	bridge-ports none
	bridge-stp off
	bridge-fd 0
	post-up   sysctl -w net.ipv4.ip_forward=1
	post-up   iptables -t nat -C POSTROUTING -s 10.10.0.0/24 -o vmbr0 -j MASQUERADE 2>/dev/null || iptables -t nat -A POSTROUTING -s 10.10.0.0/24 -o vmbr0 -j MASQUERADE
	post-up   iptables -C FORWARD -i vmbr1 -o vmbr0 -j ACCEPT 2>/dev/null || iptables -A FORWARD -i vmbr1 -o vmbr0 -j ACCEPT
	post-up   iptables -C FORWARD -i vmbr0 -o vmbr1 -m state --state RELATED,ESTABLISHED -j ACCEPT 2>/dev/null || iptables -A FORWARD -i vmbr0 -o vmbr1 -m state --state RELATED,ESTABLISHED -j ACCEPT
	post-down iptables -t nat -D POSTROUTING -s 10.10.0.0/24 -o vmbr0 -j MASQUERADE || true
	post-down iptables -D FORWARD -i vmbr1 -o vmbr0 -j ACCEPT || true
	post-down iptables -D FORWARD -i vmbr0 -o vmbr1 -m state --state RELATED,ESTABLISHED -j ACCEPT || true
# END ai-employees vmbr1
EOF
fi

echo "net.ipv4.ip_forward=1" > /etc/sysctl.d/99-ai-employees.conf
sysctl -p /etc/sysctl.d/99-ai-employees.conf >/dev/null

ifreload -a
echo "--- vmbr1 ---"
ip -br a show vmbr1
echo "--- forwarding ---"
sysctl -n net.ipv4.ip_forward
echo "--- nat rule ---"
iptables -t nat -S POSTROUTING | grep 10.10.0.0/24 || true
