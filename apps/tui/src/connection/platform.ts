import * as NodeOS from "node:os";

import { TokenStore } from "@t3tools/client-runtime/authorization";
import {
  ConnectionBlockedError,
  ConnectionTransientError,
  Connectivity,
  CredentialStore,
  ProfileStore,
  PullRequestRoutingPermissions,
  Wakeups,
  makePullRequestRoutingPermissions,
} from "@t3tools/client-runtime/connection";
import {
  ClientCapabilities,
  Persistence,
  PlatformConnectionSource,
  putRemoteDpopTokenInCatalog,
  registerConnectionInCatalog,
  removeCatalogValue,
  removeConnectionFromCatalog,
  replaceCatalogValue,
  setConnectionEnabledInCatalog,
  setRoutesInCatalog,
} from "@t3tools/client-runtime/platform";
import { ManagedRelay } from "@t3tools/client-runtime/relay";
import { layerRemoteHttpClient } from "@t3tools/client-runtime/rpc";
import type { AuthClientPresentationMetadata } from "@t3tools/contracts";
import { RelayWebClientId } from "@t3tools/contracts/relay";
import * as Context from "effect/Context";
import * as Digest from "effect/crypto/Digest";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as Socket from "effect/socket/Socket";

import { APP_NAME, APP_VERSION } from "../config.ts";
import * as CatalogStore from "./catalogStore.ts";

function targetPersistenceError(
  operation: Persistence.ConnectionPersistenceError["operation"],
  error: ConnectionTransientError,
) {
  return new Persistence.ConnectionPersistenceError({ operation, message: error.message });
}

function hostOs(): AuthClientPresentationMetadata["os"] {
  switch (NodeOS.platform()) {
    case "darwin":
      return "macOS";
    case "win32":
      return "Windows";
    case "linux":
      return "Linux";
    default:
      return undefined;
  }
}

export const clientMetadata: AuthClientPresentationMetadata = {
  label: APP_NAME,
  deviceType: "desktop",
  ...(hostOs() ? { os: hostOs()! } : {}),
  surface: "cli",
  appVersion: APP_VERSION,
};

const layerStorage = Layer.effectContext(
  Effect.gen(function* () {
    const catalog = yield* CatalogStore.make();
    const githubRoutingPermissions = yield* makePullRequestRoutingPermissions({
      read: catalog.read.pipe(Effect.map((document) => document.githubRoutingPermissions ?? [])),
      write: (githubRoutingPermissions) =>
        catalog.update((document) => ({ ...document, githubRoutingPermissions })),
    });
    const targetStore = Persistence.ConnectionTargetStore.of({
      list: catalog.read.pipe(
        Effect.map((document) => document.targets),
        Effect.mapError((error) => targetPersistenceError("list-targets", error)),
      ),
      listDisabled: catalog.read.pipe(
        Effect.map((document) => document.disabledEnvironmentIds),
        Effect.mapError((error) => targetPersistenceError("list-disabled-targets", error)),
      ),
    });
    const registrationStore = Persistence.ConnectionRegistrationStore.of({
      register: Effect.fn("Persistence.ConnectionRegistrationStore.register")(
        (registration, routes) =>
          catalog
            .update((document) => registerConnectionInCatalog(document, registration, routes))
            .pipe(Effect.mapError((error) => targetPersistenceError("register-connection", error))),
      ),
      setRoutes: Effect.fn("Persistence.ConnectionRegistrationStore.setRoutes")(
        (environmentId, routes) =>
          catalog
            .update((document) => setRoutesInCatalog(document, environmentId, routes))
            .pipe(
              Effect.mapError((error) => targetPersistenceError("set-connection-routes", error)),
            ),
      ),
      remove: Effect.fn("Persistence.ConnectionRegistrationStore.remove")((environmentId) =>
        catalog
          .update((document) => removeConnectionFromCatalog(document, environmentId))
          .pipe(Effect.mapError((error) => targetPersistenceError("remove-connection", error))),
      ),
      setEnabled: Effect.fn("Persistence.ConnectionRegistrationStore.setEnabled")(
        (environmentId, enabled) =>
          catalog
            .update((document) => setConnectionEnabledInCatalog(document, environmentId, enabled))
            .pipe(
              Effect.mapError((error) => targetPersistenceError("set-connection-enabled", error)),
            ),
      ),
    });
    const profileStore = ProfileStore.make({
      get: (connectionId) =>
        catalog.read.pipe(
          Effect.map((document) =>
            Option.fromUndefinedOr(
              document.profiles.find((candidate) => candidate.connectionId === connectionId),
            ),
          ),
        ),
      put: (profile) =>
        catalog.update((document) => ({
          ...document,
          profiles: replaceCatalogValue(document.profiles, (value) => value.connectionId, profile),
        })),
      remove: (connectionId) =>
        catalog.update((document) => ({
          ...document,
          profiles: removeCatalogValue(
            document.profiles,
            (value) => value.connectionId,
            connectionId,
          ),
        })),
    });
    const credentialStore = CredentialStore.make({
      get: (connectionId) =>
        catalog.read.pipe(
          Effect.map((document) =>
            Option.fromUndefinedOr(
              document.credentials.find((entry) => entry.connectionId === connectionId)?.credential,
            ),
          ),
        ),
      put: (connectionId, credential) =>
        catalog.update((document) => ({
          ...document,
          credentials: replaceCatalogValue(document.credentials, (value) => value.connectionId, {
            connectionId,
            credential,
          }),
        })),
      remove: (connectionId) =>
        catalog.update((document) => ({
          ...document,
          credentials: removeCatalogValue(
            document.credentials,
            (value) => value.connectionId,
            connectionId,
          ),
        })),
    });
    const remoteTokenStore = TokenStore.make({
      get: (environmentId) =>
        catalog.read.pipe(
          Effect.map((document) =>
            Option.fromUndefinedOr(
              document.remoteDpopTokens.find((token) => token.environmentId === environmentId),
            ),
          ),
        ),
      put: (token) => catalog.update((document) => putRemoteDpopTokenInCatalog(document, token)),
      remove: (environmentId) =>
        catalog.update((document) => ({
          ...document,
          remoteDpopTokens: removeCatalogValue(
            document.remoteDpopTokens,
            (value) => value.environmentId,
            environmentId,
          ),
        })),
    });
    return Context.make(Persistence.ConnectionTargetStore, targetStore).pipe(
      Context.add(PullRequestRoutingPermissions, githubRoutingPermissions),
      Context.add(Persistence.ConnectionRegistrationStore, registrationStore),
      Context.add(ProfileStore.ConnectionProfileStore, profileStore),
      Context.add(CredentialStore.ConnectionCredentialStore, credentialStore),
      Context.add(TokenStore.RemoteDpopAccessTokenStore, remoteTokenStore),
    );
  }),
);

const none = <A>() =>
  Effect.fn("TuiEnvironmentCacheStore.load")(function* (..._args: ReadonlyArray<unknown>) {
    return yield* Effect.succeedNone as Effect.Effect<Option.Option<A>>;
  });
const ignore = Effect.fn("TuiEnvironmentCacheStore.write")(function* (
  ..._args: ReadonlyArray<unknown>
) {
  return yield* Effect.void;
});

/** Snapshots are always fetched fresh; a terminal session is short-lived. */
const layerEnvironmentCache = Layer.succeed(
  Persistence.EnvironmentCacheStore,
  Persistence.EnvironmentCacheStore.of({
    loadShell: none(),
    saveShell: ignore,
    loadThread: none(),
    saveThread: ignore,
    removeThread: ignore,
    loadServerConfig: none(),
    saveServerConfig: ignore,
    loadVcsRefs: none(),
    saveVcsRefs: ignore,
    removeVcsRefs: ignore,
    clearVcsRefs: ignore,
    clear: ignore,
  }),
);

const layerConnectivity = Connectivity.layer({
  status: Effect.succeed("unknown"),
  changes: Stream.never,
});

const layerWakeups = Wakeups.layer({ changes: Stream.never });

const unsupported = (feature: string) =>
  new ConnectionBlockedError({
    reason: "unsupported",
    detail: `${feature} is not available in ${APP_NAME}.`,
  });

const layerCapabilities = Layer.mergeAll(
  Layer.succeed(
    ClientCapabilities.CloudSession,
    ClientCapabilities.CloudSession.of({
      identity: Effect.succeedNone,
      clerkToken: Effect.fail(unsupported("T3 Connect")),
    }),
  ),
  Layer.succeed(
    ClientCapabilities.PrimaryEnvironmentAuth,
    ClientCapabilities.PrimaryEnvironmentAuth.of({ bearerToken: Effect.succeedNone }),
  ),
  Layer.succeed(
    ClientCapabilities.RelayDeviceIdentity,
    ClientCapabilities.RelayDeviceIdentity.of({ deviceId: Effect.succeedNone }),
  ),
  Layer.succeed(
    ClientCapabilities.ClientPresentation,
    ClientCapabilities.ClientPresentation.of({ metadata: clientMetadata }),
  ),
  Layer.succeed(
    ClientCapabilities.SshEnvironmentGateway,
    ClientCapabilities.SshEnvironmentGateway.of({
      provision: Effect.fn("TuiSshEnvironmentGateway.provision")(function* () {
        return yield* unsupported("SSH");
      }),
      prepare: Effect.fn("TuiSshEnvironmentGateway.prepare")(function* () {
        return yield* unsupported("SSH");
      }),
      disconnect: Effect.fn("TuiSshEnvironmentGateway.disconnect")(function* () {
        return yield* Effect.void;
      }),
    }),
  ),
);

const layerPlatformConnectionSource = Layer.succeed(
  PlatformConnectionSource.PlatformConnectionSource,
  PlatformConnectionSource.PlatformConnectionSource.of({ registrations: Stream.empty }),
);

const layerHttpClient = layerRemoteHttpClient(fetch);

/**
 * No proof key: pairing falls back to a plain bearer session, which the catalog keeps.
 */
const layerDpopSigner = Layer.succeed(
  ManagedRelay.ManagedRelayDpopSigner,
  ManagedRelay.ManagedRelayDpopSigner.of({
    thumbprint: Effect.fail(
      new ManagedRelay.ManagedRelayDpopKeyLoadError({
        keyStore: "indexed-db",
        cause: new Error("TUI3 Code has no DPoP key store."),
      }),
    ),
    createProof: Effect.fn("TuiDpopSigner.createProof")(function* (input) {
      return yield* new ManagedRelay.ManagedRelayDpopProofCreationError({
        method: input.method,
        url: input.url,
        cause: new Error("TUI3 Code has no DPoP key store."),
      });
    }),
  }),
);

/** Relay discovery stays idle: the TUI has no T3 Connect session. */
const layerRelay = ManagedRelay.layer({
  relayUrl: "http://relay.invalid",
  clientId: RelayWebClientId,
}).pipe(Layer.provide(layerHttpClient), Layer.provideMerge(layerDpopSigner));

export const layer = Layer.mergeAll(
  layerStorage,
  layerEnvironmentCache,
  layerConnectivity,
  layerWakeups,
  layerCapabilities,
  layerPlatformConnectionSource,
  layerRelay,
  layerHttpClient,
  Socket.layerWebSocketConstructorGlobal,
  SecureRandom.layerWebCrypto,
  Digest.layerWebCrypto,
);
