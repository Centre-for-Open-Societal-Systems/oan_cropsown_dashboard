# Crop Sown Registry Dashboard

Aggregate dashboard for the Crop Sown Registry: area sown by region (map with
drill-down to kebele), area by crop, land tenure and registrations over time. A standalone service, reached from the registry's staff portal as a tile
and open only to users with the **Dashboard Viewer** role.

See [docs/architecture.md](docs/architecture.md) for how access, data and IAM
registration work.
[docs/deployment.md](docs/deployment.md) covers the Helm chart, CI/CD and the
first deployment to an environment.

## Run

```bash
cp .env.example .env.local    # point it at a dashboard-api and an IAM
npm ci
npm run dev                   # http://localhost:3000
```

The dashboard needs:

- the registry's **dashboard-api** (`DASHBOARD_API_URL`), which serves the chart
  rows from the registry's reporting views;
- **Master Data** (`MASTER_DATA_URL`), whose public catalogue holds the OAN
  geography: the locations in the filters and the map boundaries;
- the registry's **IAM** (`IAM_URL`) for login and roles. For UI work without
  one, set `AUTH_ENABLED=false` (never in a deployment).

Container image:

```bash
docker build -t cropsown-registry-dashboard .
docker run --env-file .env.local -p 3000:3000 cropsown-registry-dashboard
```

Register the tile and role with IAM (idempotent), from the same image:

```bash
docker run --rm --env-file .env.local \
  -e IAM_REGISTER_URL=... -e TOKEN_URL=... -e DASHBOARD_CLIENT_SECRET=... \
  -e APP_DESCRIPTION="Crop Sown Dashboard" \
  cropsown-registry-dashboard node iam/register.mjs
```

## Checks

```bash
npm run typecheck
npm run lint
npm run build
```

## Layout

| Path | What |
| --- | --- |
| `app/` | pages, the `/api` mount, map and auth routes |
| `components/crop-sown-dashboard.tsx` | the registry view |
| `components/dashboard-shell.tsx` | header and filter bar |
| `components/registry/`, `components/ethiopia-map.tsx` | panel kit, map, export |
| `server/data/` | chart catalog, `ChartSource` and the cache |
| `server/auth/session.ts`, `proxy.ts` | session and role check |
| `iam/` | IAM catalog and registration script |
| `server/master-data.ts`, `server/geo-catalog.ts`, `server/boundaries.ts` | geography from Master Data: filter catalog and map boundaries |
| Owning registry repository | image verification/build, Helm, environment configuration and deployment |

## Continuous validation

See [ci/README.md](ci/README.md) for Node 24 lint/type checks, IAM tests,
production builds and validation-only Jenkins/GitHub checks.
[docs/ci.md](docs/ci.md) specifies required client-credentials and Master Data
configuration. Publishing and deployment remain with the owning registry.

## Branches, environments and promotion

| Branch | Purpose | Deploys to |
| --- | --- | --- |
| `develop` | Integration branch. Every change is a pull request into `develop`. | New Dev |
| `staging` | What runs on staging. Changes only through a promotion pull request. | staging |
| `main` | Released code; release tags are cut here. Only code staging ran (checked). | prod (ATI), by digest, through cropsown-regsitry's gated operator job |

1. Branch from `develop` (`feat/...`, `fix/...`, `ci/...`, `docs/...`) and open the pull request against `develop`. Merge once the checks are green and the change is reviewed.
2. The merge builds and delivers to New Dev automatically.
3. **Promotion:** a maintainer opens one pull request `develop` → `staging` and merges it with a merge commit (no squash or rebase, so `staging` keeps the commits New Dev ran). The push to `staging` builds and delivers to staging. Staging builds are started only by that push, never by a branch scan.
4. Never commit to `staging` directly. A fix goes into `develop` first and is promoted.
5. Release: pull request `staging` → `main` after staging sign-off, merged with a merge commit, then tag. CI refuses a pull request into `main` from any branch but `staging`, and a `main` whose tree is not the tree of a `staging` commit (`ci/check_promotion.sh`).

Requested protection for `develop` and `staging` (set by an organisation admin): pull request required, checks green, no force push, no deletion. The default branch should be `develop`.

**This repository**

- Jenkins job: OAN Registries & Dashboard » oan_cropsown_dashboard (checks only)
- `develop`: checks; the cropsown-regsitry develop build packages the UI image and deploys it to New Dev
- `staging`: checks; the staging UI is the image pinned in oan-helm `environments/staging/values/cropsown-dashboard.yaml`. Promote together with cropsown-regsitry and repin that value to the image New Dev ran
- `main`: checks plus the production gate (main holds only code staging ran; `reports/release.json` archived). Prod does not rebuild: cropsown-regsitry's operator action `dashboard-ui-promote-main` copies the digest staging runs to `eoan/cropsown-registry/dashboard-ui:main-<commit12>`, and `prod-deploy` delivers and verifies it (cropsown-regsitry `docs/operations/dashboard-production.md`)
- Versions: built by the owning registry pipeline as `dashboard-api` / `dashboard-ui` with the registry's version (`<version>-develop.<build>`)
