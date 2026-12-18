# my-utils

Internal utilities SPA for workouts and operational tools. Built with [Refine](https://refine.dev) v5, React, TypeScript, Vite, and Ant Design. The sibling service is [`../my-utils-api`](../my-utils-api).

**Development guide:** [AGENTS.md](AGENTS.md) · **API guide:** [../my-utils-api/AGENTS.md](../my-utils-api/AGENTS.md)

## Product areas

| Area | Route | Access | Purpose |
| --- | --- | --- | --- |
| Workout | `/`, `/workout/overview`, `/workout/journal` | Public | Training grid and progress views backed by the API. |
| Business | `/business` | Administrator | Private invoice/act archive, payer balances, incoming payments and reconciliation. |
| Properties | `/properties` | Administrator | Runtime application settings. |
| Agents | `/agents` | Administrator | Isolated Workout AI sandbox chats, tool calls, and agent memory. |
| VPN | `/wireguard` | Administrator | WireGuard and AmneziaWG profiles, handshakes, and traffic. |
| RCNet | `/network`, `/network?view=topology` | Administrator | Node availability, agent access and enrollment, job history and the interactive network map. |
| Grafana | `/observability` | Administrator | Same-origin Grafana and Loki logs. |
| Temporal | `/workflows` | Administrator | Embedded Temporal UI. |
| Admin panel | `/admin` | Administrator | User and service administration. |

Guests can use Workout without signing in. Registration creates a regular
`USER` account, which can also use Workout and manage its own credentials.
All operational areas require an `ADMIN` role enforced by the API, not only by
the browser. The bootstrap administrator must replace its initial password
before opening administrative routes.
Signing in from a link returns to the requested page. Opening the sign-in
page directly restores the last section visited by that account on this
device, with Workout as the default.

Business opens the balance for all invoice periods and supports payer history,
document downloads and invoice creation. Local PDF
creation works without a bank connection. Imported Tochka statements remain
visible when no live connection is stored. Payment allocations and statement
coverage are shown separately: an unknown payment state is never displayed as
a confirmed unpaid debt. See [docs/BUSINESS.md](docs/BUSINESS.md).

Install My Utils from your browser's home screen or app installation menu.
The app requests the latest version on launch. The first online visit saves
the shared interface and sign-in form before the rest of the app's static
files. Once saved, the interface can reopen when the network fails or takes
over three seconds. Sign-in, workouts and private tools still use the live API.
The app also checks for updates on
resume, on reconnect and every five minutes while visible. After form input,
it defers the update until you leave the current page or relaunch.
A Secure, HttpOnly cookie restores sign-in
on launch and renews the 30-day idle window. On iOS 17.2 and later, Safari
copies the cookie from the site at installation. If the installed app has no
cookie, sign in once inside it. Returning after a day also renews the session. The access JWT stays in memory. Protected
requests refresh and retry once on an expired access token. A temporary outage
preserves the session, while a revoked or idle-expired session returns to sign-in.

For payment alerts, open Business and enable notifications in the Tochka row
on the device receiving them. The notification shows the payer, payment amount,
allocated invoices, and remaining balance after the next statement sync.

Opening the public Workout page sends one best-effort, value-free `page_view`
event to `/api/client-events`. The backend enriches it with the verified IP and
browser headers for the `Workout Visitors` Grafana dashboard. A failed
telemetry request is ignored and never blocks the UI.
The Grafana tab opens the `Workout Visitors` dashboard by default.

When both protocols are available, the VPN page opens on WireGuard. The
protocol selector switches the device list and determines which relay issues
new profiles. AmneziaWG profiles can be scanned or imported as `.conf` files
in the AmneziaWG app. Both protocols share the exit selected on the WireGuard tab.
Credentials are fetched only on demand. The QR is rendered locally
in the browser, never sent to an external QR service, and cleared from page
state when its modal closes. The VPN page polls live peer counters, shows
download/upload history for up to 30 days, and reports whether Russian IPv4
destinations use the direct `utils` route while other traffic uses Veesp. The
history defaults to the combined `Общий` view and 24-hour range, with separate
`RU` and `Внешние` tabs available on the same download/upload scale; compact
peer previews also share a scale so their heights remain comparable. Sparse
compact previews keep their buckets on the real selected timeline and label its
beginning and current edge. Peers can be renamed, grouped into custom
categories, and reordered by drag or keyboard. The page shows the relay's
current route loss and RTT probes. Peer rows and compact previews refresh every
three seconds and use backend-persisted transfer rates. The main period
selector changes the global totals, every peer total, and compact previews
together; the detailed peer drawer keeps its own period. The exit
overview lets an administrator choose `Авто`, `Основной`, or `Резерв`; a manual
choice still keeps the safe fallback to the other healthy provider. Host
topology and installation scripts live in
[`../my-utils-api/ops/wireguard/`](../my-utils-api/ops/wireguard/).
The detailed RU and external histograms support rectangular drag-to-zoom over
both the time and traffic axes. Clicking a compact preview opens the detailed
chart; repeated zooms can be undone one by one or reset to the full period.

On RCNet, **Карта сети** opens the read-only network map. Choose a route and
select a process or connecting line to inspect that step. The URL keeps the
route and link IDs. Old End and ETD links open the overview.
The map refreshes `GET /api/admin/network/v1/topology` every
30 seconds while visible. The 15-minute history uses the timestamps of actual
checks. Only ICMP probes measure packet loss.
The voting route checks four public Nginx paths and four handlers via the
production WireGuard forward. The inspector reports the slowest response of
each group. The arrow shows the independent Utils-to-Velocity ICMP series.
No vote submission or payout is part of these probes.

Minecraft latency includes the
server's protocol response. Service status alone carries no latency estimate.
In game and database routes, the arrow to Gercena shows the smoothed TCP
round trip of the corresponding SSH connection. Select it for TCP retransmissions.
Keep WireGuard ICMP on its own overview and voice routes. Missing SSH samples
must never be filled with unrelated network readings.
Arrows label each independent ping as RTT (there and back). The Minecraft
inspector displays connection through status and the subsequent ping/pong for
the same successful check. The Spawn check starts on Yandex and excludes the
separate ping from Utils. Suppress stale phase readings. Select a service
to see the whole Minecraft or HTTP request below the graph, including its
origin. Do not subtract independent timings or attribute a whole request to a
single process. No process-only duration is currently collected. Explicit ports
are available inside GTNH and TFG. **Мониторинг** groups the metric
endpoints, Prometheus collection, Loki and Plan player statistics.
A point at 100% means all three ICMP probes in the burst went unanswered.
The rolling percentage counts unanswered probes over the whole 15 minutes.
Routes and entry options show their status in words. The GTNH and TFG port
checks cover the local handoff too. Count each probe once and open its
measurement from either step. Keep unmonitored services distinct from missing
samples. A failed check is red even in a collapsed group. Select that group
to inspect the failed route.
The map marks stale observations and preserves the last snapshot on temporary
errors. **Узлы** returns to agent management, audit events and job results.

Production is served at `https://utils.alexeyav.ru`; nginx exposes API requests under `/api`, Grafana under `/grafana/`, and Temporal under `/temporal/`.

Workout opens with a weekly activity overview and a separate training journal.
Graphite is the default theme; the top bar offers Graphite, Blue, Violet, and Light, with the choice saved locally.
On narrow screens navigation moves into a drawer. The journal and exercise picker
load from one consistent `/api/workouts/snapshot` response, and failed saves keep
the grid editor open with the draft intact.

## Local development

```bash
cd utils/my-utils
npm install
npm run dev
```

The development server proxies `/api` to `http://localhost:8080`. Start the API stack separately from `../my-utils-api` when working on API-backed screens.

| Command | Description |
| --- | --- |
| `npm run dev` | Start the Vite development server. |
| `npm run build` | Type-check and create a production build. |
| `npm test` | Run the focused Vitest suite. |
| `npm run start` | Preview the production build locally. |

## Code map

```text
src/
├── api/          HTTP client, endpoint definitions, and API types
├── auth/         JWT session handling
├── config/       Feature catalog, route paths, and integration settings
├── design/       Shared theme tokens
├── features/     One folder per product area
├── layout/       App shell, routes, sidebar, and access gates
├── providers/    Refine auth, access-control, and data providers
├── shared/       Reusable UI components, hooks, and utilities
└── theme/        Ant Design theme mapped to the design tokens
```

`src/config/featureCatalog.tsx` is the source of truth for sidebar metadata and route paths. `src/config/features.tsx` maps that metadata to page components. Use `featurePath()` instead of hard-coding internal routes.

Folders under `src/features/` are not automatically active product areas.
Only entries registered in `featureCatalog.tsx` and mapped in `features.tsx`
become routes.

## Documentation

| Document | Purpose |
| --- | --- |
| [AGENTS.md](AGENTS.md) | development rules and change checklists |
| [docs/README.md](docs/README.md) | documentation index and ownership |
| [DESIGN-APP.md](DESIGN-APP.md) | application/dashboard design system |
| [DESIGN.md](DESIGN.md) | marketing/landing visual reference |
| [docs/REFINE.md](docs/REFINE.md) | Refine framework notes |
| [../my-utils-api/docs/UTILS-WORKSPACE.md](../my-utils-api/docs/UTILS-WORKSPACE.md) | frontend/backend contract |

## Verification

```bash
npm exec eslint -- src
npm test
npm run build
git diff --check
```

Interaction-heavy changes also require an explicit desktop and narrow-layout
browser smoke check.

## Deployment

Pushes to `main` run the Woodpecker pipeline. A push is a production action,
not part of local verification.

The application is currently used only by its author. A short production
downtime during a straightforward deployment is acceptable; do not add
high-availability machinery solely to avoid that brief interruption.

Do not set `VITE_API_BASE_URL` with a trailing `/api`: API endpoint definitions
already begin with `/api/`, and production uses same-origin nginx routing.

## License

MIT
