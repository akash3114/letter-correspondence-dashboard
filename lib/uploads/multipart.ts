import { Buffer } from "node:buffer";

/**
 * Streaming `multipart/form-data` framing parser.
 *
 * File parts are exposed as Web `ReadableStream`s and are pulled from the
 * request only as the consumer reads them. The parser never buffers a whole
 * file or calls `Request.formData()`; only the current chunk, the undecided
 * boundary tail and the small header/field blocks are retained in memory.
 */

export type MultipartLimits = {
  maxFileBytes: number;
  maxTotalFileBytes: number;
  maxFiles: number;
  maxFieldBytes: number;
  maxHeaderBytes: number;
};

type MultipartPartBase = {
  /** The form field name from `Content-Disposition`. */
  name: string;
  /**
   * `kind` mirrors `type` so callers using either conventional discriminant
   * can narrow the union without an adapter.
   */
  kind: "field" | "file";
};

export type MultipartFieldPart = MultipartPartBase & {
  type: "field";
  kind: "field";
  value: string;
};

export type MultipartFilePart = MultipartPartBase & {
  type: "file";
  kind: "file";
  /** The client-supplied filename, reduced to a safe base name. */
  filename: string;
  /** The part's `Content-Type`, when supplied. */
  contentType?: string;
  /** File bytes, streamed with backpressure; read before asking for the next part. */
  stream: ReadableStream<Uint8Array>;
};

export type MultipartPart = MultipartFieldPart | MultipartFilePart;

type BoundaryKind = "next" | "end";
type BoundarySuffix =
  { kind: BoundaryKind; extra: number } | { kind: "invalid" };

type ContentChunk = {
  value?: Buffer;
  boundary?: BoundaryKind;
};

type FilePartState = {
  part: MultipartFilePart;
  completion: Promise<BoundaryKind | "cancelled">;
};

const CR = 0x0d;
const LF = 0x0a;
const DASH = 0x2d;
const SPACE = 0x20;
const TAB = 0x09;
/** Transport padding is bounded so it cannot grow the undecided buffer. */
const MAX_BOUNDARY_PADDING_BYTES = 64;

const CRLF = Buffer.from("\r\n", "latin1");
const HEADER_END = Buffer.from("\r\n\r\n", "latin1");
const HEADER_NAME = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;

function malformed(message: string): Error {
  return new Error(`Malformed multipart body: ${message}`);
}

/**
 * Splits a header value on semicolons that are outside quoted strings. This is
 * shared by the content-type and content-disposition parsers so quoted
 * boundaries and filenames may contain `;`.
 */
function splitHeaderParameters(value: string): string[] {
  const parts: string[] = [];
  let start = 0;
  let inQuotes = false;
  let escaped = false;

  for (let index = 0; index < value.length; index += 1) {
    const character = value[index];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (inQuotes && character === "\\") {
      escaped = true;
      continue;
    }
    if (character === '"') {
      inQuotes = !inQuotes;
      continue;
    }
    if (character === ";" && !inQuotes) {
      parts.push(value.slice(start, index));
      start = index + 1;
    }
  }

  if (inQuotes) {
    throw malformed("unterminated quoted parameter.");
  }

  parts.push(value.slice(start));
  return parts;
}

/** Removes surrounding quotes and quoted-pair escapes from a parameter value. */
function unquote(value: string): string {
  const trimmed = value.trim();
  if (!trimmed.startsWith('"')) return trimmed;

  let result = "";
  let escaped = false;
  for (let index = 1; index < trimmed.length; index += 1) {
    const character = trimmed[index];
    if (escaped) {
      result += character;
      escaped = false;
      continue;
    }
    if (character === "\\") {
      escaped = true;
      continue;
    }
    if (character === '"') {
      if (trimmed.slice(index + 1).trim() !== "") {
        throw malformed("unexpected characters after a quoted parameter.");
      }
      return result;
    }
    result += character;
  }

  throw malformed("unterminated quoted parameter.");
}

/** Extracts and validates the boundary from a multipart content type. */
export function parseMultipartBoundary(contentType: string): string {
  const parameters = splitHeaderParameters(contentType);
  const mediaType = parameters.shift()?.trim().toLowerCase();
  if (mediaType !== "multipart/form-data") {
    throw new Error(
      "Expected a multipart/form-data request body with a boundary parameter.",
    );
  }

  let boundary: string | undefined;
  for (const parameter of parameters) {
    const equals = parameter.indexOf("=");
    if (equals === -1) {
      throw malformed("invalid content-type parameter.");
    }
    const name = parameter.slice(0, equals).trim().toLowerCase();
    if (name !== "boundary") continue;
    if (boundary !== undefined) {
      throw malformed("duplicate content-type boundary parameter.");
    }
    boundary = unquote(parameter.slice(equals + 1));
  }

  if (!boundary) {
    throw new Error("The multipart request is missing a boundary parameter.");
  }
  if (
    boundary.length > 70 ||
    /[\r\n\u0000-\u001f\u007f]/.test(boundary) ||
    boundary.endsWith(" ")
  ) {
    throw new Error("The multipart request has an invalid boundary parameter.");
  }

  return boundary;
}

/**
 * Reduces a client filename to a safe display/base name. The stored path is
 * still built from sanitized metadata, but stripping separators here prevents
 * hostile names from influencing extension checks or display fields.
 */
export function sanitizeOriginalName(raw: string): string {
  const withoutControls = raw.replace(/[\r\n\u0000]/g, "");
  const segments = withoutControls.split(/[\\/]/);
  return (segments[segments.length - 1] ?? "").trim();
}

function parseHeaders(rawHeaders: Buffer): Map<string, string> {
  const headers = new Map<string, string>();
  if (rawHeaders.length === 0) return headers;

  for (const line of rawHeaders.toString("utf8").split("\r\n")) {
    if (line === "") continue;
    if (/^[ \t]/.test(line)) {
      throw malformed("folded or indented part headers are not supported.");
    }

    const colon = line.indexOf(":");
    if (colon <= 0) {
      throw malformed("part header is missing a colon.");
    }

    const name = line.slice(0, colon);
    if (!HEADER_NAME.test(name)) {
      throw malformed(`invalid part header name "${name}".`);
    }

    const key = name.toLowerCase();
    if (headers.has(key)) {
      throw malformed(`duplicate part header "${name}".`);
    }
    headers.set(key, line.slice(colon + 1).trim());
  }

  return headers;
}

/**
 * Decodes an RFC 5987 `filename*` value (`charset'language'percent-encoded`).
 * Malformed values throw rather than silently downgrading a file to a field.
 */
function decodeExtendedFilename(value: string): string {
  const firstQuote = value.indexOf("'");
  const secondQuote =
    firstQuote === -1 ? -1 : value.indexOf("'", firstQuote + 1);
  if (firstQuote === -1 || secondQuote === -1) {
    throw malformed(
      "invalid filename* parameter (missing charset/language delimiters).",
    );
  }

  const charset = value.slice(0, firstQuote).trim().toLowerCase();
  const encoded = value.slice(secondQuote + 1);
  const bytes: number[] = [];

  for (let index = 0; index < encoded.length; index += 1) {
    const character = encoded[index];
    if (character === "%") {
      const hex = encoded.slice(index + 1, index + 3);
      if (!/^[0-9A-Fa-f]{2}$/.test(hex)) {
        throw malformed("invalid filename* percent encoding.");
      }
      bytes.push(Number.parseInt(hex, 16));
      index += 2;
      continue;
    }

    const code = character.charCodeAt(0);
    if (code > 0x7f) {
      throw malformed("filename* contains a non-ASCII character.");
    }
    bytes.push(code);
  }

  const buffer = Buffer.from(bytes);
  if (charset === "utf-8" || charset === "utf8") {
    try {
      return new TextDecoder("utf-8", { fatal: true }).decode(buffer);
    } catch {
      throw malformed("filename* is not valid UTF-8.");
    }
  }
  if (charset === "iso-8859-1" || charset === "latin1") {
    return buffer.toString("latin1");
  }

  throw malformed(`unsupported filename* charset "${charset}".`);
}

function parseContentDisposition(headers: Map<string, string>): {
  name: string;
  filename?: string;
} {
  const raw = headers.get("content-disposition");
  if (raw === undefined) {
    throw malformed("part is missing its Content-Disposition header.");
  }

  const parameters = splitHeaderParameters(raw);
  const disposition = parameters.shift()?.trim().toLowerCase();
  if (disposition !== "form-data") {
    throw malformed("part Content-Disposition is not form-data.");
  }

  const values = new Map<string, string>();
  for (const parameter of parameters) {
    const equals = parameter.indexOf("=");
    if (equals === -1) {
      throw malformed("invalid Content-Disposition parameter.");
    }
    const name = parameter.slice(0, equals).trim().toLowerCase();
    if (!name || values.has(name)) {
      throw malformed("invalid or duplicate Content-Disposition parameter.");
    }
    values.set(name, unquote(parameter.slice(equals + 1)));
  }

  const name = values.get("name");
  if (!name) {
    throw malformed("part is missing its form field name.");
  }
  if (/[\r\n\u0000]/.test(name)) {
    throw malformed("part form field name contains control characters.");
  }

  const extendedFilename = values.get("filename*");
  const rawFilename =
    extendedFilename !== undefined
      ? decodeExtendedFilename(extendedFilename)
      : values.get("filename");

  if (rawFilename === undefined) return { name };

  const filename = sanitizeOriginalName(rawFilename);
  if (!filename) {
    throw malformed("part filename is empty.");
  }
  return { name, filename };
}

function validateLimits(limits: MultipartLimits): void {
  for (const [name, value] of Object.entries(limits)) {
    if (!Number.isSafeInteger(value) || value < 0) {
      throw new Error(`Invalid multipart limit "${name}".`);
    }
  }
}

class FileByteBudget {
  private used = 0;

  constructor(private readonly maximum: number) {}

  add(bytes: number): void {
    this.used += bytes;
    if (this.used > this.maximum) {
      throw new Error(
        `Files together are larger than the total limit of ${this.maximum} bytes.`,
      );
    }
  }
}

/**
 * Pull source over the request body. It retains only a small boundary-sized
 * tail between reads and a single undecided chunk while classifying a
 * delimiter, so file content is never collected in memory.
 */
class MultipartSource {
  private readonly reader: ReadableStreamDefaultReader<Uint8Array>;
  private readonly boundaryToken: Buffer;
  private readonly contentDelimiter: Buffer;
  private buffer = Buffer.alloc(0);
  private ended = false;
  private cancelled = false;

  constructor(body: ReadableStream<Uint8Array>, boundary: string) {
    this.reader = body.getReader();
    this.boundaryToken = Buffer.from(`--${boundary}`, "latin1");
    this.contentDelimiter = Buffer.concat([CRLF, this.boundaryToken]);
  }

  private async fill(): Promise<boolean> {
    if (this.ended || this.cancelled) return false;

    let result: ReadableStreamReadResult<Uint8Array>;
    try {
      result = await this.reader.read();
    } catch (error) {
      this.ended = true;
      throw error;
    }

    if (result.done) {
      this.ended = true;
      return false;
    }

    const chunk = Buffer.from(result.value);
    this.buffer =
      this.buffer.length === 0 ? chunk : Buffer.concat([this.buffer, chunk]);
    return true;
  }

  async cancel(): Promise<void> {
    if (this.cancelled) return;
    this.cancelled = true;
    try {
      await this.reader.cancel();
    } catch {
      // The body may already be closed or locked by an in-flight read.
    }
    try {
      this.reader.releaseLock();
    } catch {
      // Releasing an already-released reader is harmless.
    }
  }

  /**
   * Classifies what follows a boundary token. Only `--` (closing) or optional
   * transport padding plus CRLF (next part) makes the token a real delimiter;
   * anything else is ordinary file content.
   */
  private async classifySuffix(offset: number): Promise<BoundarySuffix> {
    while (true) {
      if (offset < this.buffer.length && this.buffer[offset] === DASH) {
        if (offset + 1 >= this.buffer.length) {
          if (!(await this.fill())) {
            throw malformed("missing final boundary.");
          }
          continue;
        }
        if (this.buffer[offset + 1] === DASH) {
          return { kind: "end", extra: 2 };
        }
        return { kind: "invalid" };
      }

      let cursor = offset;
      while (
        cursor < this.buffer.length &&
        (this.buffer[cursor] === SPACE || this.buffer[cursor] === TAB)
      ) {
        cursor += 1;
        if (cursor - offset > MAX_BOUNDARY_PADDING_BYTES) {
          throw malformed("boundary padding is too long.");
        }
      }

      if (cursor >= this.buffer.length) {
        if (!(await this.fill())) {
          throw malformed("missing final boundary.");
        }
        continue;
      }

      if (this.buffer[cursor] === CR) {
        if (cursor + 1 >= this.buffer.length) {
          if (!(await this.fill())) {
            throw malformed("missing final boundary.");
          }
          continue;
        }
        if (this.buffer[cursor + 1] === LF) {
          return { kind: "next", extra: cursor + 2 - offset };
        }
      }

      return { kind: "invalid" };
    }
  }

  /** Finds the first boundary at the start of a line, discarding the preamble. */
  async readInitialBoundary(maxPreambleBytes: number): Promise<BoundaryKind> {
    const token = this.boundaryToken;
    let atLineStart = true;
    let discarded = 0;

    const assertPreambleLimit = () => {
      if (discarded + this.buffer.length > maxPreambleBytes) {
        throw malformed(`preamble is larger than ${maxPreambleBytes} bytes.`);
      }
    };

    while (true) {
      let searchFrom = 0;
      while (true) {
        const index = this.buffer.indexOf(token, searchFrom);
        if (index === -1) break;

        if (discarded + index > maxPreambleBytes) {
          throw malformed(`preamble is larger than ${maxPreambleBytes} bytes.`);
        }

        const lineStart =
          index === 0 ? atLineStart : this.buffer[index - 1] === LF;
        if (lineStart) {
          const suffix = await this.classifySuffix(index + token.length);
          if (suffix.kind !== "invalid") {
            this.buffer = this.buffer.subarray(
              index + token.length + suffix.extra,
            );
            return suffix.kind;
          }
        }

        searchFrom = index + 1;
      }

      assertPreambleLimit();

      const keep = token.length - 1;
      if (this.buffer.length > keep) {
        const drop = this.buffer.length - keep;
        discarded += drop;
        atLineStart = this.buffer[drop - 1] === LF;
        this.buffer = this.buffer.subarray(drop);
      }

      if (!(await this.fill())) {
        throw malformed("missing initial boundary.");
      }
    }
  }

  /** Reads one part's header block, bounded by `maxHeaderBytes`. */
  async readHeaders(maxHeaderBytes: number): Promise<Buffer> {
    while (true) {
      // An empty header block is a single CRLF immediately after the boundary.
      if (
        this.buffer.length >= 2 &&
        this.buffer[0] === CR &&
        this.buffer[1] === LF
      ) {
        this.buffer = this.buffer.subarray(2);
        return Buffer.alloc(0);
      }

      const index = this.buffer.indexOf(HEADER_END);
      if (index !== -1) {
        if (index > maxHeaderBytes) {
          throw new Error(
            `Part headers are larger than ${maxHeaderBytes} bytes.`,
          );
        }
        const headers = Buffer.from(this.buffer.subarray(0, index));
        this.buffer = this.buffer.subarray(index + HEADER_END.length);
        return headers;
      }

      if (this.buffer.length >= maxHeaderBytes + HEADER_END.length) {
        throw new Error(
          `Part headers are larger than ${maxHeaderBytes} bytes.`,
        );
      }

      if (!(await this.fill())) {
        throw malformed("missing final boundary while reading part headers.");
      }
    }
  }

  private async readContentChunk(
    token: Buffer,
    maxBytes: number,
    onExceeded: () => Error,
  ): Promise<ContentChunk> {
    while (true) {
      const index = this.buffer.indexOf(token);

      if (index !== -1) {
        const suffix = await this.classifySuffix(index + token.length);

        if (suffix.kind === "invalid") {
          // This looked like a delimiter but its suffix was not valid. Treat
          // the token itself as ordinary content and keep searching.
          const end = index + token.length;
          const chunk = this.buffer.subarray(0, end);
          if (chunk.length > maxBytes) throw onExceeded();
          this.buffer = this.buffer.subarray(end);
          return { value: chunk };
        }

        const chunk = this.buffer.subarray(0, index);
        this.buffer = this.buffer.subarray(index + token.length + suffix.extra);
        if (chunk.length > maxBytes) throw onExceeded();
        return {
          value: chunk.length > 0 ? chunk : undefined,
          boundary: suffix.kind,
        };
      }

      // No delimiter yet. Emit everything that cannot be the start of one.
      const keep = token.length - 1;
      if (this.buffer.length > keep) {
        const end = this.buffer.length - keep;
        const chunk = this.buffer.subarray(0, end);
        if (chunk.length > maxBytes) throw onExceeded();
        this.buffer = this.buffer.subarray(end);
        return { value: chunk };
      }

      if (!(await this.fill())) {
        throw malformed("missing final boundary.");
      }
    }
  }

  async readFieldContent(
    maxFieldBytes: number,
    fieldName: string,
  ): Promise<{ value: string; boundary: BoundaryKind }> {
    const chunks: Buffer[] = [];
    let total = 0;

    while (true) {
      const result = await this.readContentChunk(
        this.contentDelimiter,
        maxFieldBytes - total,
        () =>
          new Error(
            `Form field "${fieldName}" is larger than ${maxFieldBytes} bytes.`,
          ),
      );

      if (result.value) {
        total += result.value.length;
        chunks.push(result.value);
      }

      if (result.boundary) {
        return {
          value: Buffer.concat(chunks, total).toString("utf8"),
          boundary: result.boundary,
        };
      }
    }
  }

  async readFileChunk(
    remainingBytes: number,
    maxFileBytes: number,
    filename: string,
  ): Promise<ContentChunk> {
    return this.readContentChunk(
      this.contentDelimiter,
      remainingBytes,
      () => new Error(`"${filename}" is larger than ${maxFileBytes} bytes.`),
    );
  }
}

function createFilePart(
  source: MultipartSource,
  disposition: { name: string; filename: string },
  contentType: string | undefined,
  limits: MultipartLimits,
  budget: FileByteBudget,
): FilePartState {
  let emitted = 0;
  let result: BoundaryKind | "cancelled" | undefined;
  let resolveCompletion!: (value: BoundaryKind | "cancelled") => void;
  let rejectCompletion!: (error: unknown) => void;

  const completion = new Promise<BoundaryKind | "cancelled">(
    (resolve, reject) => {
      resolveCompletion = resolve;
      rejectCompletion = reject;
    },
  );
  // A consumer may stop reading after a stream error; keep that rejection
  // handled even when the generator is not resumed.
  void completion.catch(() => undefined);

  const settle = (value: BoundaryKind | "cancelled") => {
    if (result !== undefined) return;
    result = value;
    resolveCompletion(value);
  };

  const stream = new ReadableStream<Uint8Array>(
    {
      async pull(controller) {
        try {
          while (result === undefined) {
            const chunk = await source.readFileChunk(
              limits.maxFileBytes - emitted,
              limits.maxFileBytes,
              disposition.filename,
            );

            if (chunk.value) {
              emitted += chunk.value.length;
              budget.add(chunk.value.length);
              controller.enqueue(chunk.value);
            }

            if (chunk.boundary) {
              settle(chunk.boundary);
              controller.close();
              return;
            }

            if (chunk.value) return;
          }
        } catch (error) {
          if (result === "cancelled") return;
          if (result === undefined) {
            result = "cancelled";
            rejectCompletion(error);
          }
          controller.error(error);
        }
      },
      cancel() {
        settle("cancelled");
      },
    },
    // Do not prefetch: a file chunk is pulled only when the consumer reads it.
    { highWaterMark: 0 },
  );

  return {
    part: {
      type: "file",
      kind: "file",
      name: disposition.name,
      filename: disposition.filename,
      contentType,
      stream,
    },
    completion,
  };
}

/**
 * Parses a multipart body as an async sequence of fields and files.
 *
 * File content is *not* read until the caller consumes `part.stream`; the
 * generator waits for that stream to finish before reading the next part.
 */
export async function* parseMultipartStream(
  body: ReadableStream<Uint8Array>,
  contentType: string,
  limits: MultipartLimits,
): AsyncGenerator<MultipartPart, void, undefined> {
  validateLimits(limits);
  const boundary = parseMultipartBoundary(contentType);
  const source = new MultipartSource(body, boundary);
  const budget = new FileByteBudget(limits.maxTotalFileBytes);
  let fileCount = 0;

  try {
    const initial = await source.readInitialBoundary(limits.maxHeaderBytes);
    if (initial === "end") return;

    while (true) {
      const headers = parseHeaders(
        await source.readHeaders(limits.maxHeaderBytes),
      );
      const disposition = parseContentDisposition(headers);

      if (disposition.filename !== undefined) {
        fileCount += 1;
        if (fileCount > limits.maxFiles) {
          throw new Error(
            `Attach at most ${limits.maxFiles} files per upload.`,
          );
        }

        const state = createFilePart(
          source,
          { name: disposition.name, filename: disposition.filename },
          headers.get("content-type"),
          limits,
          budget,
        );
        yield state.part;

        const boundaryResult = await state.completion;
        if (boundaryResult === "cancelled" || boundaryResult === "end") return;
        continue;
      }

      const field = await source.readFieldContent(
        limits.maxFieldBytes,
        disposition.name,
      );
      yield {
        type: "field",
        kind: "field",
        name: disposition.name,
        value: field.value,
      };

      if (field.boundary === "end") return;
    }
  } finally {
    await source.cancel();
  }
}
