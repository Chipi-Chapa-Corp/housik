# Server deployment with pm3

Housik is a standalone pm3 project named `housik`, checked out at
`/home/kitkat/housik` on `kitkat@server.local`. It uses
`compose.production.yml`, which builds this repository's `Containerfile`.

The app publishes `127.0.0.1:4827`. The separate `infra` pm3 project runs
Tailscale Funnel and forwards its public HTTPS endpoint to that port:
<https://housik.mercat-pumpkinseed.ts.net/>. Housik can restart independently
of Tailscale, SigNoz, and the rest of infra.

## Deploy an update

Pushing to `main` triggers `.github/workflows/ci.yml`:

1. Concurrent runs on `main` are cancelled (`cancel-in-progress: true`), so a
   newer push interrupts any older check or image build.
2. The checks (`npm run check`, `npm test`, `./scripts/auto-deploy.test.sh`) and
   the app build run in parallel, also on pull requests.
3. On `main`, once all of them pass, the rolling `deploy-main` GitHub Release
   gets the built app (`housik-app-<sha>.tar.zst`, about 1 MB) and then
   `release.json`, which names the files to deploy and their SHA-256 checksums.
4. The base image (`housik-base-<key>.tar.zst`: Node, ffmpeg and
   `node_modules`, about 300 MB) is built and uploaded only when `Containerfile`,
   `package.json`, `package-lock.json` or the official Node image changes. Such
   a deploy takes a few minutes longer.
5. On `kitkat@server.local`, `housik-deploy.service` (`scripts/auto-deploy.sh`)
   polls `release.json`, cancels an in-flight download if a newer commit is
   published, verifies the checksums, loads the base image if it is not there
   yet, adds the app to it as `localhost/housik:production`, syncs the checkout
   to that commit, recreates `housik-app` with `podman-compose`, and rolls back
   automatically if health or stability checks fail.

Install or inspect the watcher on the server:

```sh
ssh kitkat@server.local 'cd /home/kitkat/housik && ./scripts/install-auto-deploy.sh'
ssh kitkat@server.local 'journalctl --user -u housik-deploy -f'
```

To force a manual rebuild directly on the server with pm3:

```sh
ssh kitkat@server.local 'pm3 restart housik -d'
```

Check status and app logs with:

```sh
ssh kitkat@server.local 'pm3 view housik'
ssh kitkat@server.local 'pm3 logs housik --once --lines 50'
```

No commit pin or change in infra is needed for an app update. To restart the
current image without rebuilding, use `pm3 restart housik -d --no-build`.

## Persistent data and configuration

The external Podman volume `housik-data` holds SQLite and uploaded receipts.
Compose does not create or remove it. Ordinary redeployments preserve it.
The original deployment's data was migrated from `infra-housik-data`, with
an offline archive retained in `/home/kitkat/backups/` on the server.

The volume directory must belong to the app's container user (`node`, UID/GID
1000:1000). A migrated database can have the right ownership while its parent
volume directory remains root-owned, allowing database writes but preventing
creation of `receipts`. The image's `/app/data` ownership is hidden by the mount.
Production uses Podman's `:U` option on this dedicated volume to apply the
container user's mapped ownership when the container is created. This option
recursively changes ownership inside that volume; do not apply it to a shared
host directory. The app stays non-root, and SELinux stays enabled. Startup checks
both database and receipt directory writability before serving requests.

The production Compose file trusts the forwarded host, protocol, and client
IP headers supplied by Tailscale. Keep the backend bound to loopback. It
derives its public HTTPS origin from those headers, so `ORIGIN` is not set
in this deployment.

Receipt scanning is optional. Set `OPENAI_API_KEY` and optionally
`RECEIPT_OPENAI_MODEL` / `RECEIPT_OPENAI_REASONING_EFFORT` in the checkout's
ignored `.env`, then redeploy. The defaults are `gpt-6.2-sol` with `high`
reasoning effort. All other app functionality works without a key.

Stop Housik before exporting the whole data volume for a consistent backup
of its database and receipts together. Treat the archive as private data.

## Register on a fresh server

On the server, before first startup:

```sh
git clone https://github.com/Chipi-Chapa-Corp/housik.git /home/kitkat/housik
podman volume create housik-data
pm3 create /home/kitkat/housik --name housik --git -- -f compose.production.yml
pm3 enable housik
pm3 restart housik -d
```

For an existing deployment, restore its data into `housik-data` before
starting the app. Never run two app instances against the same SQLite
volume. Set up the Tailscale forwarding rule separately in infra.
