import { Connection } from "@t3tools/client-runtime/connection";
import { PullRequestDiffLoader } from "@t3tools/client-runtime/state/pull-requests";
import { ShellSnapshotLoader } from "@t3tools/client-runtime/state/shell";
import {
  BoundedThreadSnapshotLoader,
  ThreadHistoryController,
} from "@t3tools/client-runtime/state/threads";
import * as Layer from "effect/Layer";
import { Atom, AtomRegistry } from "effect/reactivity";

import * as ConnectionPlatform from "./platform.ts";

export const appAtomRegistry = AtomRegistry.make();

const layerSnapshotLoader = Layer.mergeAll(
  PullRequestDiffLoader.layer,
  BoundedThreadSnapshotLoader.layer,
  ShellSnapshotLoader.layer,
  ThreadHistoryController.layer,
);

export const layerConnection = layerSnapshotLoader.pipe(
  Layer.provideMerge(
    // Full provider catalogs arrive with the server config, so the model picker needs no extra fetch.
    Connection.layerWithOptions({ providerStatusDeltas: true }),
  ),
  Layer.provideMerge(ConnectionPlatform.layer),
);

export const connectionAtomRuntime = Atom.runtime(layerConnection);
