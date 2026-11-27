import { logAudit } from "@/lib/audit";
import { getCurrentUser } from "@/lib/auth";
import { can, scopeWhere } from "@/lib/authz";
import { isUuid } from "@/lib/matters";
import { isDocumentStoreAvailable, streamDocument } from "@/lib/storage";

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
  // CLEAN-only is part of the query so quarantined/failed files stay hidden.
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
            select: {
              id: true,
              entityId: true,
              projectId: true,
              claimTypeId: true,
            },
          },
        },
      },
    },
  });
  const matter = document?.correspondence.matter;

  if (!document || !matter || !(await can(user, "download", matter))) {
    return new Response("Not found.", { status: 404 });
  }

  if (!isDocumentStoreAvailable()) {
    return new Response(
      "The document store is temporarily unavailable. Please try again.",
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }

  const file = await streamDocument(id);
  if (!file) {
    return new Response("File is missing from the document store.", {
      status: 404,
    });
  }

  await db.$transaction(async (tx) => {
    await logAudit(tx, {
      userId: user.id,
      action: "document.download",
      entityType: "Document",
      entityId: id,
      meta: { matterId: matter.id, fileName: file.fileName },
    });
  });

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
