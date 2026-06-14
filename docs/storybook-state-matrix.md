# Storybook State Matrix

Maps every meaningful UI state to its story, the mock configuration driving it, and what a reviewer should observe.

---

## Employee view (`Features/EmployeeView`)

| State                             | Story                        | Mock config                                                   | What to observe                                                                                                   |
| --------------------------------- | ---------------------------- | ------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| **Loading**                       | `Loading`                    | `GET /api/hcm/balances` never resolves                        | Spinner / loading skeleton; no balance rows visible                                                               |
| **Empty**                         | `Empty`                      | Corpus returns `[]`; employee `emp-99` has no locations       | "No balances found" empty state; no balance rows                                                                  |
| **Normal (multi-location)**       | `Normal`                     | Default `FULL_SEED`; `emp-3` has three location rows          | Three rows (loc-us, loc-eu, loc-apac) each with correct available days and `asOf`                                 |
| **Stale**                         | `Stale`                      | Corpus returns `asOf` 60 s in the past                        | ⚠ stale indicator on each cell; selecting one shows form normally                                                 |
| **Optimistic pending**            | `OptimisticPending`          | `POST /api/hcm/balance` never resolves                        | Balance decrements immediately; "Submitting…" pending banner; submit button disabled                              |
| **Approved (confirmed)**          | `Approved`                   | Default seed (no failures)                                    | After submit: banner disappears, confirmed banner appears with updated remaining balance                          |
| **Rolled back (HCM rejected)**    | `RolledBack`                 | `POST /api/hcm/balance` returns 409 `insufficient_balance`    | Balance restores to pre-submit value; red rollback banner with retry button                                       |
| **Silent-wrong recovered**        | `SilentWrongRecovered`       | `silentWrong` flag: HCM returns 200 but applies no change     | `banner-rolled-back` appears; `available-loc-us` shows original value (10), not the falsely-decremented value (7) |
| **Balance refreshed mid-session** | `BalanceRefreshedMidSession` | `BalanceRefreshWrapper` sets QueryClient data +5 after 800 ms | "Balance updated" notice appears while typed input ("3") is preserved in the form                                 |

### Interaction tests (play functions)

| Story                        | What the play function drives             | Key assertion                                                  |
| ---------------------------- | ----------------------------------------- | -------------------------------------------------------------- |
| `OptimisticPending`          | Selects loc-us → types "3" → submits      | `banner-pending` is in DOM                                     |
| `Approved`                   | Full submit flow                          | `banner-confirmed` is in DOM                                   |
| `RolledBack`                 | Full submit flow (write returns 409)      | `banner-rolled-back` is in DOM                                 |
| `SilentWrongRecovered`       | Full submit flow (silent-wrong seed)      | `banner-rolled-back` + `available-loc-us` shows "10" (not "7") |
| `BalanceRefreshedMidSession` | Types "3" → waits for cache update notice | `balance-updated-notice` in DOM; `days-input` value still 3    |

---

## Manager view (`Features/ManagerView`)

| State                                 | Story                           | Mock config                                                    | What to observe                                                                                 |
| ------------------------------------- | ------------------------------- | -------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| **Loading**                           | `Loading`                       | `GET /api/hcm/requests` never resolves                         | Loading indicator; no request items                                                             |
| **Empty (no pending)**                | `Empty`                         | `seedRequests([])` — empty request store                       | "No pending requests." empty state; no request items                                            |
| **Normal (list)**                     | `Normal`                        | Default `PENDING_REQUESTS_SEED` (req-1: 3 days, req-2: 2 days) | Two request rows with employee, location, days                                                  |
| **Balance revalidating**              | `BalanceRevalidating`           | `GET /api/hcm/balance` never resolves after request open       | "Validating current balance…" spinner; approve button not yet enabled                           |
| **Approve blocked (insufficient)**    | `ApproveBlocked`                | `emp-1/loc-us` seeded with 2 available, req-1 requests 3       | Balance-insufficient warning visible; approve button disabled                                   |
| **Approved**                          | `Approved`                      | Default seed (balance 10 ≥ req 3)                              | `banner-approved` visible; live balance shows 7 (10 − 3)                                        |
| **Denied**                            | `Denied`                        | Default seed                                                   | `banner-denied` visible; live balance unchanged (10)                                            |
| **HCM rejected on approve**           | `HCMRejectedOnApprove`          | `POST /api/hcm/balance` returns 409                            | `banner-rolled-back` visible; no false approval                                                 |
| **Silent-wrong on approve recovered** | `SilentWrongOnApproveRecovered` | `silentWrong` flag                                             | `banner-rolled-back` visible; `live-balance` shows "10" (authoritative), not the optimistic "7" |

### Interaction tests (play functions)

| Story                           | What the play function drives                    | Key assertion                                                    |
| ------------------------------- | ------------------------------------------------ | ---------------------------------------------------------------- |
| `BalanceRevalidating`           | Opens req-1                                      | `balance-revalidating` is in DOM                                 |
| `ApproveBlocked`                | Opens req-1 (balance insufficient)               | `balance-insufficient-warning` in DOM; `approve-button` disabled |
| `Approved`                      | Opens req-1 → waits for enabled → clicks Approve | `banner-approved` in DOM                                         |
| `Denied`                        | Opens req-1 → clicks Deny                        | `banner-denied` in DOM                                           |
| `HCMRejectedOnApprove`          | Opens req-1 → clicks Approve (write 409)         | `banner-rolled-back` in DOM; no `banner-approved`                |
| `SilentWrongOnApproveRecovered` | Opens req-1 → clicks Approve (silent-wrong)      | `banner-rolled-back` in DOM; `live-balance` shows "10"           |

---

## Running Storybook

```bash
# Interactive dev server (hot reload, http://localhost:6006)
npm run storybook

# Build static Storybook
npm run build-storybook

# Run interaction tests headless (requires built Storybook + server running at :6006)
npm run test-storybook
```

## CI flow

```bash
npm run build-storybook          # produces storybook-static/
npx http-server storybook-static -p 6006 --silent &
npx wait-on http://localhost:6006
npm run test-storybook -- --url http://localhost:6006
```

## Deployed Storybook

Storybook is served at `http://localhost:6006` in development. For deployed builds, configure Chromatic or Vercel static hosting and update this section with the URL.
