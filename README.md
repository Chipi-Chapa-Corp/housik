# Housik

Shared house trips, without a spreadsheet. Svelte 5 + SvelteKit 3, TypeScript, SQLite and a Node server.

## Run with containers

```sh
git clone https://github.com/Chipi-Chapa-Corp/housik.git
cd housik
cp .env.example .env
docker compose up -d --build
```

Open <http://localhost:4827>. Podman works with the same files: `podman compose up -d --build`.

`Containerfile` builds the app and its native SQLite dependency in a separate build stage. The running container uses the non-root `node` user. SQLite and uploaded receipts live in the `housik_data` named volume and survive container replacement. The service includes a health check. Production Podman storage uses a `:U` volume mapping so the dedicated volume belongs to the container’s non-root user. New data and receipt directories use mode 0700, originals and the database use 0600. Startup verifies that database and receipt storage are writable; permission problems fail startup with a server-side ownership diagnostic.

Set `OPENAI_API_KEY` in `.env` to enable receipt scanning. Google Photos imports optionally use a Google OAuth client (see below). No API key is needed for the remaining features. `.env`, local databases, uploads, and test data are excluded from the image and Git.

Optional `.env` settings:

```dotenv
HOUSIK_PORT=4827
HOUSIK_BIND=127.0.0.1
ORIGIN=http://localhost:4827
```

For another host port, change both `HOUSIK_PORT` and the port in `ORIGIN`. For access through a reverse proxy, set `ORIGIN` to the external URL. Set `HOUSIK_BIND=0.0.0.0` to expose the port beyond localhost.

```sh
docker compose logs -f housik
docker compose down
```

`down` keeps the data volume. `down -v` also deletes the trip database and receipts. Existing development data is not automatically imported into the container volume.

## Tailscale Funnel

Funnel forwards the existing local app port to a public HTTPS URL. Run Tailscale on the same host as Docker/Podman; Housik can remain bound to `127.0.0.1`.

1. Start Housik with `docker compose up -d --build`.
2. On that host, with Tailscale installed and signed in, run:

   ```sh
   tailscale funnel --bg http://127.0.0.1:4827
   tailscale funnel status
   ```

   Follow Tailscale's enablement prompt if Funnel is not enabled yet. The command prints your public URL.

3. Set `ORIGIN` in `.env` to that exact HTTPS URL, for example:

   ```dotenv
   HOUSIK_PORT=4827
   HOUSIK_BIND=127.0.0.1
   ORIGIN=https://your-machine.your-tailnet.ts.net
   ```

4. Recreate the app container to apply it:

   ```sh
   docker compose up -d --force-recreate
   ```

Open the Funnel URL. The app uses it for secure session cookies and same-origin form/upload checks; TLS is handled by Tailscale. Setting `ORIGIN` does not require rebuilding the image. Do not point `ORIGIN` at localhost when using the Funnel URL.

If host port 4827 is occupied, set `HOUSIK_PORT=3080` and target `http://127.0.0.1:3080` in the Funnel command. The public URL in `ORIGIN` stays the URL printed by Funnel, independent of the local port.

If the default HTTPS listener is already used by another Tailscale service, choose a separate public port:

```sh
tailscale funnel --bg --https=8443 http://127.0.0.1:4827
```

Include `:8443` in `ORIGIN` in that case. Use the corresponding Podman Compose commands when running Podman.

To remove only this forwarding rule:

```sh
tailscale funnel --https=443 off
```

For the 8443 example, use `--https=8443 off` instead. See the [official Funnel command reference](https://tailscale.com/docs/reference/tailscale-cli/funnel).

## Run locally

Requires Node 22.17+.

```sh
npm install
cp .env.example .env
npm run dev
```

Open the URL printed by Vite. Enter a name (up to 20 characters) and password; a new name creates an account on first sign-in. There is no separate registration screen. Existing names require their original password.

## What works

- Multiple trips per account; globally unique trip names and name invitations.
- Trips open on Home with the trip details, participants, settings, total and remaining balance. Expenses, People, Receipts and Settle up each have their own tab without the Home header or cards.
- Home has a wide Add place photos card until photos are uploaded. Select one or more photos; further uploads are available below the dates in Trip settings. The gallery arranges photos into responsive rows without cropping, and clicking a photo opens an edge-to-edge viewer with floating arrows, arrow-key navigation and mobile swipes. Click outside the image or press Escape to close. Place photos have a floating Remove button below the image; removal deletes both stored image sizes.
- Home has a shared board of notes. The plus button opens a new note; choose its type: text with Markdown (headings, lists, checkboxes, tables, quotes, code, links), a copyable code, a Wi-Fi QR code, a time ticket, a contact, a link or a drawing. The type is never guessed from the text. Cards have their own fields and optional Markdown details below. Notes with more text take two columns, and very long ones collapse behind Show more. Each note is taped with its author's name; every member can edit, reorder (drag the tape or focus it and use arrow keys) and remove notes, and each note has its own link. Notes stay when their author leaves the trip.
- Lists shows who eats what on one page. Everyone picks portions of the food in the lists, and a bar shows how many meal portions each person picked. Next to it is about how much they weigh, from the size or the recipe of each meal, and a range of calories (100–250 kcal per 100 g), which is inaccurate and only a rough guide. A + means that some picked meals have no size yet. Tap the chosen size of a dish again to take it away. Picked food waits under the table until someone places it in a breakfast, lunch, dinner or snack by dragging or tapping. A meal of one day can be turned off for everybody. Each item is a meal, a snack, a drink or something you just buy, whatever list it is in; only the first two have a place in the table. The cards above the lists show what the chosen person (or anyone, for Everyone) picked and didn't pick yet, and which of the things to just buy they like or don't like yet. Tap a card to see only that, and again to see everything. Drag a list by the dots before its name, or focus them and use arrow keys, to move it. Nothing is bought for people until they pick. What is just bought has no portions: people tap the thumb on it to say that they want it, and the amount to buy stays as it was set.
- The shopping list has one row per ingredient with the amount for everyone's portions. Rows are the same when their names match, apart from capitals. Tap an amount to see what it is for, and cross it off as bought or not needed. Bring keeps what each person takes along.
- All trip members can invite people, manage expenses and tags, change trip settings, and upload, import or discard receipt drafts from any member. Receipt expenses credit the original uploader. Only a payment’s receiver can confirm it. Its sender or receiver can move a Paid payment back to Pending or remove a Pending payment, including when either party is the trip creator.
- Invited people can read the trip and change **only their own** expense participation: default, include, exclude, cover fully, or contribute extra. They cannot edit other people or confirm payments to another person.
- Trips use arrival and departure dates; nights are calculated automatically. Rent can be entered as a total or a nightly rate × the calculated nights. Trip settings accept an HTTP(S) location link; the house/place name becomes clickable.
- Separate extra expenses cover fuel, car costs, benefit credits, and other contributions. Their value can be entered in EUR or CZK and is credited in CZK to the person who paid.
- Receipt photos/PDFs are stored privately. Scanning extracts line items using OpenAI's Responses API and structured outputs. Review/edit every item before importing it atomically; EUR items are converted automatically, and other currencies require manual review. Each receipt creates a group with its own default payers and adds its items to the purchase list. Manual receipt entry works without an API key.
- Per-person shares, expenses paid, transfers sent/received, overpayments, and live remaining balances.
- A settlement plan, paid/unpaid tracking, partial payments, undo, and CSV export.
- Responsive layouts and keyboard-accessible dialogs. New accounts start with no trips.

## Sharing

Share the trip link or invite a person's name from People. Signed-in visitors who are not members see Join trip; joining adds their own account once. Signed-out visitors see Sign in · trip name, with a searchable list of existing participant names and the option to enter a new name. Submitting signs them in or creates their account, then joins the trip. Existing accounts still require their password, and existing members open the trip directly. Before joining, visitors can see the trip title and participant names; expenses, receipts and trip actions remain restricted to members. Names are case-insensitive.

## Install as an app

Housik supports installation as a PWA with a home-screen icon and a standalone window. Serve it over HTTPS (localhost also works for development). On Android, use the browser menu's Install app or Add to Home screen action. On iPhone, use Safari's Share → Add to Home Screen and enable Open as Web App when offered.

The service worker caches only public app assets and an offline screen. Trip data, receipts, sign-in and payments require a connection; private pages are never cached and changes are not queued offline. Reconnecting and selecting Try again returns to the requested page. An open page loads itself again after a deploy, once someone returns to it or saves something and nothing is being typed, saved or open in a window.

Icons are PNG exports of `static/favicon.svg`, with an opaque square background; the maskable variant adds padding around the house.

## Currency and interface

Amounts can be entered in CZK or EUR using the toggle beside each amount. Expenses, payments, extra contributions and receipt items are converted on the server and stored in CZK; totals, balances and exports always use CZK. Editing a saved amount starts in CZK, so it is not converted twice.

The app fetches the latest EUR/CZK reference rate from [Frankfurter](https://frankfurter.dev/) on startup and refreshes it every 15 minutes. The SQLite `exchange_rates` row stores the rate in millionths (1 EUR in CZK), its source date and refresh timestamps. The refresh window survives restarts and concurrent requests share a refresh. If the API is unavailable, the last successful rate is used; with no saved rate, CZK entry still works and EUR entry returns an error. Saved amounts never change when the rate updates. EUR previews are approximate; the server uses the current saved rate at submission and rounds once to halers, after any nightly multiplication. Frankfurter publishes reference rates, typically daily, rather than live trading quotes.

All trips use CZK. UI text uses 1rem throughout. Amounts have no plus/minus signs: red means unpaid, green means unreceived, and gray means settled. People and Unpaid show remaining / original total after partial payments, coloring only the remaining amount; fully settled People cards show their original total in gray. Expenses and Paid payments show neutral full totals. Payment entry uses centered name pills with dropdown arrows inside. When you are the sender, any receiver is available; choosing another sender locks the receiver to you. The server rejects payments that do not involve the current user. Settle buttons appear only on your own transfers. Payments recorded by the receiver are immediately Paid; otherwise they are Pending until the receiver confirms receipt. Pending payments reserve amounts in the Unpaid plan but do not count as confirmed transfers in balances. Sent and confirmation dates appear below each payment. Both parties may move Paid payments back to Pending, or remove Pending payments, after confirmation. A warning highlights another payment of the same amount between the same people.

## Google Photos

Trip settings has Google Photos → Connect. Sign in to Google, search for your album in Google's picker, select photos, and finish with Done. Selected photos are saved into the trip's existing gallery for all participants. Reload opens Google’s account chooser followed by a fresh picker and skips photos already imported into that trip using Google's persistent media IDs, including photos subsequently removed from Housik. Uploaded photos are preserved. Videos are imported as playable MP4s with poster thumbnails; failed files can be retried. Imports run in small batches while the trip is open and the gallery refreshes after each saved batch; reloading the same trip in the same browser tab resumes its pending import. Cancel stops subsequent batches; photos already saved remain.

Setup (once per deployment):

1. Create or choose a [Google Cloud project](https://console.cloud.google.com/) and enable **Google Photos Picker API**.
2. Configure the OAuth consent screen with the scope `https://www.googleapis.com/auth/photospicker.mediaitems.readonly`. While the app is in Testing, add the Google accounts that will connect as test users. Public use may require Google's verification.
3. Create an OAuth **Web application** client. Add the exact authorized redirect URI `<app origin>/auth/google-photos/callback`, for example `http://127.0.0.1:5175/auth/google-photos/callback` for this development server. Register production's HTTPS origin separately. Google requires redirect URIs to satisfy its hostname rules; use an accepted domain if it rejects your hosting hostname.
4. Set `GOOGLE_PHOTOS_CLIENT_ID` and `GOOGLE_PHOTOS_CLIENT_SECRET` in the server's `.env`, then restart it. Compose forwards both variables. Each Housik user connects their own Google account; credentials never go to the browser.

Only explicitly selected media is accessible. Temporary access tokens are stored only with server-side import sessions in the private SQLite database and cleared when finished or cancelled. Each Reload lets you choose a Google account again; no refresh token is retained. You can revoke Housik's access in [Google account connections](https://myaccount.google.com/connections). Revoking access does not delete copies already saved to a trip; use the gallery's Remove action. Google account passwords are never requested by Housik. The app requests only the Picker scope, without library-wide access or background album syncing.

See [Google's picker flow](https://developers.google.com/photos/picker/guides/get-started-picker), [persistent item IDs](https://developers.google.com/photos/picker/reference/rest/v1/mediaItems), and [OAuth configuration](https://developers.google.com/identity/protocols/oauth2/web-server).

## Split rules

Amounts use integer minor units (cents/halers). An ungrouped expense defaults to everyone. The Share with dropdown lists tags above individual people and accepts both. The selected people and the union of tag participants share the expense, with each person counted once; Everyone uses the whole trip. Existing receipt member overrides retain their shares and appear as individual selections when edited. A tag defines its default participants. Each signed-in member can adjust only their own participation. An individual inclusion/exclusion overrides that default. Full payers split the whole expense equally among themselves. Extra contributions are added to the volunteer’s ordinary share. Other participants split the reduced remainder. Volunteers never receive a discount from their own extra, and shares of other expenses stay unchanged. Extras cannot exceed the other participants’ shares. The app rejects a split with no payers.

Any indivisible cent goes to participants in stable ID order. Adding a person includes them in existing ungrouped expenses; named groups retain their explicit membership. Editing trip dates does not silently change existing rent amounts.

Balances include both original expense payments and recorded person-to-person payments. Overpayment can reverse who owes whom. Plans recalculate after any change. The solver searches for the minimum number of transfers, pruning equivalent states; a 200,000-state budget keeps larger groups responsive. If that budget is reached, the solver returns its best complete plan without claiming a proven minimum.

## Receipt scanning

Select up to 10 receipts (JPG, PNG, WebP or PDF, 10 MB per file). Previews appear in a scrollable grid of up to two columns and can be removed before Continue. Each file has its own scan sweep across the image and result badge. After all files finish, review a single vertical list grouped by receipt image. Each receipt has a Groceries, Extra or Rent selector, a shared date and a participant multiselect with colored name pills and tags. Each item's edit button can override its date and participants or reset them to the receipt defaults. The uploader is always credited as the payer. Failed or unreadable scans retain the image and an empty row for manual entry. Preview images use the same borderless viewer, with floating navigation between receipts. Double-click a receipt image to zoom and scroll; double-click again to fit it to the screen. Receipts and item rows can be removed before import; the import button shows the combined item count and CZK total. The full batch imports atomically.

Set `OPENAI_API_KEY` to scan automatically. `RECEIPT_OPENAI_MODEL` defaults to `gpt-6.2-sol` with `RECEIPT_OPENAI_REASONING_EFFORT=high`. Configured Azure Responses endpoints are supported; original image/PDF bytes are attached without cropping. The backend makes one Responses API request per file, with that image/PDF attached and strict structured output `{ "products": [{ "name": "…", "amount": 125, "currency": "EUR" }] }`; amounts are integer minor units. OpenAI requires an object at the schema root, so the product array is wrapped in `products`. The exact prompt and schema are in `src/lib/server/receipt-scanner.ts`. Requests set `store: false`; receipt contents are sent to OpenAI only when scanning is configured. No key reaches the browser. Without a key, or after a scanner failure, manual review remains available. Both batch uploads and provider concurrency are limited to five calls, and automated tests use a local provider fixture.

Each imported receipt keeps its original file, creates a tag named `username N` with its own selected participants, and adds one expense of the selected type per reviewed item. The number increases per uploader across trips; import assigns names atomically. Existing receipt-generated tags are migrated on startup, while independently renamed tags are preserved. Receipt cards hide filenames and show an attached preview with matching icon, total and item-count badges. Expense rows show “With receipt”; their detail dialog starts with a preview that can be enlarged. Rent receipt amounts are full line totals and are not multiplied by trip nights. EUR is converted on the server using the cached rate; all ledger amounts remain CZK. Original input currency/amount remain available when editing. The scanner detects EUR or CZK; a null currency defaults to CZK. Currency toggles use Kč and €.

## Storage and sessions

`DATABASE_PATH` defaults to `./data/housik.sqlite`; `UPLOAD_DIR` defaults to `./data/receipts`. Originals remain in private filesystem storage under `UPLOAD_DIR`, with UUID filenames and no public static route. The server checks trip membership before serving them with private/no-store headers. Abandoned drafts are removed after 24 hours during subsequent uploads. SQLite enables foreign keys and WAL. Back up the database using SQLite's backup API or stop the app before copying the database and receipt directory together. The schema is created automatically for this initial version.

Place photos are stored beside the database in `place-photos/full` and `place-photos/thumbnails`; include both directories in backups. Uploads accept JPEG, PNG, WebP, AVIF and TIFF images up to 10 MB each, plus MP4/MOV/WebM videos up to 250 MB and 10 minutes each, sent individually so multi-photo selections stay within the request size limit. The server decodes images, corrects EXIF orientation, strips metadata, and saves WebP versions up to 2400px plus 960px previews. Videos are normalized with FFmpeg to H.264/AAC MP4 up to 1920px, with fast-start metadata, seekable authenticated streaming and WebP posters. Local development needs FFmpeg and FFprobe with an H.264 encoder; the container installs them. Photos, videos and their dimensions persist per trip; both image sizes require trip membership and use private/no-store responses.

Passwords use scrypt with random salts. Browser cookies are HTTP-only, SameSite=Lax, and secure on HTTPS. Sessions have no server-side expiry; the persistent cookie renews on use for 400 days, subject to browser retention limits. Signing out revokes that session. Passwords and session tokens are never stored in plaintext. There is no password recovery flow in this initial version.

## Production

```sh
npm run build
ORIGIN=https://your-host.example npm start
```

Run behind HTTPS with a persistent writable data directory. Set `ORIGIN` to the external URL so form origin checks work behind a proxy. `.env.example` includes `BODY_SIZE_LIMIT=256M` for media uploads. Deploy one app instance per SQLite database on a local filesystem.

## Checks

```sh
npm run check
npm test
npx playwright install chromium
npm run test:e2e
npm run test:pwa
npm run test:receipts
npm run test:google-photos
```

Browser tests use a separate SQLite database and receipt directory. `test:google-photos` uses a fake OAuth/picker provider and fixture images to verify connection, Reload deduplication, cancellation, persistence and access controls without contacting Google. `test:receipts` covers multiple files, provider success/failure, manual fallback, removal, atomic import and access controls. Set `HOUSIK_E2E_PORT` to use a separate fixture port. `test:pwa` builds a production fixture and verifies styled first paint without JavaScript or external CSS, delayed-font layout stability, the manifest, icons, service worker, offline recovery and cache boundaries. For headed tests/screenshots on the shared Linux machine, use the `isolated-gui` skill available in your agent environment and its private display/session; never use the user's display. `HEADED=1` enables a visible test browser on that private display. `E2E_EXTERNAL_SERVER=1` uses an already-running fixture server at port 5180.

`npm run test:llm` is an opt-in live comparison against the three supplied receipt photos. It loads provider settings from `.env` and verifies the exact prompt and image attachments. It reports numeric differences without test failures or assertion traces; name differences are informational. Colored side-by-side reports and actual JSON are saved in `.test-data/llm/`. Use `npm run test:llm:diff` to replay saved responses without provider calls. Both commands are excluded from the default test suite. See [tests/llm/README.md](tests/llm/README.md).

`RECEIPT_OPENAI_REASONING_EFFORT` optionally sets reasoning effort on supported models. Per-call comparison reports record token usage and estimated USD cost in `N.call.json` and append to `.test-data/llm/calls.jsonl`. Application scans emit the same metadata as `receipt_scan_usage` JSON logs, without credentials or receipt image data. Published GPT-6.2 Sol, GPT-6.1 Sol short-context, and GPT-6 Luna Global Standard reference rates are used by default (Azure billing may differ); optional `OPENAI_*_USD_PER_MILLION` variables override billing rates.

Implementation references: [SvelteKit](https://svelte.dev/docs/kit), [OpenAI image inputs](https://developers.openai.com/api/docs/guides/images-vision).
