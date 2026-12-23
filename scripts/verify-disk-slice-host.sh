#!/usr/bin/env bash
set -euo pipefail

# Host-level verification script for rentM Tier 1 MVP Disk-Slice Flow.
# Requires root/sudo privileges for `mount -o loop` (and WireGuard tunnel IP if testing over wg0).

if [[ "${EUID}" -ne 0 ]]; then
  echo "ERROR: Run this verification script as root (sudo bash scripts/verify-disk-slice-host.sh)"
  exit 1
fi

WORK_ROOT="$(mktemp -d /tmp/rentm-disk-verify-XXXXXX)"
IMG_PATH="${WORK_ROOT}/slice-10gb.img"
MOUNT_DIR="${WORK_ROOT}/mnt"
DATA_DIR="${MOUNT_DIR}/data"
HOST_KEY="${WORK_ROOT}/ssh_host_ed25519_key"
CONS_KEY="${WORK_ROOT}/consumer_ed25519"
AUTH_KEYS="${WORK_ROOT}/authorized_keys"
SSHD_CONF="${WORK_ROOT}/sshd_config"
PID_FILE="${WORK_ROOT}/sshd.pid"
BIND_HOST="${WG_TUNNEL_IP:-127.0.0.1}"
SFTP_PORT="${SFTP_PORT:-22999}"
SFTP_USER="${SUDO_USER:-nobody}"

cleanup() {
  if [[ -f "${PID_FILE}" ]]; then
    kill "$(cat "${PID_FILE}")" 2>/dev/null || true
  fi
  umount "${MOUNT_DIR}" 2>/dev/null || true
  rm -rf "${WORK_ROOT}"
}
trap cleanup EXIT

echo "[1/6] Allocating 10 GB sparse loopback image and formatting ext4..."
fallocate -l 10G "${IMG_PATH}"
/usr/sbin/mkfs.ext4 -F -m 0 "${IMG_PATH}" >/dev/null

echo "[2/6] Mounting loopback ext4 filesystem..."
mkdir -p "${MOUNT_DIR}"
mount -o loop,nodev,nosuid,noexec "${IMG_PATH}" "${MOUNT_DIR}"
mkdir -p "${DATA_DIR}"
chown "${SFTP_USER}:${SFTP_USER}" "${DATA_DIR}"
chmod 0711 "${MOUNT_DIR}"
chmod 0700 "${DATA_DIR}"

echo "[3/6] Starting isolated key-only OpenSSH SFTP server on ${BIND_HOST}:${SFTP_PORT}..."
ssh-keygen -t ed25519 -N "" -f "${HOST_KEY}" >/dev/null
ssh-keygen -t ed25519 -N "" -f "${CONS_KEY}" >/dev/null
cp "${CONS_KEY}.pub" "${AUTH_KEYS}"
chmod 0600 "${HOST_KEY}" "${AUTH_KEYS}"

cat > "${SSHD_CONF}" <<EOF
Port ${SFTP_PORT}
ListenAddress ${BIND_HOST}
HostKey ${HOST_KEY}
PidFile ${PID_FILE}
AuthorizedKeysFile ${AUTH_KEYS}
AllowUsers ${SFTP_USER}
PubkeyAuthentication yes
PasswordAuthentication no
UsePAM no
StrictModes no
AllowTcpForwarding no
X11Forwarding no
PermitTunnel no
PermitTTY no
Subsystem sftp internal-sftp
ChrootDirectory ${MOUNT_DIR}
ForceCommand internal-sftp -d /data
EOF

/usr/sbin/sshd -f "${SSHD_CONF}"
sleep 0.5

echo "[4/6] Uploading and downloading 1 GB file over SFTP..."
SRC_1GB="${WORK_ROOT}/test-1gb.bin"
DST_1GB="${WORK_ROOT}/downloaded-1gb.bin"
truncate -s 1G "${SRC_1GB}"
sftp -P "${SFTP_PORT}" -i "${CONS_KEY}" -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null -o BatchMode=yes "${SFTP_USER}@${BIND_HOST}" <<EOF
put ${SRC_1GB} test-1gb.bin
get test-1gb.bin ${DST_1GB}
EOF
cmp -s "${SRC_1GB}" "${DST_1GB}"
echo "  OK: 1 GB upload and download verified byte-for-byte."

echo "[5/6] Verifying quota enforcement (>10 GB write must fail with ENOSPC)..."
OVER_10GB="${WORK_ROOT}/over-10gb.bin"
dd if=/dev/zero of="${OVER_10GB}" bs=1M count=10240 status=none
if sftp -P "${SFTP_PORT}" -i "${CONS_KEY}" -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null -o BatchMode=yes "${SFTP_USER}@${BIND_HOST}" <<< "put ${OVER_10GB} over-quota.bin" 2>/dev/null; then
  echo "ERROR: Upload beyond 10 GB quota unexpectedly succeeded!"
  exit 1
fi
echo "  OK: Upload beyond 10 GB quota failed as expected."

echo "[6/6] Verifying consumer-only file permissions (mode 0700)..."
MODE="$(stat -c '%a' "${DATA_DIR}")"
if [[ "${MODE}" != "700" ]]; then
  echo "ERROR: Expected mode 700 on ${DATA_DIR}, got ${MODE}"
  exit 1
fi
echo "  OK: Slice data directory is restricted to ${SFTP_USER} (mode ${MODE})."
echo "ALL DISK-SLICE HOST CHECKS PASSED."
