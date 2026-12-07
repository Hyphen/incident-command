---
title: Store adapters
navTitle: Store adapters
description: How the DocumentStore interface works, how the memory, PostgreSQL and MongoDB adapters implement it, and how to add and test a new adapter.
order: 2
---

This page is for contributors. Incident Command keeps all data in a small document store. An adapter connects that store to one database. This page tells how the adapters work and how to add one. The paths are relative to `packages/app`.

For the database settings that an operator uses, read [Databases](/docs/operate/databases/).

## The DocumentStore interface

`src/lib/store/types.ts` holds the interface. Each document is a plain JSON object with a string `id`. Each collection has a name from `COLLECTIONS`, for example `services`, `incidents` or `members`.

| Method                                  | What it does                                                                                                        |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `connect()`                             | Makes the tables or collections and the indexes, if they do not exist. The server calls it at each start.         |
| `disconnect()`                          | Closes the connection.                                                                                              |
| `ping()`                                | Resolves when the database answers. Rejects otherwise.                                                              |
| `find(collection, query?, options?)`    | Returns the documents that match the query.                                                                         |
| `get(collection, id, options?)`         | Returns one document, or `undefined`.                                                                               |
| `count(collection, query?, options?)`   | Counts the documents that match. It ignores `limit` and `offset`.                                                   |
| `insert(collection, doc)`               | Adds a document. It throws `ConflictError` for a duplicate `id` or a duplicate value in a unique index.             |
| `update(collection, doc, options?)`     | Replaces a document. It returns `undefined` when the document does not exist or does not match `options.where`.     |
| `delete(collection, id)`                | Removes one document. It returns `true` when the document existed.                                                  |
| `deleteMany(collection, query)`         | Removes the documents that match. It returns the number of removed documents.                                       |

The `kind` property names the adapter, for example `postgres`. The `/healthz` response shows it in `store.kind`.

### Queries

A `Query` has `where`, `sort`, `limit` and `offset`. Each condition in `where` has a field, an operator and a value. The operators are `eq`, `ne`, `gt`, `gte`, `lt`, `lte` and `in`. All conditions must match.

These rules are the same in each adapter:

- `eq null` matches a `null` field and a document that does not have the field.
- `ne` also matches a document that does not have the field.
- A range operator (`gt`, `gte`, `lt`, `lte`) never matches a document that does not have the field.
- A sort on numbers is numeric, not by text.
- Sort only on fields that each document has. Adapters do not put the documents without the field in the same position.

### Updates

`update` replaces the full document. A field that the new document does not have goes away.

With `options.where`, the update is conditional. The adapter replaces the document only when the stored version matches each condition. The services use this for optimistic concurrency, for example when two editors review the same draft.

### Indexes

Only `CachedStore` reads the read options (`{ consistent: true }`). It does not give them to the adapter, so an adapter can ignore that parameter.

`INDEXES` in `types.ts` lists the secondary indexes of each collection. An index with `unique: true` must refuse a duplicate value with `ConflictError`, on `insert` and on `update`. The memory adapter also obeys the unique indexes, so all adapters behave the same.

## The adapters in the repository

| Adapter    | File                          | How it keeps the data                                                                                                    |
| ---------- | ----------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| Memory     | `src/lib/store/memory.ts`     | A map for each collection in the process. It uses `applyQuery()` and `matchesQuery()` from `query.ts`. The data goes away at a restart. |
| PostgreSQL | `src/lib/store/postgres.ts`   | One table for each collection, named with the prefix from `DATABASE_TABLE_PREFIX` (default `ic_`). Each table has `id TEXT PRIMARY KEY` and `data JSONB`. Queries become SQL on the JSONB fields. |
| MongoDB    | `src/lib/store/mongo.ts`      | One collection for each collection name. The adapter writes `id` as `_id` too, and removes `_id` from each document that it reads. |

`query.ts` holds the reference rules for conditions and sorts. An adapter that cannot run a query in the database can use these functions.

An adapter can also move old data in `connect()`. For example, the PostgreSQL adapter renames old fields from an earlier release.

## How the server selects an adapter

1. `loadConfig()` in `src/lib/config.ts` reads `STORE`. Without `STORE`, `detectStoreKind()` reads the scheme of `DATABASE_URI`:
   - No value or `memory:` gives `memory`.
   - `postgres:` or `postgresql:` gives `postgres`.
   - `mongodb:` or `mongodb+srv:` gives `mongo`.
   - Each other scheme stops the start with an error.
2. `createBaseStore()` in `src/lib/store/factory.ts` makes the adapter. It loads the PostgreSQL and MongoDB adapters with a dynamic `import()`, so a server loads only the driver that it uses.
3. `createStore()` wraps the adapter in a `CachedStore`.

## The CachedStore wrapper

`CachedStore` in `src/lib/store/cached.ts` wraps each adapter. Thus a new adapter gets the cache with no work.

- It keeps the reads of the public collections in memory, for example `settings`, `services` and `incidents`. `DEFAULT_CACHED_COLLECTIONS` lists them.
- A cached read stays fresh for `CACHE_TTL`. After that time, the next read goes to the adapter.
- For a cached collection, when the adapter fails, the wrapper returns the last known value. Thus the status page stays online when the database is offline.
- A write goes directly to the adapter and marks the cached reads of that collection stale.
- A read with `{ consistent: true }` always goes to the adapter.

An adapter must throw when the database is not available. Do not return empty results in that case, because the wrapper then caches them.

## Add an adapter

1. Make `src/lib/store/<name>.ts` with a class that implements `DocumentStore`.
2. In `connect()`, make a table or collection for each name in `COLLECTIONS`, and an index for each entry in `INDEXES`. Make `connect()` safe to run at each start.
3. Throw `ConflictError` from `src/lib/errors.ts` for a duplicate `id` or a duplicate unique value.
4. Add the kind to `StoreKind` and to the `STORE` values in `src/lib/config.ts`. If the database has its own URI scheme, add the scheme to `detectStoreKind()`.
5. Add a `case` to `createBaseStore()`. Load the adapter with a dynamic `import()`. Without the `case`, the server uses the memory store and shows no error.
6. Add the test file. See [Run the contract tests](#run-the-contract-tests).
7. Update [Databases](/docs/operate/databases/) and [Environment variables](/docs/reference/environment-variables/).

## Run the contract tests

`test/store/contract.ts` exports `runStoreContract()`. It holds the tests that each adapter must pass: insert and get, conflicts, unique indexes, conditional updates, field removal, deletes, each operator, the `null` rules, sorts, pages, counts and the isolation of collections.

Call it in a `describe` block. The function that you give must return a connected, empty store for each test:

```ts
import { MyStore } from "@/lib/store/my-store";
import { runStoreContract } from "./contract";

describe("MyStore", () => {
	let store: MyStore;

	beforeEach(async () => {
		store = new MyStore(/* options for an empty test database */);
		await store.connect();
	});

	afterEach(async () => {
		await store.disconnect();
	});

	runStoreContract(() => store);
});
```

Obey these rules for the tests:

- Use no external service. The PostgreSQL tests use [PGlite](https://pglite.dev) in the process. The MongoDB tests use [mongodb-memory-server](https://github.com/typegoose/mongodb-memory-server). Use an in-process server or an emulator in the same way.
- Empty the database before each test. For example, `test/store/postgres.test.ts` drops and makes the schema again.
- Compare the query results with `MemoryStore`. `test/store/postgres.test.ts` and `test/store/mongo.test.ts` run a list of queries on the two stores and expect the same results.
- Keep the coverage of `src` at 100%. Add tests for the code that only your adapter has. An example is the code that changes a database error into a `ConflictError`.

Run the tests from the repository root with `pnpm test`.
