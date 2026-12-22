#!/bin/bash
# Puts the server ahead of the employees' sessions, on the running machine; nobody's session is stopped.
#   sudo scripts/server-priority/install.sh <the user the office runs as> [the disk under it, e.g. /dev/sda]
# Undo: systemctl disable --now agents-fence; the limits end with `systemctl set-property agents.slice CPUQuota= MemoryHigh=infinity MemoryMax=infinity`.
set -euo pipefail
cd "$(dirname "$0")"
id -u "$1" >/dev/null
# (Lines LEAVE=<other groups with limits of their own> and TMUX=<path> in that file stay.)
{ echo "USER=$1"; grep -E '^(LEAVE|TMUX)=' /etc/default/agents-fence 2>/dev/null || true; } > /etc/default/agents-fence.new
mv /etc/default/agents-fence.new /etc/default/agents-fence
install -m 755 agents-fence /usr/local/sbin/agents-fence
install -m 644 agents.slice agents-fence.service /etc/systemd/system/
systemctl daemon-reload
systemctl start agents.slice
# The sites and databases, and the office itself, before the employees: for processors and for memory.
systemctl set-property system.slice CPUWeight=200 MemoryLow=16G
systemctl set-property user.slice CPUWeight=200 MemoryLow=4G
if [ -n "${2:-}" ]; then
  systemctl set-property agents.slice "IOReadBandwidthMax=$2 350M" "IOWriteBandwidthMax=$2 150M" "IOReadIOPSMax=$2 40000" "IOWriteIOPSMax=$2 15000"
fi
systemctl daemon-reload
systemctl enable --now agents-fence.service
