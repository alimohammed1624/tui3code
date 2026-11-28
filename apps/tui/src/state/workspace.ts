import { createAttachmentEnvironmentAtoms } from "@t3tools/client-runtime/state/attachments";
import { resolveAssetUrl } from "@t3tools/client-runtime/state/assets";
import { createEnvironmentRpcCommand } from "@t3tools/client-runtime/state/runtime";
import { createTerminalEnvironmentAtoms } from "@t3tools/client-runtime/state/terminal";
import {
  createVcsActionManager,
  createVcsEnvironmentAtoms,
} from "@t3tools/client-runtime/state/vcs";
import {
  type ChatFileAttachment,
  type EnvironmentId,
  PROVIDER_SEND_TURN_SUPPORTED_IMAGE_MIME_TYPES,
  ORCHESTRATION_V2_WS_METHODS,
  type UploadChatImageAttachment,
  WS_METHODS,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import * as NodePath from "node:path";

import { appAtomRegistry, connectionAtomRuntime } from "../connection/runtime.ts";
import { run, type ActionResult } from "./actions.ts";
import { environmentSession } from "./atoms.ts";

export const terminalEnvironment = createTerminalEnvironmentAtoms(connectionAtomRuntime);
export const vcsEnvironment = createVcsEnvironmentAtoms(connectionAtomRuntime);
export const vcsActionManager = createVcsActionManager(connectionAtomRuntime);
const attachmentEnvironment = createAttachmentEnvironmentAtoms(connectionAtomRuntime);

export const searchProjectEntries = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "tui:projects:search-entries",
  tag: WS_METHODS.projectsSearchEntries,
});

export const listProjectEntries = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "tui:projects:list-entries",
  tag: WS_METHODS.projectsListEntries,
});

export const readProjectFile = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "tui:projects:read-file",
  tag: WS_METHODS.projectsReadFile,
});

export const searchProjectContents = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "tui:projects:search-contents",
  tag: WS_METHODS.projectsSearchContents,
});

export const searchThreads = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "tui:orchestration:search-threads",
  tag: ORCHESTRATION_V2_WS_METHODS.searchThreads,
});

export const writeProjectFile = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "tui:projects:write-file",
  tag: WS_METHODS.projectsWriteFile,
});

/** The connection's HTTP origin; its atom streams, so it is followed until it has a value. */
function preparedConnection(environmentId: EnvironmentId) {
  const atom = environmentSession.preparedConnectionValueAtom(environmentId);
  return new Promise<{ readonly httpBaseUrl: string } | null>((resolve) => {
    let release = () => {};
    const timer = setTimeout(() => {
      release();
      resolve(null);
    }, 5000);
    release = appAtomRegistry.subscribe(
      atom,
      (value) => {
        if (Option.isNone(value)) return;
        clearTimeout(timer);
        queueMicrotask(release);
        resolve(value.value);
      },
      { immediate: true },
    );
  });
}

export type TurnAttachment = UploadChatImageAttachment | ChatFileAttachment;

const MIME_BY_EXTENSION: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".txt": "text/plain",
  ".md": "text/markdown",
  ".json": "application/json",
  ".pdf": "application/pdf",
  ".csv": "text/csv",
  ".log": "text/plain",
};

function mimeTypeFor(path: string): string {
  return MIME_BY_EXTENSION[NodePath.extname(path).toLowerCase()] ?? "application/octet-stream";
}

function isSupportedImage(mimeType: string): boolean {
  return (PROVIDER_SEND_TURN_SUPPORTED_IMAGE_MIME_TYPES as ReadonlyArray<string>).includes(
    mimeType,
  );
}

/**
 * Reads a local file and turns it into what a turn can carry: images travel inline, other files
 * go through the server's one-time upload URL like the mobile app's.
 */
export async function prepareAttachment(
  environmentId: EnvironmentId,
  path: string,
): Promise<ActionResult<TurnAttachment>> {
  const file = Bun.file(path);
  if (!(await file.exists())) return { ok: false, error: `No file at ${path}.` };
  const name = NodePath.basename(path);
  const mimeType = mimeTypeFor(path);
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes.byteLength === 0) return { ok: false, error: `${name} is empty.` };
  if (isSupportedImage(mimeType)) {
    return {
      ok: true,
      value: {
        type: "image",
        name,
        mimeType,
        sizeBytes: bytes.byteLength,
        dataUrl: `data:${mimeType};base64,${Buffer.from(bytes).toString("base64")}`,
      },
    };
  }
  const created = await run(attachmentEnvironment.createUploadUrl, {
    environmentId,
    input: { type: "file", name, mimeType, sizeBytes: bytes.byteLength },
  });
  if (!created.ok) return created;
  const connection = await preparedConnection(environmentId);
  const url =
    connection === null ? null : resolveAssetUrl(connection.httpBaseUrl, created.value.relativeUrl);
  if (url === null) return { ok: false, error: "The server is not connected." };
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": mimeType },
    body: bytes,
  });
  if (!response.ok) {
    return { ok: false, error: `Upload failed for ${name} (${response.status}).` };
  }
  return {
    ok: true,
    value: {
      type: "file",
      id: created.value.attachmentId as ChatFileAttachment["id"],
      name,
      mimeType,
      sizeBytes: bytes.byteLength,
    },
  };
}
