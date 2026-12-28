#!/usr/bin/env bash
set -euo pipefail

DEPLOY_DIR="${DEPLOY_DIR:-$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)}"
REGISTRY="${REGISTRY:-ghcr.io}"
IMAGE_REPO="${IMAGE_REPO:-chipi-chapa-corp/housik}"
IMAGE_TAG="${IMAGE_TAG:-main}"
LOCAL_IMAGE="${LOCAL_IMAGE:-localhost/housik:production}"
ROLLBACK_IMAGE="${ROLLBACK_IMAGE:-localhost/housik:rollback}"
COMPOSE_FILE="${COMPOSE_FILE:-compose.production.yml}"
CONTAINER="${CONTAINER:-housik-app}"
APP_URL="${APP_URL:-http://127.0.0.1:4827/}"
POLL_SECONDS="${POLL_SECONDS:-10}"
ERROR_BACKOFF_SECONDS="${ERROR_BACKOFF_SECONDS:-20}"
SUPERSEDE_CHECK_SECONDS="${SUPERSEDE_CHECK_SECONDS:-5}"
HEALTH_TIMEOUT_SECONDS="${HEALTH_TIMEOUT_SECONDS:-60}"
STABILITY_SECONDS="${STABILITY_SECONDS:-5}"
AUTH_FILE="${AUTH_FILE:-}"
MAX_SUPERSEDES="${MAX_SUPERSEDES:-10}"

cd "$DEPLOY_DIR"

if [[ "${1:-}" != "--once" ]]; then
  while ((SECONDS < 3000)); do
    if "$0" --once; then
      sleep "$POLL_SECONDS"
    else
      sleep "$ERROR_BACKOFF_SECONDS"
    fi
  done
  exit 0
fi

exec 9>.deploy.lock
flock -n 9 || {
  echo "[auto-deploy] another deploy is running"
  exit 0
}

podman() { command podman "$@" 9>&-; }
podman_compose() { command podman-compose "$@" 9>&-; }

log() { echo "[auto-deploy] $*"; }
read_file() { cat "$1" 2>/dev/null || true; }
write_file() {
  printf '%s\n' "$2" >"$1.tmp"
  mv "$1.tmp" "$1"
}

registry_basic_auth() {
  local candidates=()
  if [[ -n "$AUTH_FILE" ]]; then
    candidates+=("$AUTH_FILE")
  else
    [[ -n "${XDG_RUNTIME_DIR:-}" ]] && candidates+=("$XDG_RUNTIME_DIR/containers/auth.json")
    candidates+=("${XDG_CONFIG_HOME:-$HOME/.config}/containers/auth.json")
  fi
  local file auth
  for file in "${candidates[@]}"; do
    [[ -r "$file" ]] || continue
    auth=$(jq -r --arg reg "$REGISTRY" '.auths[$reg].auth // empty' "$file" 2>/dev/null || true)
    if [[ -n "$auth" ]]; then
      printf '%s' "$auth"
      return 0
    fi
  done
}

fetch_remote_digest() {
  local basic_auth token digest
  local token_args=(-fsS --max-time 10)
  basic_auth=$(registry_basic_auth)
  if [[ -n "$basic_auth" ]]; then
    token_args+=(-H "Authorization: Basic $basic_auth")
  fi

  token=$(curl "${token_args[@]}" \
    "https://${REGISTRY}/token?service=${REGISTRY}&scope=repository:${IMAGE_REPO}:pull" \
    | jq -r '.token // empty')
  [[ -n "$token" ]] || return 1

  digest=$(curl -fsSI --max-time 10 \
    -H "Authorization: Bearer $token" \
    -H "Accept: application/vnd.oci.image.index.v1+json, application/vnd.oci.image.manifest.v1+json, application/vnd.docker.distribution.manifest.list.v2+json, application/vnd.docker.distribution.manifest.v2+json" \
    "https://${REGISTRY}/v2/${IMAGE_REPO}/manifests/${IMAGE_TAG}" \
    | awk 'BEGIN{IGNORECASE=1} /^docker-content-digest:/ {gsub(/\r/, "", $2); print $2; exit}')

  [[ "$digest" =~ ^sha256:[0-9a-f]{64}$ ]] || return 1
  printf '%s' "$digest"
}

pull_with_supersede() {
  local target_digest="$1"
  local ref="${REGISTRY}/${IMAGE_REPO}@${target_digest}"
  local pull_pid next_check newer

  NEXT_DIGEST=""
  log "pulling $ref"
  command podman pull -q "$ref" >/dev/null 9>&- &
  pull_pid=$!

  next_check=$((SECONDS + SUPERSEDE_CHECK_SECONDS))
  while kill -0 "$pull_pid" 2>/dev/null; do
    if ((SECONDS >= next_check)); then
      next_check=$((SECONDS + SUPERSEDE_CHECK_SECONDS))
      newer=$(fetch_remote_digest 2>/dev/null || true)
      if [[ -n "$newer" && "$newer" != "$target_digest" ]]; then
        log "superseded by $newer during pull; aborting $target_digest"
        kill "$pull_pid" 2>/dev/null || true
        wait "$pull_pid" 2>/dev/null || true
        NEXT_DIGEST="$newer"
        return 2
      fi
    fi
    sleep 0.2
  done

  wait "$pull_pid" || return 1

  newer=$(fetch_remote_digest 2>/dev/null || true)
  if [[ -n "$newer" && "$newer" != "$target_digest" ]]; then
    log "superseded by $newer before restart; skipping $target_digest"
    NEXT_DIGEST="$newer"
    return 2
  fi
  return 0
}

started_at() { podman inspect -f '{{.State.StartedAt}}' "$CONTAINER"; }

wait_healthy() {
  local deadline=$((SECONDS + HEALTH_TIMEOUT_SECONDS))
  while ((SECONDS <= deadline)); do
    if curl -fsS --max-time 2 -o /dev/null "$APP_URL" 2>/dev/null; then
      return 0
    fi
    if [[ "$(podman inspect -f '{{.State.Running}}' "$CONTAINER" 2>/dev/null || echo false)" != true ]]; then
      log "$CONTAINER exited"
      return 1
    fi
    sleep 0.2
  done
  log "no healthy answer from $APP_URL"
  return 1
}

wait_stable() {
  local started
  wait_healthy || return 1
  started=$(started_at)
  sleep "$STABILITY_SECONDS"
  wait_healthy || return 1
  if [[ "$(started_at)" != "$started" ]]; then
    log "$CONTAINER restarted during stability check"
    return 1
  fi
}

restart_container() {
  podman_compose -f "$COMPOSE_FILE" up -d --no-build --force-recreate
}

sync_git_revision() {
  local revision="$1"
  local current_head="$2"
  [[ "$revision" =~ ^[0-9a-f]{40}$ ]] || return 0
  [[ "$revision" != "$current_head" ]] || return 0
  if ! git cat-file -e "${revision}^{commit}" 2>/dev/null; then
    git fetch -q origin "$revision" 2>/dev/null || git fetch -q origin main
  fi
  git reset -q --keep "$revision"
}

prune_old_images() {
  local keep_current keep_rollback img
  keep_current=$(podman image inspect -f '{{.Id}}' "$LOCAL_IMAGE" 2>/dev/null || true)
  keep_rollback=$(podman image inspect -f '{{.Id}}' "$ROLLBACK_IMAGE" 2>/dev/null || true)

  while IFS= read -r img; do
    [[ -n "$img" ]] || continue
    [[ "$img" != "$keep_current" && "$img" != "$keep_rollback" ]] || continue
    podman rmi "$img" >/dev/null 2>&1 || true
  done < <(podman images --no-trunc --filter "reference=${REGISTRY}/${IMAGE_REPO}" --format '{{.ID}}' 2>/dev/null | sort -u)
}

deploy_digest() {
  local target_digest="$1"
  local ref="${REGISTRY}/${IMAGE_REPO}@${target_digest}"
  local previous_head revision had_rollback=0

  previous_head=$(git rev-parse HEAD)
  if podman image exists "$LOCAL_IMAGE"; then
    podman tag "$LOCAL_IMAGE" "$ROLLBACK_IMAGE"
    had_rollback=1
  fi

  revision=$(podman image inspect --format '{{index .Config.Labels "org.opencontainers.image.revision"}}' "$ref" 2>/dev/null || true)
  if [[ -n "$revision" ]]; then
    sync_git_revision "$revision" "$previous_head"
  fi

  podman tag "$ref" "$LOCAL_IMAGE"
  if restart_container && wait_stable; then
    write_file .deploy-digest "$target_digest"
    rm -f .deploy-failed
    prune_old_images
    log "deployed $target_digest${revision:+ ($revision)}"
    return 0
  fi

  log "deploy of $target_digest failed; recent container logs:"
  podman logs --tail 50 "$CONTAINER" 2>&1 || true

  if [[ "$(git rev-parse HEAD)" != "$previous_head" ]]; then
    git reset -q --keep "$previous_head" || true
  fi
  if ((had_rollback)); then
    log "rolling back to $ROLLBACK_IMAGE"
    podman tag "$ROLLBACK_IMAGE" "$LOCAL_IMAGE"
    if restart_container && wait_stable; then
      log "rolled back successfully"
    else
      log "ROLLBACK FAILED"
    fi
  fi

  write_file .deploy-failed "$target_digest"
  return 1
}

target_digest=$(fetch_remote_digest) || {
  log "failed to query ${REGISTRY}/${IMAGE_REPO}:${IMAGE_TAG}"
  exit 1
}

attempts=0
while ((attempts < MAX_SUPERSEDES)); do
  attempts=$((attempts + 1))

  if [[ "$target_digest" == "$(read_file .deploy-digest)" ]]; then
    exit 0
  fi
  if [[ "$target_digest" == "$(read_file .deploy-failed)" ]]; then
    exit 0
  fi

  pull_rc=0
  pull_with_supersede "$target_digest" || pull_rc=$?
  if ((pull_rc == 2)); then
    target_digest="$NEXT_DIGEST"
    continue
  elif ((pull_rc != 0)); then
    log "pull failed for $target_digest"
    exit 1
  fi

  deploy_digest "$target_digest"

  newer=$(fetch_remote_digest 2>/dev/null || true)
  if [[ -n "$newer" && "$newer" != "$target_digest" ]]; then
    log "new digest $newer published during deploy; deploying latest"
    target_digest="$newer"
    continue
  fi
  exit 0
done

log "reached max supersede iterations ($MAX_SUPERSEDES); will resume next cycle"
