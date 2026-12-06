import { GRAPH_CONFIG_ENV_KEYS } from "./graph-config";
import { localDocumentStore } from "./local-store";
import { sharepointDocumentStore } from "./sharepoint-store";

export type StorageProvider = "LOCAL" | "SHAREPOINT";

export type DocumentStorePutInput = {
  /** Absolute path of the locally staged, already-verified source file. */
  localPath: string;
  /** Provider-relative destination key/path. */
  storagePath: string;
  /** Expected SHA-256 of the source bytes. */
  sha256: string;
};

export type DocumentStoreStat = {
  sizeBytes: number;
};

/**
 * Backend-neutral document operations. A store never exposes provider URLs;
 * callers only pass keys returned by `put` or stored on the Document row.
 */
export interface DocumentStore {
  readonly provider: StorageProvider;
  put(input: DocumentStorePutInput): Promise<{ key: string }>;
  open(key: string): Promise<ReadableStream<Uint8Array>>;
  stat(key: string): Promise<DocumentStoreStat | null>;
  remove(key: string): Promise<void>;
  healthy(): Promise<boolean>;
  /**
   * Optional path lookup used by resumable operations. It returns only the
   * provider key, never a URL; callers must still verify bytes with `open`.
   */
  findByStoragePath?(storagePath: string): Promise<{ key: string } | null>;
}

export class DocumentStoreNotConfiguredError extends Error {
  constructor(provider: StorageProvider) {
    super(`The ${provider} document store is not configured.`);
    this.name = "DocumentStoreNotConfiguredError";
  }
}

/**
 * SharePoint is selected only when at least one documented Graph variable is
 * present. A partially configured Graph environment therefore selects the
 * remote store and fails closed; it is never silently replaced by LOCAL.
 */
export function getConfiguredStorageProvider(
  env: Record<string, string | undefined> = process.env,
): StorageProvider {
  return Object.values(GRAPH_CONFIG_ENV_KEYS).some((key) => env[key]?.trim())
    ? "SHAREPOINT"
    : "LOCAL";
}

export function getDocumentStore(
  provider: StorageProvider = getConfiguredStorageProvider(),
): DocumentStore {
  if (provider === "LOCAL") return localDocumentStore;
  if (provider === "SHAREPOINT") return sharepointDocumentStore;
  throw new DocumentStoreNotConfiguredError(provider);
}
