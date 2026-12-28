#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
AUTO_DEPLOY="$SCRIPT_DIR/auto-deploy.sh"

TMP_ROOT=$(mktemp -d)
trap 'rm -rf "$TMP_ROOT"' EXIT

pass() { echo "PASS: $1"; }
fail() {
  echo "FAIL: $1" >&2
  exit 1
}

assert_eq() {
  local actual="$1" expected="$2" msg="$3"
  [[ "$actual" == "$expected" ]] || fail "$msg (expected '$expected', got '$actual')"
}

assert_file_contains() {
  local file="$1" needle="$2" msg="$3"
  grep -qF "$needle" "$file" || fail "$msg (missing '$needle' in $file)"
}

assert_file_not_contains() {
  local file="$1" needle="$2" msg="$3"
  ! grep -qF "$needle" "$file" || fail "$msg (unexpected '$needle' in $file)"
}

BASE_1=$(printf '1%.0s' {1..64})
BASE_2=$(printf '2%.0s' {1..64})

make_release_asset() {
  local sha="$1"
  local asset="housik-app-${sha}.tar.zst"
  local app="$STATE/app-$sha"
  mkdir -p "$app/build"
  printf 'image:%s' "$sha" >"$app/build/index.js"
  tar -C "$app" -cf - build | zstd -q -o "$STATE/assets/$asset"
  sha256sum "$STATE/assets/$asset" | awk '{print $1}'
}

make_base_asset() {
  printf 'base:%s' "$1" | zstd -q -f -o "$STATE/assets/housik-base-$1.tar.zst"
}

publish_manifest() {
  local sha="$1"
  local sha256="$2"
  local base="${3:-$BASE_1}"
  local base_asset="housik-base-${base}.tar.zst"
  [[ -f "$STATE/assets/$base_asset" ]] || make_base_asset "$base"
  jq -n \
    --arg sha "$sha" \
    --arg asset "housik-app-${sha}.tar.zst" \
    --arg sha256 "$sha256" \
    --arg base "$base" \
    --arg base_asset "$base_asset" \
    --arg base_sha256 "$(sha256sum "$STATE/assets/$base_asset" | awk '{print $1}')" \
    '{sha: $sha, asset: $asset, sha256: $sha256,
      base: {key: $base, asset: $base_asset, sha256: $base_sha256}}' >"$STATE/release.json"
}

setup_fixture() {
  local name="$1"
  FIXTURE="$TMP_ROOT/$name"
  MOCK_BIN="$FIXTURE/bin"
  STATE="$FIXTURE/state"
  ORIGIN="$FIXTURE/origin.git"
  APP="$FIXTURE/app"
  mkdir -p "$MOCK_BIN" "$STATE/assets" "$STATE/bases"

  git init -q --bare "$ORIGIN"
  git init -q -b main "$APP"
  git -C "$APP" config user.name test
  git -C "$APP" config user.email test@example.com
  git -C "$APP" remote add origin "$ORIGIN"

  echo "v1" >"$APP/version.txt"
  git -C "$APP" add version.txt
  git -C "$APP" commit -q -m "commit 1"
  COMMIT_1=$(git -C "$APP" rev-parse HEAD)
  git -C "$APP" push -q origin main

  echo "v2" >"$APP/version.txt"
  git -C "$APP" add version.txt
  git -C "$APP" commit -q -m "commit 2"
  COMMIT_2=$(git -C "$APP" rev-parse HEAD)
  git -C "$APP" push -q origin main

  echo "v3" >"$APP/version.txt"
  git -C "$APP" add version.txt
  git -C "$APP" commit -q -m "commit 3"
  COMMIT_3=$(git -C "$APP" rev-parse HEAD)
  git -C "$APP" push -q origin main

  echo "v4" >"$APP/version.txt"
  git -C "$APP" add version.txt
  git -C "$APP" commit -q -m "commit 4"
  COMMIT_4=$(git -C "$APP" rev-parse HEAD)
  git -C "$APP" push -q origin main

  git -C "$APP" reset -q --hard "$COMMIT_1"

  printf 'image:%s' "$COMMIT_1" >"$STATE/tag_production"
  printf '%s' "2026-12-28T10:00:00Z" >"$STATE/started_at"
  printf '%s' "true" >"$STATE/running"
  printf '%s' "1" >"$STATE/healthy"
  : >"$STATE/events.log"

  cat >"$MOCK_BIN/curl" <<'MOCK_CURL'
#!/usr/bin/env bash
set -euo pipefail
out=""
args=("$@")
for ((i = 0; i < ${#args[@]}; i++)); do
  if [[ "${args[$i]}" == "-o" ]]; then
    out="${args[$((i + 1))]}"
  fi
done
url="${args[$((${#args[@]} - 1))]}"

if [[ "$url" == *"/release.json" ]]; then
  cat "$STATE/release.json"
  exit 0
fi
if [[ "$url" == *"/housik-"* ]]; then
  if [[ -e /proc/$$/fd/9 ]]; then
    echo "FD9_LEAKED" >>"$STATE/events.log"
  fi
  asset="${url##*/}"
  echo "download:$asset" >>"$STATE/events.log"
  if [[ -f "$STATE/download_hook" ]]; then
    bash "$STATE/download_hook" "$asset"
  fi
  cp "$STATE/assets/$asset" "$out"
  echo "downloaded:$asset" >>"$STATE/events.log"
  exit 0
fi
if [[ "$url" == "http://127.0.0.1:4827/" ]]; then
  [[ "$(cat "$STATE/healthy")" == "1" ]] || exit 22
  exit 0
fi
exit 1
MOCK_CURL

  cat >"$MOCK_BIN/podman" <<'MOCK_PODMAN'
#!/usr/bin/env bash
set -euo pipefail
if [[ -e /proc/$$/fd/9 ]]; then
  echo "FD9_LEAKED" >>"$STATE/events.log"
fi
cmd="$1"
shift
args=("$@")
case "$cmd" in
  load)
    payload=$(cat)
    echo "load:$payload" >>"$STATE/events.log"
    if [[ "$payload" == base:* ]]; then
      touch "$STATE/bases/${payload#base:}"
    else
      printf '%s' "$payload" >"$STATE/tag_production"
    fi
    ;;
  build)
    context="${args[$((${#args[@]} - 1))]}"
    base=$(sed -n 's/^FROM localhost\/housik-base://p' "$context/Containerfile")
    [[ -f "$STATE/bases/$base" ]] || exit 125
    payload=$(cat "$context/build/index.js")
    echo "build:$payload:$base" >>"$STATE/events.log"
    printf '%s' "$payload" >"$STATE/tag_production"
    ;;
  images)
    for base in "$STATE"/bases/*; do
      echo "localhost/housik-base:${base##*/}"
    done
    ;;
  image)
    sub="$1"
    shift
    case "$sub" in
      exists)
        ref="$1"
        if [[ "$ref" == "localhost/housik:production" ]]; then
          [[ -f "$STATE/tag_production" ]]
        elif [[ "$ref" == "localhost/housik:rollback" ]]; then
          [[ -f "$STATE/tag_rollback" ]]
        elif [[ "$ref" == "localhost/housik-base:"* ]]; then
          [[ -f "$STATE/bases/${ref##*:}" ]]
        else
          exit 1
        fi
        ;;
      inspect)
        fmt=""
        while (($# > 1)); do
          if [[ "$1" == "-f" || "$1" == "--format" ]]; then
            fmt="$2"
            shift 2
          else
            shift
          fi
        done
        ref="$1"
        if [[ "$fmt" == "{{.Id}}" ]]; then
          if [[ "$ref" == "localhost/housik:production" && -f "$STATE/tag_production" ]]; then
            cat "$STATE/tag_production"
          elif [[ "$ref" == "localhost/housik:rollback" && -f "$STATE/tag_rollback" ]]; then
            cat "$STATE/tag_rollback"
          else
            exit 1
          fi
        fi
        ;;
    esac
    ;;
  rmi)
    echo "rmi:$1" >>"$STATE/events.log"
    ;;
  tag)
    src="$1"
    dst="$2"
    echo "tag:$src->$dst" >>"$STATE/events.log"
    if [[ "$src" == "localhost/housik:production" ]]; then
      cp "$STATE/tag_production" "$STATE/tag_rollback"
    elif [[ "$src" == "localhost/housik:rollback" ]]; then
      cp "$STATE/tag_rollback" "$STATE/tag_production"
    fi
    ;;
  inspect)
    fmt=""
    while (($# > 1)); do
      if [[ "$1" == "-f" || "$1" == "--format" ]]; then
        fmt="$2"
        shift 2
      else
        shift
      fi
    done
    if [[ "$fmt" == "{{.State.StartedAt}}" ]]; then
      cat "$STATE/started_at"
    elif [[ "$fmt" == "{{.State.Running}}" ]]; then
      cat "$STATE/running"
    fi
    ;;
  logs)
    echo "mock container log output"
    ;;
esac
MOCK_PODMAN

  cat >"$MOCK_BIN/podman-compose" <<'MOCK_COMPOSE'
#!/usr/bin/env bash
set -euo pipefail
if [[ -e /proc/$$/fd/9 ]]; then
  echo "FD9_LEAKED" >>"$STATE/events.log"
fi
img=$(cat "$STATE/tag_production")
echo "compose:$*:$img" >>"$STATE/events.log"
date +%s%N >"$STATE/started_at"
if [[ -f "$STATE/unhealthy_image" && "$img" == "$(cat "$STATE/unhealthy_image")" ]]; then
  printf '0' >"$STATE/healthy"
else
  printf '1' >"$STATE/healthy"
fi
MOCK_COMPOSE

  chmod +x "$MOCK_BIN/curl" "$MOCK_BIN/podman" "$MOCK_BIN/podman-compose"
}

run_once() {
  STATE="$STATE" \
    PATH="$MOCK_BIN:$PATH" \
    DEPLOY_DIR="$APP" \
    SUPERSEDE_CHECK_SECONDS="${SUPERSEDE_CHECK_SECONDS:-1}" \
    HEALTH_TIMEOUT_SECONDS="${HEALTH_TIMEOUT_SECONDS:-1}" \
    STABILITY_SECONDS="${STABILITY_SECONDS:-0}" \
    "$AUTO_DEPLOY" --once
}

setup_fixture happy
sum2=$(make_release_asset "$COMMIT_2")
publish_manifest "$COMMIT_2" "$sum2"
run_once
assert_eq "$(cat "$APP/.deploy-sha")" "$COMMIT_2" "writes deployed sha"
assert_eq "$(git -C "$APP" rev-parse HEAD)" "$COMMIT_2" "syncs git checkout"
assert_file_contains "$STATE/events.log" "build:image:$COMMIT_2" "builds image from the app archive"
assert_file_contains "$STATE/events.log" "load:base:$BASE_1" "loads missing base image"
assert_file_contains "$STATE/events.log" "compose:-f compose.production.yml up -d --no-build --force-recreate:image:$COMMIT_2" "recreates container"
assert_file_not_contains "$STATE/events.log" "FD9_LEAKED" "does not leak lock FD 9"

: >"$STATE/events.log"
run_once
assert_eq "$(cat "$STATE/events.log")" "" "no-op when sha matches deployed sha"

sum3=$(make_release_asset "$COMMIT_3")
publish_manifest "$COMMIT_3" "$sum3"
run_once
assert_file_contains "$STATE/events.log" "rmi:image:$COMMIT_1" "removes superseded rollback image"
assert_file_not_contains "$STATE/events.log" "rmi:image:$COMMIT_2" "keeps current rollback image"
assert_file_not_contains "$STATE/events.log" "rmi:image:$COMMIT_3" "keeps active production image"
assert_file_not_contains "$STATE/events.log" "download:housik-base-" "keeps using the base image it has"

: >"$STATE/events.log"
sum4=$(make_release_asset "$COMMIT_4")
publish_manifest "$COMMIT_4" "$sum4" "$BASE_2"
run_once
assert_file_contains "$STATE/events.log" "load:base:$BASE_2" "loads changed base image"
assert_file_contains "$STATE/events.log" "build:image:$COMMIT_4:$BASE_2" "builds on the changed base image"
assert_file_contains "$STATE/events.log" "rmi:localhost/housik-base:$BASE_1" "removes the old base image"
assert_file_not_contains "$STATE/events.log" "rmi:localhost/housik-base:$BASE_2" "keeps the current base image"
pass "happy path, no-op, targeted cleanup, and FD 9 isolation"

setup_fixture whole_image
sum2=$(make_release_asset "$COMMIT_2")
publish_manifest "$COMMIT_2" "$sum2"
run_once
asset="housik-image-${COMMIT_3}.tar.zst"
printf 'image:%s' "$COMMIT_3" | zstd -q -o "$STATE/assets/$asset"
jq -n --arg sha "$COMMIT_3" --arg asset "$asset" \
  --arg sha256 "$(sha256sum "$STATE/assets/$asset" | awk '{print $1}')" \
  '{sha: $sha, asset: $asset, sha256: $sha256}' >"$STATE/release.json"
run_once
assert_file_contains "$STATE/events.log" "load:image:$COMMIT_3" "loads the whole image"
assert_eq "$(cat "$APP/.deploy-sha")" "$COMMIT_3" "deploys a release without a base image"
pass "release with a whole image, as before a revert"

setup_fixture supersede_mid_download
sum2=$(make_release_asset "$COMMIT_2")
sum3=$(make_release_asset "$COMMIT_3")
publish_manifest "$COMMIT_2" "$sum2"
cat >"$STATE/download_hook" <<HOOK
if [[ "\$1" == "housik-app-${COMMIT_2}.tar.zst" ]]; then
  jq --arg sha "$COMMIT_3" --arg asset "housik-app-${COMMIT_3}.tar.zst" --arg sha256 "$sum3" \
    '. + {sha: \$sha, asset: \$asset, sha256: \$sha256}' "$STATE/release.json" >"$STATE/newer.json"
  mv "$STATE/newer.json" "$STATE/release.json"
  sleep 10
fi
HOOK
run_once
assert_eq "$(cat "$APP/.deploy-sha")" "$COMMIT_3" "deploys superseding sha"
assert_eq "$(git -C "$APP" rev-parse HEAD)" "$COMMIT_3" "syncs to superseding commit"
assert_file_contains "$STATE/events.log" "download:housik-app-${COMMIT_2}.tar.zst" "started downloading stale release"
assert_file_not_contains "$STATE/events.log" "downloaded:housik-app-${COMMIT_2}.tar.zst" "aborted stale download"
assert_file_not_contains "$STATE/events.log" "build:image:$COMMIT_2" "never loaded stale image"
assert_file_contains "$STATE/events.log" "build:image:$COMMIT_3" "loaded newest image"
pass "mid-download superseding aborts stale download"

setup_fixture supersede_post_download
sum2=$(make_release_asset "$COMMIT_2")
sum3=$(make_release_asset "$COMMIT_3")
publish_manifest "$COMMIT_2" "$sum2"
cat >"$STATE/download_hook" <<HOOK
if [[ "\$1" == "housik-app-${COMMIT_2}.tar.zst" ]]; then
  jq --arg sha "$COMMIT_3" --arg asset "housik-app-${COMMIT_3}.tar.zst" --arg sha256 "$sum3" \
    '. + {sha: \$sha, asset: \$asset, sha256: \$sha256}' "$STATE/release.json" >"$STATE/newer.json"
  mv "$STATE/newer.json" "$STATE/release.json"
fi
HOOK
SUPERSEDE_CHECK_SECONDS=60 run_once
assert_eq "$(cat "$APP/.deploy-sha")" "$COMMIT_3" "skips restarting stale release"
assert_file_not_contains "$STATE/events.log" "build:image:$COMMIT_2" "never loaded stale image before restart"
pass "pre-restart superseding skips stale restart"

setup_fixture checksum_mismatch
make_release_asset "$COMMIT_2" >/dev/null
publish_manifest "$COMMIT_2" "0000000000000000000000000000000000000000000000000000000000000000"
if run_once; then
  fail "expected checksum mismatch to fail"
fi
assert_file_not_contains "$STATE/events.log" "build:image:" "refuses to load corrupted archive"

setup_fixture base_checksum_mismatch
sum2=$(make_release_asset "$COMMIT_2")
publish_manifest "$COMMIT_2" "$sum2"
printf 'corrupted' | zstd -q -f -o "$STATE/assets/housik-base-$BASE_1.tar.zst"
if run_once; then
  fail "expected base checksum mismatch to fail"
fi
assert_file_not_contains "$STATE/events.log" "load:corrupted" "refuses to load corrupted base image"
pass "checksum verification rejects corrupted archives"

setup_fixture rollback
sum2=$(make_release_asset "$COMMIT_2")
sum3=$(make_release_asset "$COMMIT_3")
sum4=$(make_release_asset "$COMMIT_4")
publish_manifest "$COMMIT_2" "$sum2"
run_once

printf 'image:%s' "$COMMIT_3" >"$STATE/unhealthy_image"
publish_manifest "$COMMIT_3" "$sum3"
if run_once; then
  fail "expected unhealthy deploy to return non-zero"
fi
assert_eq "$(cat "$APP/.deploy-failed")" "$COMMIT_3" "quarantines failed sha"
assert_eq "$(cat "$APP/.deploy-sha")" "$COMMIT_2" "keeps last good sha"
assert_eq "$(cat "$STATE/tag_production")" "image:$COMMIT_2" "rolled back production image"
assert_eq "$(git -C "$APP" rev-parse HEAD)" "$COMMIT_2" "rolled back git checkout"

: >"$STATE/events.log"
run_once
assert_eq "$(cat "$STATE/events.log")" "" "does not retry quarantined sha"

publish_manifest "$COMMIT_4" "$sum4"
run_once
assert_eq "$(cat "$APP/.deploy-sha")" "$COMMIT_4" "deploys fixed sha after rollback"
[[ ! -e "$APP/.deploy-failed" ]] || fail "clears .deploy-failed after recovery"
pass "automatic rollback, quarantine, and recovery"

setup_fixture lock
sum2=$(make_release_asset "$COMMIT_2")
publish_manifest "$COMMIT_2" "$sum2"
(
  exec 9>"$APP/.deploy.lock"
  flock 9
  out=$(run_once)
  assert_eq "$out" "[auto-deploy] another deploy is running" "reports active lock"
)
assert_eq "$(cat "$STATE/events.log")" "" "skips work while locked"
pass "lock contention exits cleanly"

echo "All auto-deploy tests passed."
