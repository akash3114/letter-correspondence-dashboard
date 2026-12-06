import { getCurrentUser } from "@/lib/auth";
import { canAny } from "@/lib/authz";
import { createClaimFromUpload } from "@/lib/claims/create-claim";
import {
  discardStagedUploads,
  parseClaimUpload,
  type ParsedClaimUpload,
} from "@/lib/claims/upload";
import { isSameOrigin } from "@/lib/http/same-origin";
import { getUploadPolicy } from "@/lib/uploads/policy";

function json(status: number, body: unknown): Response {
  return Response.json(body, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

function stagedFiles(upload: ParsedClaimUpload) {
  return upload.letters.flatMap((letter) => letter.files);
}

/**
 * Streams a new claim plus its letter files. The body is parsed and staged
 * before the domain layer opens a transaction, so no database or document
 * rows exist until every policy and field check has passed.
 */
export async function POST(request: Request): Promise<Response> {
  if (!isSameOrigin(request)) {
    return json(403, { error: "This request did not come from this site." });
  }

  let parsed: ParsedClaimUpload | undefined;

  try {
    const user = await getCurrentUser();
    if (!user || user.mustChangePassword) {
      return json(401, { error: "Sign in to upload documents." });
    }

    const contentType = request.headers.get("content-type") ?? "";
    if (!contentType.toLowerCase().startsWith("multipart/form-data")) {
      return json(400, {
        error: "Upload the form as multipart/form-data.",
      });
    }

    if (!(await canAny(user, "create"))) {
      return json(403, {
        error: "You do not have permission to create claims.",
      });
    }

    const policy = await getUploadPolicy();
    const result = await parseClaimUpload(request, policy);
    if (!result.ok) {
      return json(result.status, {
        error: result.message,
        fieldErrors: result.fieldErrors,
        values: result.values,
      });
    }
    parsed = result.value;

    const created = await createClaimFromUpload(user, parsed);
    if (!created.ok) {
      await discardStagedUploads(stagedFiles(parsed));
      return json(created.status, {
        error: created.message,
        fieldErrors: created.fieldErrors,
      });
    }

    return json(201, {
      matterId: created.matterId,
      warnings: created.warnings,
    });
  } catch (error) {
    if (parsed) {
      await discardStagedUploads(stagedFiles(parsed));
    }
    console.error(error);
    return json(500, {
      error: "The claim could not be saved. Please try again.",
    });
  }
}
