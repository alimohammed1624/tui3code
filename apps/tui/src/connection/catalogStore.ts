import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

import {
  ConnectionCatalogDocument,
  type ConnectionCatalogDocument as ConnectionCatalogDocumentType,
  EMPTY_CONNECTION_CATALOG_DOCUMENT,
} from "@t3tools/client-runtime/platform";
import { ConnectionTransientError } from "@t3tools/client-runtime/connection";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import { configDir } from "../config.ts";

const ConnectionCatalogDocumentJson = Schema.fromJsonString(ConnectionCatalogDocument);
const decodeCatalog = Schema.decodeEffect(ConnectionCatalogDocumentJson);
const encodeCatalog = Schema.encodeEffect(ConnectionCatalogDocumentJson);

function catalogError(operation: string, cause: unknown) {
  return new ConnectionTransientError({
    reason: "remote-unavailable",
    detail: `Could not ${operation} the TUI connection catalog: ${String(cause)}`,
  });
}

export interface CatalogStore {
  readonly read: Effect.Effect<ConnectionCatalogDocumentType, ConnectionTransientError>;
  readonly update: (
    transform: (catalog: ConnectionCatalogDocumentType) => ConnectionCatalogDocumentType,
  ) => Effect.Effect<void, ConnectionTransientError>;
}

export const catalogPath = () => NodePath.join(configDir(), "connections.json");

export const make = Effect.fn("tui.connectionStorage.makeCatalogStore")(function* () {
  const path = catalogPath();
  const state = yield* Ref.make<Option.Option<ConnectionCatalogDocumentType>>(Option.none());
  const lock = yield* Semaphore.make(1);

  const loadUnlocked = Effect.gen(function* () {
    const cached = yield* Ref.get(state);
    if (Option.isSome(cached)) return cached.value;
    const raw = yield* Effect.tryPromise({
      try: () => NodeFSP.readFile(path, "utf8"),
      catch: (cause) => catalogError("load", cause),
    }).pipe(Effect.orElseSucceed(() => null));
    const catalog =
      raw === null || raw.trim() === ""
        ? EMPTY_CONNECTION_CATALOG_DOCUMENT
        : yield* decodeCatalog(raw).pipe(
            Effect.catch((error) =>
              Effect.logWarning("Discarding corrupt TUI connection catalog", error).pipe(
                Effect.as(EMPTY_CONNECTION_CATALOG_DOCUMENT),
              ),
            ),
          );
    yield* Ref.set(state, Option.some(catalog));
    return catalog;
  });

  const write = Effect.fn("tui.connectionStorage.writeCatalog")(function* (
    next: ConnectionCatalogDocumentType,
  ) {
    const encoded = yield* encodeCatalog(next).pipe(
      Effect.mapError((cause) => catalogError("encode", cause)),
    );
    yield* Effect.tryPromise({
      try: async () => {
        await NodeFSP.mkdir(NodePath.dirname(path), { recursive: true, mode: 0o700 });
        const temporary = `${path}.${process.pid}.tmp`;
        await NodeFSP.writeFile(temporary, encoded, { mode: 0o600 });
        await NodeFSP.rename(temporary, path);
      },
      catch: (cause) => catalogError("save", cause),
    });
  });

  const read = lock.withPermits(1)(loadUnlocked);
  const update: CatalogStore["update"] = (transform) =>
    lock.withPermits(1)(
      Effect.gen(function* () {
        const next = transform(yield* loadUnlocked);
        yield* write(next);
        yield* Ref.set(state, Option.some(next));
      }),
    );

  return { read, update } satisfies CatalogStore;
});
