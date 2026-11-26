import { getCurrentUser } from "@/lib/auth";
import { can, scopeWhere } from "@/lib/authz";
import { isUuid } from "@/lib/matters";
import { streamDocument } from "@/lib/storage";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const user = await getCurrentUser();

  if (!user || user.mustChangePassword) {
    return new Response("Not signed in.", { status: 401 });
  }
  if (!isUuid(id)) {
    return new Response("Not found.", { status: 404 });
  }

  const { db } = await import("@/lib/db");
  // Only serve files from matters this user may see; hide the rest as 404.
  const document = await db.document.findFirst({
    where: {
      id,
      scanStatus: "CLEAN",
      correspondence: { matter: scopeWhere(user, "download") },
    },
    select: {
      correspondence: {
        select: {
          matter: {
            select: { entityId: true, projectId: true, claimTypeId: true },
          },
        },
      },
    },
  });

  if (
    !document ||
    !(await can(user, "download", document.correspondence.matter))
  ) {
    return new Response("Not found.", { status: 404 });
  }

  const file = await streamDocument(id);
  if (!file) {
    return new Response("File is missing from the document store.", {
      status: 404,
    });
  }

  return new Response(file.stream, {
    headers: {
      "Cache-Control": "private, no-store",
      "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(file.fileName)}`,
      "Content-Length": String(file.sizeBytes),
      "Content-Type": file.mimeType,
      "X-Content-Type-Options": "nosniff",
    },
  });
}
