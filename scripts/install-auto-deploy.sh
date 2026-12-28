#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."
APP_DIR="$PWD"
UNIT_DIR="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user"
UNIT="housik-deploy"

if [[ "${1:-}" == "--uninstall" ]]; then
  systemctl --user disable --now "$UNIT.service" 2>/dev/null || true
  rm -f "$UNIT_DIR/$UNIT.service"
  systemctl --user daemon-reload
  echo "Auto-deploy removed. Housik keeps running."
  exit 0
fi

fail() {
  echo "Cannot install: $*" >&2
  exit 1
}

for tool in podman podman-compose git curl jq zstd flock systemctl; do
  command -v "$tool" >/dev/null || fail "$tool is missing"
done
[[ -f .env ]] || fail "$APP_DIR/.env is missing"
[[ "$(git branch --show-current)" == main ]] || fail "$APP_DIR is not on branch main"
git diff --quiet HEAD || fail "$APP_DIR has uncommitted changes, see 'git status'"
if [[ "$(loginctl show-user "$USER" -p Linger --value)" != yes ]]; then
  loginctl enable-linger "$USER" || fail "run 'sudo loginctl enable-linger $USER' and repeat"
fi

mkdir -p "$UNIT_DIR"
cat >"$UNIT_DIR/$UNIT.service" <<UNIT_FILE
[Unit]
Description=Auto-deploy Housik from GitHub Releases on push to main
After=network-online.target

[Service]
WorkingDirectory=$APP_DIR
ExecStart=$APP_DIR/scripts/auto-deploy.sh
Environment="PATH=$PATH"
KillMode=process
Restart=always
RestartSec=5

[Install]
WantedBy=default.target
UNIT_FILE

systemctl --user daemon-reload
./scripts/auto-deploy.sh --once
systemctl --user enable --now "$UNIT.service"
echo "Auto-deploy is on. Log: journalctl --user -u $UNIT -f"
echo "Turn off: ./scripts/install-auto-deploy.sh --uninstall"
