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

DIGEST_A="sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
DIGEST_B="sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"
DIGEST_C="sha256:cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc"
DIGEST_BAD="sha256:dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd"

setup_fixture() {
  local name="$1"
  FIXTURE="$TMP_ROOT/$name"
  MOCK_BIN="$FIXTURE/bin"
  STATE="$FIXTURE/state"
  ORIGIN="$FIXTURE/origin.git"
  APP="$FIXTURE/app"
  mkdir -p "$MOCK_BIN" "$STATE/images"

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

  git -C "$APP" reset -q --hard "$COMMIT_1"

  printf '%s' "id-initial-00000000000000000000000000000000000000000000000000000" >"$STATE/tag_production"
  printf '%s' "2026-12-28T10:00:00Z" >"$STATE/started_at"
  printf '%s' "true" >"$STATE/running"
  printf '%s' "1" >"$STATE/healthy"
  : >"$STATE/events.log"

  cat >"$MOCK_BIN/curl" <<'MOCK_CURL'
#!/usr/bin/env bash
set -euo pipefail
url="${@: -1}"
args="$*"
if [[ "$url" == *"/token?"* ]]; then
  printf '%s\n' "$args" >>"$STATE/token_calls.log"
  printf '{"token":"mock-token"}'
  exit 0
fi
if [[ "$url" == *"/manifests/"* ]]; then
  digest=$(cat "$STATE/remote_digest")
  printf 'HTTP/2 200\r\ndocker-content-digest: %s\r\n\r\n' "$digest"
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
case "$cmd" in
  pull)
    ref="${@: -1}"
    digest="${ref#*@}"
    echo "pull:$digest" >>"$STATE/events.log"
    if [[ -f "$STATE/pull_hook" ]]; then
      bash "$STATE/pull_hook" "$digest"
    fi
    if [[ -f "$STATE/pull_sleep" ]]; then
      sleep "$(cat "$STATE/pull_sleep")"
    fi
    id=$(printf '%s' "$digest" | sha256sum | cut -d' ' -f1)
    printf '%s' "$id" >"$STATE/images/${digest}"
    echo "pulled:$digest" >>"$STATE/events.log"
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
        if [[ "$fmt" == *"revision"* ]]; then
          digest="${ref#*@}"
          cat "$STATE/rev_${digest}" 2>/dev/null || true
        elif [[ "$fmt" == "{{.Id}}" ]]; then
          if [[ "$ref" == "localhost/housik:production" ]]; then
            cat "$STATE/tag_production"
          elif [[ "$ref" == "localhost/housik:rollback" ]]; then
            cat "$STATE/tag_rollback"
          fi
        fi
        ;;
    esac
    ;;
  images)
    for f in "$STATE/images/"*; do
      [[ -f "$f" ]] || continue
      cat "$f"
      printf '\n'
    done
    ;;
  tag)
    src="$1"
    dst="$2"
    echo "tag:$src->$dst" >>"$STATE/events.log"
    if [[ "$src" == "localhost/housik:production" ]]; then
      val=$(cat "$STATE/tag_production")
    elif [[ "$src" == "localhost/housik:rollback" ]]; then
      val=$(cat "$STATE/tag_rollback")
    else
      digest="${src#*@}"
      val=$(cat "$STATE/images/${digest}")
    fi
    if [[ "$dst" == "localhost/housik:production" ]]; then
      printf '%s' "$val" >"$STATE/tag_production"
    elif [[ "$dst" == "localhost/housik:rollback" ]]; then
      printf '%s' "$val" >"$STATE/tag_rollback"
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
  rmi)
    id="$1"
    echo "rmi:$id" >>"$STATE/events.log"
    for f in "$STATE/images/"*; do
      [[ -f "$f" ]] || continue
      if [[ "$(cat "$f")" == "$id" ]]; then
        rm -f "$f"
      fi
    done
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
    AUTH_FILE="${TEST_AUTH_FILE:-$FIXTURE/no-auth.json}" \
    "$AUTO_DEPLOY" --once
}

setup_fixture happy
printf '%s' "$DIGEST_A" >"$STATE/remote_digest"
printf '%s' "$COMMIT_2" >"$STATE/rev_${DIGEST_A}"
run_once
assert_eq "$(cat "$APP/.deploy-digest")" "$DIGEST_A" "writes deployed digest"
assert_eq "$(git -C "$APP" rev-parse HEAD)" "$COMMIT_2" "syncs git checkout to image revision"
assert_file_contains "$STATE/events.log" "compose:-f compose.production.yml up -d --no-build --force-recreate:" "recreates container"
assert_file_not_contains "$STATE/events.log" "FD9_LEAKED" "does not leak lock FD 9"

: >"$STATE/events.log"
run_once
assert_eq "$(cat "$STATE/events.log")" "" "no-op when remote digest matches deployed digest"

printf '%s' "$DIGEST_B" >"$STATE/remote_digest"
printf '%s' "$COMMIT_3" >"$STATE/rev_${DIGEST_B}"
run_once
printf '%s' "$DIGEST_C" >"$STATE/remote_digest"
printf '%s' "$COMMIT_3" >"$STATE/rev_${DIGEST_C}"
run_once
id_a=$(printf '%s' "$DIGEST_A" | sha256sum | cut -d' ' -f1)
id_b=$(printf '%s' "$DIGEST_B" | sha256sum | cut -d' ' -f1)
id_c=$(printf '%s' "$DIGEST_C" | sha256sum | cut -d' ' -f1)
assert_file_contains "$STATE/events.log" "rmi:$id_a" "prunes old image beyond rollback"
assert_file_not_contains "$STATE/events.log" "rmi:$id_b" "keeps rollback image"
assert_file_not_contains "$STATE/events.log" "rmi:$id_c" "keeps current image"
pass "happy path, no-op, pruning, and FD 9 isolation"

setup_fixture supersede_mid_pull
printf '%s' "$DIGEST_A" >"$STATE/remote_digest"
printf '%s' "$COMMIT_2" >"$STATE/rev_${DIGEST_A}"
printf '%s' "$COMMIT_3" >"$STATE/rev_${DIGEST_B}"
cat >"$STATE/pull_hook" <<HOOK
if [[ "\$1" == "$DIGEST_A" ]]; then
  printf '%s' "$DIGEST_B" >"$STATE/remote_digest"
  sleep 10
fi
HOOK
run_once
assert_eq "$(cat "$APP/.deploy-digest")" "$DIGEST_B" "deploys superseding digest"
assert_eq "$(git -C "$APP" rev-parse HEAD)" "$COMMIT_3" "syncs to superseding revision"
assert_file_contains "$STATE/events.log" "pull:$DIGEST_A" "started pulling A"
assert_file_not_contains "$STATE/events.log" "pulled:$DIGEST_A" "aborted A before pull finished"
assert_file_not_contains "$STATE/events.log" "tag:ghcr.io/chipi-chapa-corp/housik@$DIGEST_A->localhost/housik:production" "never tagged superseded A"
assert_file_contains "$STATE/events.log" "pulled:$DIGEST_B" "pulled B"
pass "mid-pull superseding aborts stale pull"

setup_fixture supersede_post_pull
printf '%s' "$DIGEST_A" >"$STATE/remote_digest"
printf '%s' "$COMMIT_2" >"$STATE/rev_${DIGEST_A}"
printf '%s' "$COMMIT_3" >"$STATE/rev_${DIGEST_B}"
cat >"$STATE/pull_hook" <<HOOK
if [[ "\$1" == "$DIGEST_A" ]]; then
  printf '%s' "$DIGEST_B" >"$STATE/remote_digest"
fi
HOOK
SUPERSEDE_CHECK_SECONDS=60 run_once
assert_eq "$(cat "$APP/.deploy-digest")" "$DIGEST_B" "skips restarting A and deploys B"
assert_file_not_contains "$STATE/events.log" "tag:ghcr.io/chipi-chapa-corp/housik@$DIGEST_A->localhost/housik:production" "never restarted with stale A"
pass "pre-restart superseding skips stale restart"

setup_fixture rollback
printf '%s' "$DIGEST_A" >"$STATE/remote_digest"
printf '%s' "$COMMIT_2" >"$STATE/rev_${DIGEST_A}"
run_once
id_a=$(printf '%s' "$DIGEST_A" | sha256sum | cut -d' ' -f1)
id_bad=$(printf '%s' "$DIGEST_BAD" | sha256sum | cut -d' ' -f1)
printf '%s' "$id_bad" >"$STATE/unhealthy_image"
printf '%s' "$DIGEST_BAD" >"$STATE/remote_digest"
printf '%s' "$COMMIT_3" >"$STATE/rev_${DIGEST_BAD}"

if run_once; then
  fail "expected unhealthy deploy to return non-zero"
fi
assert_eq "$(cat "$APP/.deploy-failed")" "$DIGEST_BAD" "quarantines failed digest"
assert_eq "$(cat "$APP/.deploy-digest")" "$DIGEST_A" "keeps last good digest"
assert_eq "$(cat "$STATE/tag_production")" "$id_a" "rolled back production image tag"
assert_eq "$(git -C "$APP" rev-parse HEAD)" "$COMMIT_2" "rolled back git checkout"

: >"$STATE/events.log"
run_once
assert_eq "$(cat "$STATE/events.log")" "" "does not retry quarantined digest"

printf '%s' "$DIGEST_C" >"$STATE/remote_digest"
printf '%s' "$COMMIT_3" >"$STATE/rev_${DIGEST_C}"
run_once
assert_eq "$(cat "$APP/.deploy-digest")" "$DIGEST_C" "deploys fixed digest after rollback"
[[ ! -e "$APP/.deploy-failed" ]] || fail "clears .deploy-failed after recovery"
pass "automatic rollback, quarantine, and recovery"

setup_fixture lock
printf '%s' "$DIGEST_A" >"$STATE/remote_digest"
printf '%s' "$COMMIT_2" >"$STATE/rev_${DIGEST_A}"
(
  exec 9>"$APP/.deploy.lock"
  flock 9
  out=$(run_once)
  assert_eq "$out" "[auto-deploy] another deploy is running" "reports active lock"
)
assert_eq "$(cat "$STATE/events.log")" "" "skips work while locked"
pass "lock contention exits cleanly"

setup_fixture auth
printf '%s' "$DIGEST_A" >"$STATE/remote_digest"
printf '%s' "$COMMIT_2" >"$STATE/rev_${DIGEST_A}"
cat >"$FIXTURE/auth.json" <<'JSON'
{"auths":{"ghcr.io":{"auth":"dXNlcjp0b2tlbg=="}}}
JSON
TEST_AUTH_FILE="$FIXTURE/auth.json" run_once
assert_file_contains "$STATE/token_calls.log" "Authorization: Basic dXNlcjp0b2tlbg==" "sends basic auth from auth.json"
pass "optional registry auth header"

echo "All auto-deploy tests passed."
