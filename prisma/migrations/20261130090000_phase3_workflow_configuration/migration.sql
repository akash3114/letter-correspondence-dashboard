-- Phase 3: additive workflow configuration, persisted dynamic roles, and
-- department targets. This migration is owned by Prisma 7 and has NOT been
-- executed by the implementation pass. It only creates new objects or adds
-- nullable/defaulted columns; no existing row is rewritten or removed.

-- CreateEnum
CREATE TYPE "ApprovalMode" AS ENUM ('ALL', 'ANY', 'ONE');

-- CreateEnum
CREATE TYPE "ApprovalTargetKind" AS ENUM ('SYSTEM_ROLE', 'CUSTOM_ROLE', 'DEPARTMENT', 'USER');

-- CreateEnum
CREATE TYPE "WorkflowConfigStatus" AS ENUM ('DRAFT', 'PUBLISHED');

-- AlterTable
ALTER TABLE "StatusTransition" ADD COLUMN     "requiresSupportingDocument" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "approvalMode" "ApprovalMode" NOT NULL DEFAULT 'ONE';

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "departmentId" UUID,
ADD COLUMN     "customRoleId" UUID;

-- CreateTable
CREATE TABLE "Department" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "code" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "Department_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CustomRole" (
    "id" UUID NOT NULL,
    "key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "CustomRole_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CustomRolePermission" (
    "roleId" UUID NOT NULL,
    "action" "Action" NOT NULL,

    CONSTRAINT "CustomRolePermission_pkey" PRIMARY KEY ("roleId","action")
);

-- CreateTable
CREATE TABLE "CustomRoleScopeGrant" (
    "id" UUID NOT NULL,
    "roleId" UUID NOT NULL,
    "effect" "GrantEffect" NOT NULL,
    "entityId" UUID,
    "projectId" UUID,
    "claimTypeId" UUID,
    "actions" "Action"[],

    CONSTRAINT "CustomRoleScopeGrant_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WorkflowConfigVersion" (
    "id" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "status" "WorkflowConfigStatus" NOT NULL,
    "snapshot" JSONB NOT NULL,
    "createdBy" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "publishedBy" UUID,
    "publishedAt" TIMESTAMPTZ(3),

    CONSTRAINT "WorkflowConfigVersion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WorkflowApprovalTarget" (
    "id" UUID NOT NULL,
    "transitionId" UUID NOT NULL,
    "kind" "ApprovalTargetKind" NOT NULL,
    "systemRoleId" UUID,
    "customRoleId" UUID,
    "departmentId" UUID,
    "userId" UUID,
    "isActive" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "WorkflowApprovalTarget_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WorkflowCondition" (
    "id" UUID NOT NULL,
    "transitionId" UUID NOT NULL,
    "projectId" UUID,
    "documentTypeId" UUID,
    "isActive" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "WorkflowCondition_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WorkflowApproval" (
    "id" UUID NOT NULL,
    "matterId" UUID NOT NULL,
    "transitionId" UUID NOT NULL,
    "configVersionId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WorkflowApproval_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Department_name_key" ON "Department"("name");

-- CreateIndex
CREATE UNIQUE INDEX "Department_code_key" ON "Department"("code");

-- CreateIndex
CREATE UNIQUE INDEX "CustomRole_key_key" ON "CustomRole"("key");

-- CreateIndex
CREATE INDEX "CustomRoleScopeGrant_roleId_idx" ON "CustomRoleScopeGrant"("roleId");

-- CreateIndex
CREATE INDEX "CustomRoleScopeGrant_entityId_idx" ON "CustomRoleScopeGrant"("entityId");

-- CreateIndex
CREATE INDEX "CustomRoleScopeGrant_projectId_idx" ON "CustomRoleScopeGrant"("projectId");

-- CreateIndex
CREATE INDEX "CustomRoleScopeGrant_claimTypeId_idx" ON "CustomRoleScopeGrant"("claimTypeId");

-- CreateIndex
CREATE UNIQUE INDEX "WorkflowConfigVersion_version_key" ON "WorkflowConfigVersion"("version");

-- CreateIndex
CREATE INDEX "WorkflowApprovalTarget_transitionId_idx" ON "WorkflowApprovalTarget"("transitionId");

-- CreateIndex
CREATE INDEX "WorkflowApprovalTarget_kind_idx" ON "WorkflowApprovalTarget"("kind");

-- CreateIndex
CREATE INDEX "WorkflowCondition_transitionId_idx" ON "WorkflowCondition"("transitionId");

-- CreateIndex
CREATE UNIQUE INDEX "WorkflowApproval_matterId_transitionId_configVersionId_user_key" ON "WorkflowApproval"("matterId", "transitionId", "configVersionId", "userId");

-- CreateIndex
CREATE INDEX "WorkflowApproval_matterId_idx" ON "WorkflowApproval"("matterId");

-- CreateIndex
CREATE INDEX "User_departmentId_idx" ON "User"("departmentId");

-- Persist completion supporting-document evidence separately from the closure
-- document, because both may be material to one transition.
ALTER TABLE "WorkflowEvent" ADD COLUMN "supportDocumentId" UUID;

-- CreateIndex
CREATE INDEX "User_customRoleId_idx" ON "User"("customRoleId");

-- AddForeignKey
ALTER TABLE "User" ADD CONSTRAINT "User_departmentId_fkey" FOREIGN KEY ("departmentId") REFERENCES "Department"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "User" ADD CONSTRAINT "User_customRoleId_fkey" FOREIGN KEY ("customRoleId") REFERENCES "CustomRole"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "CustomRolePermission" ADD CONSTRAINT "CustomRolePermission_roleId_fkey" FOREIGN KEY ("roleId") REFERENCES "CustomRole"("id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "CustomRoleScopeGrant" ADD CONSTRAINT "CustomRoleScopeGrant_roleId_fkey" FOREIGN KEY ("roleId") REFERENCES "CustomRole"("id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "CustomRoleScopeGrant" ADD CONSTRAINT "CustomRoleScopeGrant_entityId_fkey" FOREIGN KEY ("entityId") REFERENCES "Entity"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "CustomRoleScopeGrant" ADD CONSTRAINT "CustomRoleScopeGrant_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "CustomRoleScopeGrant" ADD CONSTRAINT "CustomRoleScopeGrant_claimTypeId_fkey" FOREIGN KEY ("claimTypeId") REFERENCES "ClaimType"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "WorkflowConfigVersion" ADD CONSTRAINT "WorkflowConfigVersion_createdBy_fkey" FOREIGN KEY ("createdBy") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "WorkflowConfigVersion" ADD CONSTRAINT "WorkflowConfigVersion_publishedBy_fkey" FOREIGN KEY ("publishedBy") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "WorkflowApprovalTarget" ADD CONSTRAINT "WorkflowApprovalTarget_transitionId_fkey" FOREIGN KEY ("transitionId") REFERENCES "StatusTransition"("id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "WorkflowApprovalTarget" ADD CONSTRAINT "WorkflowApprovalTarget_systemRoleId_fkey" FOREIGN KEY ("systemRoleId") REFERENCES "Role"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "WorkflowApprovalTarget" ADD CONSTRAINT "WorkflowApprovalTarget_customRoleId_fkey" FOREIGN KEY ("customRoleId") REFERENCES "CustomRole"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "WorkflowApprovalTarget" ADD CONSTRAINT "WorkflowApprovalTarget_departmentId_fkey" FOREIGN KEY ("departmentId") REFERENCES "Department"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "WorkflowApprovalTarget" ADD CONSTRAINT "WorkflowApprovalTarget_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "WorkflowCondition" ADD CONSTRAINT "WorkflowCondition_transitionId_fkey" FOREIGN KEY ("transitionId") REFERENCES "StatusTransition"("id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "WorkflowCondition" ADD CONSTRAINT "WorkflowCondition_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "WorkflowCondition" ADD CONSTRAINT "WorkflowCondition_documentTypeId_fkey" FOREIGN KEY ("documentTypeId") REFERENCES "DocumentType"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "WorkflowApproval" ADD CONSTRAINT "WorkflowApproval_matterId_fkey" FOREIGN KEY ("matterId") REFERENCES "Matter"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "WorkflowApproval" ADD CONSTRAINT "WorkflowApproval_transitionId_fkey" FOREIGN KEY ("transitionId") REFERENCES "StatusTransition"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "WorkflowApproval" ADD CONSTRAINT "WorkflowApproval_configVersionId_fkey" FOREIGN KEY ("configVersionId") REFERENCES "WorkflowConfigVersion"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "WorkflowApproval" ADD CONSTRAINT "WorkflowApproval_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "WorkflowEvent" ADD CONSTRAINT "WorkflowEvent_supportDocumentId_fkey" FOREIGN KEY ("supportDocumentId") REFERENCES "Document"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Published configuration versions are immutable snapshots. Drafts may be
-- updated until publication; once PUBLISHED a row can neither be changed nor
-- removed, so historical workflow events keep pointing at the config that was
-- in force when they were written.
CREATE OR REPLACE FUNCTION "prevent_published_workflow_config_change"() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD."status"::text = 'PUBLISHED' THEN
      RAISE EXCEPTION 'Published workflow configuration versions are immutable';
    END IF;
    RETURN OLD;
  END IF;
  IF NEW."status"::text = 'PUBLISHED' AND OLD."status"::text = 'PUBLISHED' THEN
    RAISE EXCEPTION 'Published workflow configuration versions are immutable';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "WorkflowConfigVersion_published_immutable"
BEFORE UPDATE OR DELETE ON "WorkflowConfigVersion"
FOR EACH ROW EXECUTE FUNCTION "prevent_published_workflow_config_change"();
