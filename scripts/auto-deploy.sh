#!/usr/bin/env bash
set -euo pipefail

DEPLOY_DIR="${DEPLOY_DIR:-$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)}"
RELEASE_BASE_URL="${RELEASE_BASE_URL:-https://github.com/Chipi-Chapa-Corp/housik/releases/download/deploy-main}"
LOCAL_IMAGE="${LOCAL_IMAGE:-localhost/housik:production}"
ROLLBACK_IMAGE="${ROLLBACK_IMAGE:-localhost/housik:rollback}"
BASE_IMAGE="${BASE_IMAGE:-localhost/housik-base}"
COMPOSE_FILE="${COMPOSE_FILE:-compose.production.yml}"
CONTAINER="${CONTAINER:-housik-app}"
APP_URL="${APP_URL:-http://127.0.0.1:4827/}"
POLL_SECONDS="${POLL_SECONDS:-5}"
ERROR_BACKOFF_SECONDS="${ERROR_BACKOFF_SECONDS:-20}"
SUPERSEDE_CHECK_SECONDS="${SUPERSEDE_CHECK_SECONDS:-5}"
HEALTH_TIMEOUT_SECONDS="${HEALTH_TIMEOUT_SECONDS:-60}"
STABILITY_SECONDS="${STABILITY_SECONDS:-5}"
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

WORK_DIR=$(mktemp -d)
cleanup() { rm -rf "$WORK_DIR"; }
trap cleanup EXIT

fetch_manifest() {
  local body sha asset sha256 base_key base_asset base_sha256
  body=$(curl -fsSL --max-time 15 -H "Cache-Control: no-cache" "${RELEASE_BASE_URL}/release.json") || return 1
  sha=$(jq -r '.sha // empty' <<<"$body")
  asset=$(jq -r '.asset // empty' <<<"$body")
  sha256=$(jq -r '.sha256 // empty' <<<"$body")
  base_key=$(jq -r '.base.key // empty' <<<"$body")
  base_asset=$(jq -r '.base.asset // empty' <<<"$body")
  base_sha256=$(jq -r '.base.sha256 // empty' <<<"$body")

  [[ "$sha" =~ ^[0-9a-f]{40}$ ]] || return 1
  [[ "$sha256" =~ ^[0-9a-f]{64}$ ]] || return 1
  [[ "$asset" =~ ^[A-Za-z0-9._-]+$ ]] || return 1
  if [[ -n "$base_key" ]]; then
    [[ "$base_key" =~ ^[0-9a-f]{64}$ ]] || return 1
    [[ "$base_asset" =~ ^[A-Za-z0-9._-]+$ ]] || return 1
    [[ "$base_sha256" =~ ^[0-9a-f]{64}$ ]] || return 1
  fi

  printf '%s\t%s\t%s\t%s\t%s\t%s\n' \
    "$sha" "$asset" "$sha256" "$base_key" "$base_asset" "$base_sha256"
}

download_with_supersede() {
  local target_sha="$1"
  local asset="$2"
  local expected_sha256="$3"
  local archive="$WORK_DIR/${asset}"
  local dl_pid next_check newer_manifest newer_sha actual_sha256

  NEXT_MANIFEST=""
  DOWNLOADED_ARCHIVE=""
  rm -f "$archive"

  log "downloading $asset"
  command curl -fsSL --max-time 600 -o "$archive" "${RELEASE_BASE_URL}/${asset}" 9>&- &
  dl_pid=$!

  next_check=$((SECONDS + SUPERSEDE_CHECK_SECONDS))
  while kill -0 "$dl_pid" 2>/dev/null; do
    if ((SECONDS >= next_check)); then
      next_check=$((SECONDS + SUPERSEDE_CHECK_SECONDS))
      newer_manifest=$(fetch_manifest 2>/dev/null || true)
      newer_sha="${newer_manifest%%$'\t'*}"
      if [[ -n "$newer_sha" && "$newer_sha" != "$target_sha" ]]; then
        log "superseded by $newer_sha during download; aborting $target_sha"
        kill "$dl_pid" 2>/dev/null || true
        wait "$dl_pid" 2>/dev/null || true
        rm -f "$archive"
        NEXT_MANIFEST="$newer_manifest"
        return 2
      fi
    fi
    sleep 0.2
  done

  wait "$dl_pid" || {
    rm -f "$archive"
    return 1
  }

  actual_sha256=$(sha256sum "$archive" | awk '{print $1}')
  if [[ "$actual_sha256" != "$expected_sha256" ]]; then
    log "checksum mismatch for $asset (expected $expected_sha256, got $actual_sha256)"
    rm -f "$archive"
    return 1
  fi

  newer_manifest=$(fetch_manifest 2>/dev/null || true)
  newer_sha="${newer_manifest%%$'\t'*}"
  if [[ -n "$newer_sha" && "$newer_sha" != "$target_sha" ]]; then
    log "superseded by $newer_sha before restart; skipping $target_sha"
    rm -f "$archive"
    NEXT_MANIFEST="$newer_manifest"
    return 2
  fi

  DOWNLOADED_ARCHIVE="$archive"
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
  [[ "$revision" != "$current_head" ]] || return 0
  if ! git cat-file -e "${revision}^{commit}" 2>/dev/null; then
    git fetch -q origin "$revision" 2>/dev/null || git fetch -q origin main
  fi
  git reset -q --keep "$revision"
}

# Downloads what the release needs. The base image (Node, ffmpeg and
# node_modules) is large but rarely changes, so it is skipped when present.
# Without a base, the asset is a whole image. Releases were like that before, so
# this keeps a revert to them deployable.
download_release() {
  local target_sha="$1" asset="$2" sha256="$3"
  local base_key="$4" base_asset="$5" base_sha256="$6"

  if [[ -n "$base_key" ]] && ! podman image exists "$BASE_IMAGE:$base_key"; then
    download_with_supersede "$target_sha" "$base_asset" "$base_sha256" || return $?
    zstd -dc "$DOWNLOADED_ARCHIVE" | podman load >/dev/null || return 1
    rm -f "$DOWNLOADED_ARCHIVE"
  fi
  download_with_supersede "$target_sha" "$asset" "$sha256"
}

build_image() {
  local revision="$1" base_key="$2" archive="$3"
  local context="$WORK_DIR/context"
  if [[ -z "$base_key" ]]; then
    zstd -dc "$archive" | podman load >/dev/null
    rm -f "$archive"
    return 0
  fi
  rm -rf "$context"
  mkdir "$context"
  tar -C "$context" --use-compress-program=zstd -xf "$archive"
  rm -f "$archive"
  cat >"$context/Containerfile" <<CONTAINERFILE
FROM $BASE_IMAGE:$base_key
COPY --chown=node:node build ./build
LABEL org.opencontainers.image.revision=$revision
CONTAINERFILE
  podman build -q --pull=never --layers=false --format docker \
    -t "$LOCAL_IMAGE" -f "$context/Containerfile" "$context" >/dev/null
}

remove_old_bases() {
  local current="$BASE_IMAGE:$1" image
  [[ -n "$1" ]] || return 0
  while read -r image; do
    [[ "$image" == "$current" ]] || podman rmi "$image" >/dev/null 2>&1 || true
  done < <(podman images --filter "reference=$BASE_IMAGE" --format '{{.Repository}}:{{.Tag}}')
}

remove_old_rollback() {
  local old_id="$1"
  [[ -n "$old_id" ]] || return 0
  local current_id rollback_id
  current_id=$(podman image inspect -f '{{.Id}}' "$LOCAL_IMAGE" 2>/dev/null || true)
  rollback_id=$(podman image inspect -f '{{.Id}}' "$ROLLBACK_IMAGE" 2>/dev/null || true)
  [[ "$old_id" != "$current_id" && "$old_id" != "$rollback_id" ]] || return 0
  podman rmi "$old_id" >/dev/null 2>&1 || true
}

deploy_release() {
  local target_sha="$1"
  local archive="$2"
  local base_key="$3"
  local previous_head old_rollback_id had_rollback=0

  previous_head=$(git rev-parse HEAD)
  old_rollback_id=$(podman image inspect -f '{{.Id}}' "$ROLLBACK_IMAGE" 2>/dev/null || true)
  if podman image exists "$LOCAL_IMAGE"; then
    podman tag "$LOCAL_IMAGE" "$ROLLBACK_IMAGE"
    had_rollback=1
  fi

  build_image "$target_sha" "$base_key" "$archive"
  sync_git_revision "$target_sha" "$previous_head"

  if restart_container && wait_stable; then
    write_file .deploy-sha "$target_sha"
    rm -f .deploy-failed
    remove_old_rollback "$old_rollback_id"
    remove_old_bases "$base_key"
    log "deployed $target_sha"
    return 0
  fi

  log "deploy of $target_sha failed; recent container logs:"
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

  write_file .deploy-failed "$target_sha"
  return 1
}

manifest=$(fetch_manifest) || {
  log "failed to query ${RELEASE_BASE_URL}/release.json"
  exit 1
}

attempts=0
while ((attempts < MAX_SUPERSEDES)); do
  attempts=$((attempts + 1))

  IFS=$'\t' read -r target_sha target_asset target_sha256 \
    base_key base_asset base_sha256 <<<"$manifest"

  if [[ "$target_sha" == "$(read_file .deploy-sha)" ]]; then
    exit 0
  fi
  if [[ "$target_sha" == "$(read_file .deploy-failed)" ]]; then
    exit 0
  fi

  dl_rc=0
  download_release "$target_sha" "$target_asset" "$target_sha256" \
    "$base_key" "$base_asset" "$base_sha256" || dl_rc=$?
  if ((dl_rc == 2)); then
    manifest="$NEXT_MANIFEST"
    continue
  elif ((dl_rc != 0)); then
    log "download failed for $target_sha"
    exit 1
  fi

  deploy_release "$target_sha" "$DOWNLOADED_ARCHIVE" "$base_key"

  newer_manifest=$(fetch_manifest 2>/dev/null || true)
  newer_sha="${newer_manifest%%$'\t'*}"
  if [[ -n "$newer_sha" && "$newer_sha" != "$target_sha" ]]; then
    log "new release $newer_sha published during deploy; deploying latest"
    manifest="$newer_manifest"
    continue
  fi
  exit 0
done

log "reached max supersede iterations ($MAX_SUPERSEDES); will resume next cycle"
