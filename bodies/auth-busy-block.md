## What

a locked agent.db shouldn't block my account in every session

When another omp process briefly locks `agent.db`, a signed-in account is no longer blocked for five minutes in every running session.

| While `agent.db` is locked | `main` | This PR |
|---|---|---|
| Stored token is still valid | request fails, account blocked for 5 min | request is served |
| Token needs a refresh | request fails, account blocked for 5 min | request fails with a retryable error, no block |
| Refresh fails because the provider is down | account blocked for 5 min | unchanged |

- **No false block:** a locked local database says nothing about the account, so it no longer writes the block that all sessions share.
- **Fewer locks:** saving a credential that is already stored now only reads. When a write is needed, every check runs again under the lock.

**Not covered:** the "usage depleted" wording of the preflight error, which the issue also asks about, and a lock on a remote auth broker's own database, which reaches the client as a plain HTTP 500.

## Why

Related: #23751

The approach, skipping the block and reading before locking, was suggested by @mttzzz in the issue.

## Testing

Two new tests lock the database from a second connection, with a valid token and with one that needs a refresh. A third makes only the save hit the lock. All three fail on `main`. A fourth checks that a provider outage still blocks the account.

```sh
cd packages/ai && bun test test/auth-storage-oauth-refresh-race.test.ts
```

---

- [x] `bun check` passes
- [x] Tested locally
- [x] CHANGELOG updated with the required attribution (if user-facing; internal issue fixes use issue links, external contributions add the PR link and contributor credit after creation)
