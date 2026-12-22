# Functional test coverage

The new suites cover review validation, review persistence and pagination, concurrent ingest replay, and HTTP responses from the system controller.

Run from `backend`.

```powershell
.\node_modules\.bin\vitest.cmd run test/reviews.behavior.test.ts test/system.http.test.ts
```

The PostgreSQL suite is opt-in. Set `TEST_DATABASE_URL` to a disposable PostgreSQL 13+ database with permission to create schemas, then run

```powershell
$env:TEST_DATABASE_URL = 'postgres://user:password@localhost:5432/test_db'
.\node_modules\.bin\vitest.cmd run test/reviews.postgres.test.ts
Remove-Item Env:TEST_DATABASE_URL
```

Each database test creates a uniquely named schema, applies the initial migration there, and drops the schema afterward. The suite skips when `TEST_DATABASE_URL` is absent and never falls back to the application database settings.

The concurrent test exercises two ingest operations with the same idempotency key. It does not cover every possible concurrent operation. HTTP checks mount the system controller separately. Review persistence checks call the service directly.
