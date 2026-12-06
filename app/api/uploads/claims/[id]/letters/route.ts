import { getCurrentUser } from "@/lib/auth";
import { canAny } from "@/lib/authz";
import { addLetterFromUpload } from "@/lib/claims/add-letter";
import {
  discardStagedUploads,
  parseLetterUpload,
  type ParsedLetterUpload,
} from "@/lib/claims/upload";
import { isSameOrigin } from "@/lib/http/same-origin";
import {
  CLOSED_MATTER_MESSAGE,
  getEditableMatterState,
  isUuid,
} from "@/lib/matters";
import { getUploadPolicy } from "@/lib/uploads/policy";

function json(status: number, body: unknown): Response {
  return Response.json(body, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

/**
 * Streams one new letter onto an existing matter. The same auth, scope,
 * closed-state and audit checks as the Server Action path live in
 * `addLetterFromUpload`; this handler only owns transport and status mapping.
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  if (!isSameOrigin(request)) {
    return json(403, { error: "This request did not come from this site." });
  }

  let parsed: ParsedLetterUpload | undefined;

  try {
    const user = await getCurrentUser();
    if (!user || user.mustChangePassword) {
      return json(401, { error: "Sign in to upload documents." });
    }

    const { id } = await params;
    if (!isUuid(id)) {
      return json(400, { error: "This claim does not exist." });
    }

    const contentType = request.headers.get("content-type") ?? "";
    if (!contentType.toLowerCase().startsWith("multipart/form-data")) {
      return json(400, {
        error: "Upload the form as multipart/form-data.",
      });
    }

    if (!(await canAny(user, "create"))) {
      return json(403, {
        error: "You do not have permission to add documents.",
      });
    }

    // Reject out-of-scope or closed matters before accepting a large body into
    // staging; the domain layer still repeats every scope and state check.
    const editable = await getEditableMatterState(user, id);
    if (!editable) {
      return json(403, { error: "This claim does not exist." });
    }
    if (editable.status.category === "CLOSED" || editable.closedAt) {
      return json(409, { error: CLOSED_MATTER_MESSAGE });
    }

    const policy = await getUploadPolicy();
    const result = await parseLetterUpload(request, policy);
    if (!result.ok) {
      return json(result.status, {
        error: result.message,
        fieldErrors: result.fieldErrors,
        values: result.values,
      });
    }
    parsed = result.value;

    const added = await addLetterFromUpload(user, id, parsed);
    if (!added.ok) {
      await discardStagedUploads(parsed.files);
      return json(added.status, {
        error: added.message,
        fieldErrors: added.fieldErrors,
      });
    }

    return json(201, {
      matterId: added.matterId,
      warnings: added.warnings,
    });
  } catch (error) {
    if (parsed) {
      await discardStagedUploads(parsed.files);
    }
    console.error(error);
    return json(500, {
      error: "The document could not be saved. Please try again.",
    });
  }
}
