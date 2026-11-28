import {
  BearerConnectionCredential,
  BearerConnectionProfile,
  BearerConnectionRegistration,
  BearerConnectionTarget,
  ConnectionBlockedError,
  ConnectionOnboarding,
  EnvironmentRegistry,
  mapRemoteEnvironmentError,
} from "@t3tools/client-runtime/connection";
import { fetchRemoteSessionState } from "@t3tools/client-runtime/authorization";
import {
  deriveWsBaseUrl,
  fetchRemoteEnvironmentDescriptor,
  normalizeHttpBaseUrl,
} from "@t3tools/client-runtime/environment";
import {
  createAtomCommandScheduler,
  createRuntimeCommand,
} from "@t3tools/client-runtime/state/runtime";
import * as Effect from "effect/Effect";

import { connectionAtomRuntime } from "./runtime.ts";

const onboardingScheduler = createAtomCommandScheduler();

export const connectPairingUrl = createRuntimeCommand(connectionAtomRuntime, {
  label: "tui:connection:connect-pairing-url",
  scheduler: onboardingScheduler,
  concurrency: {
    mode: "singleFlight",
    key: (input: { readonly pairingUrl: string }) => input.pairingUrl,
  },
  execute: (input: { readonly pairingUrl: string }) =>
    ConnectionOnboarding.ConnectionOnboarding.pipe(
      Effect.flatMap((onboarding) => onboarding.registerPairing(input)),
    ),
});

/** Saves a server reached with a bearer token the user already has (`t3 auth session issue`). */
export const connectBearerToken = createRuntimeCommand(connectionAtomRuntime, {
  label: "tui:connection:connect-bearer-token",
  scheduler: onboardingScheduler,
  concurrency: { mode: "singleFlight", key: (input: { readonly url: string }) => input.url },
  execute: Effect.fn("tui.connection.connectBearerToken")(function* (input: {
    readonly url: string;
    readonly token: string;
  }) {
    const httpBaseUrl = normalizeHttpBaseUrl(input.url);
    const descriptor = yield* fetchRemoteEnvironmentDescriptor({ httpBaseUrl }).pipe(
      Effect.mapError(mapRemoteEnvironmentError),
    );
    // A token from another server's data folder, or one that expired or was revoked, would
    // otherwise be saved and only show up later as a connection error with no reason.
    const session = yield* fetchRemoteSessionState({ httpBaseUrl, bearerToken: input.token }).pipe(
      Effect.mapError(mapRemoteEnvironmentError),
    );
    if (!session.authenticated) {
      return yield* new ConnectionBlockedError({
        reason: "authentication",
        detail: `${descriptor.label} at ${new URL(httpBaseUrl).origin} rejected this token. Issue one on that server (t3 auth session issue --token-only, with the same --base-dir the server runs with) or use --pair.`,
      });
    }
    const connectionId = `bearer:${descriptor.environmentId}:${new URL(httpBaseUrl).origin}`;
    const registration = new BearerConnectionRegistration({
      target: new BearerConnectionTarget({
        environmentId: descriptor.environmentId,
        label: descriptor.label,
        connectionId,
      }),
      profile: new BearerConnectionProfile({
        connectionId,
        environmentId: descriptor.environmentId,
        label: descriptor.label,
        httpBaseUrl,
        wsBaseUrl: deriveWsBaseUrl(httpBaseUrl),
      }),
      credential: new BearerConnectionCredential({ token: input.token }),
    });
    const registry = yield* EnvironmentRegistry.EnvironmentRegistry;
    yield* registry.register(registration);
    yield* registry.setCompatibility(descriptor.environmentId, null);
    yield* registry
      .setEnabled(descriptor.environmentId, true)
      .pipe(Effect.catchTags({ EnvironmentNotRegisteredError: () => Effect.void }));
    return descriptor.environmentId;
  }),
});
