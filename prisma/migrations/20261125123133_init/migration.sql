-- CreateEnum
CREATE TYPE "PartyKind" AS ENUM ('SPV', 'NHAI', 'CONTRACTOR', 'OTHER');

-- CreateEnum
CREATE TYPE "StatusCategory" AS ENUM ('OPEN', 'CLOSED');

-- CreateEnum
CREATE TYPE "RoleKey" AS ENUM ('SUPER_ADMIN', 'HO_USER', 'PROJECT_MANAGER');

-- CreateEnum
CREATE TYPE "Action" AS ENUM ('view', 'create', 'edit', 'upload', 'download', 'submit', 'verify', 'approve', 'close', 'reopen', 'reopen_request', 'export', 'view_audit', 'configure');

-- CreateEnum
CREATE TYPE "GrantEffect" AS ENUM ('ALLOW', 'DENY');

-- CreateEnum
CREATE TYPE "CorrespondenceDirection" AS ENUM ('INCOMING', 'OUTGOING');

-- CreateEnum
CREATE TYPE "ScanStatus" AS ENUM ('PENDING', 'CLEAN', 'INFECTED', 'FAILED');

-- CreateEnum
CREATE TYPE "AmountField" AS ENUM ('currentClaimedAmount', 'approvedAmount', 'rejectedAmount', 'settledAmount');

-- CreateTable
CREATE TABLE "Entity" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "Entity_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Project" (
    "id" UUID NOT NULL,
    "entityId" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "section" TEXT,
    "state" TEXT,
    "chainage" TEXT,
    "lengthKm" DECIMAL(12,3),
    "nhNumber" TEXT,
    "tollPlaza" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "Project_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Party" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "kind" "PartyKind" NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "Party_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ClaimType" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "ClaimType_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DocumentType" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "isClosureDocument" BOOLEAN NOT NULL DEFAULT false,
    "isActive" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "DocumentType_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Status" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "category" "StatusCategory" NOT NULL,
    "isInitial" BOOLEAN NOT NULL DEFAULT false,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "isActive" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "Status_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StatusTransition" (
    "id" UUID NOT NULL,
    "fromStatusId" UUID NOT NULL,
    "toStatusId" UUID NOT NULL,
    "actionKey" "Action" NOT NULL,
    "label" TEXT NOT NULL,
    "requiresRemarks" BOOLEAN NOT NULL DEFAULT false,
    "requiresClosureDocument" BOOLEAN NOT NULL DEFAULT false,
    "isActive" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "StatusTransition_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AgeingBucket" (
    "id" UUID NOT NULL,
    "label" TEXT NOT NULL,
    "minDays" INTEGER NOT NULL,
    "maxDays" INTEGER,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "AgeingBucket_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Setting" (
    "key" TEXT NOT NULL,
    "value" JSONB NOT NULL,

    CONSTRAINT "Setting_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "User" (
    "id" UUID NOT NULL,
    "username" TEXT NOT NULL,
    "passwordHash" TEXT NOT NULL,
    "displayName" TEXT NOT NULL,
    "email" TEXT,
    "roleId" UUID NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "failedLoginCount" INTEGER NOT NULL DEFAULT 0,
    "lockedUntil" TIMESTAMPTZ(3),
    "passwordChangedAt" TIMESTAMPTZ(3),
    "mustChangePassword" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Role" (
    "id" UUID NOT NULL,
    "key" "RoleKey" NOT NULL,
    "name" TEXT NOT NULL,

    CONSTRAINT "Role_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RolePermission" (
    "roleId" UUID NOT NULL,
    "action" "Action" NOT NULL,

    CONSTRAINT "RolePermission_pkey" PRIMARY KEY ("roleId","action")
);

-- CreateTable
CREATE TABLE "UserScopeGrant" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "effect" "GrantEffect" NOT NULL,
    "entityId" UUID,
    "projectId" UUID,
    "claimTypeId" UUID,
    "actions" "Action"[],

    CONSTRAINT "UserScopeGrant_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Session" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    "lastSeenAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ip" TEXT,
    "userAgent" TEXT,

    CONSTRAINT "Session_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Matter" (
    "id" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "projectId" UUID NOT NULL,
    "entityId" UUID NOT NULL,
    "claimTypeId" UUID NOT NULL,
    "subject" TEXT NOT NULL,
    "description" TEXT,
    "remarks" TEXT,
    "priority" TEXT,
    "raisedById" UUID NOT NULL,
    "raisedAgainstId" UUID NOT NULL,
    "ownerUserId" UUID,
    "hoHandlerUserId" UUID,
    "dueDate" DATE,
    "statusId" UUID NOT NULL,
    "ageingStartDate" DATE NOT NULL,
    "closedAt" TIMESTAMPTZ(3),
    "initialClaimedAmount" BIGINT NOT NULL,
    "currentClaimedAmount" BIGINT NOT NULL,
    "approvedAmount" BIGINT NOT NULL DEFAULT 0,
    "rejectedAmount" BIGINT NOT NULL DEFAULT 0,
    "settledAmount" BIGINT NOT NULL DEFAULT 0,
    "latestCorrespondenceId" UUID,
    "createdBy" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedBy" UUID NOT NULL,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "Matter_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Correspondence" (
    "id" UUID NOT NULL,
    "matterId" UUID NOT NULL,
    "direction" "CorrespondenceDirection" NOT NULL,
    "referenceNo" TEXT NOT NULL,
    "letterDate" DATE NOT NULL,
    "receivedSentDate" DATE NOT NULL,
    "fromPartyId" UUID NOT NULL,
    "toPartyId" UUID NOT NULL,
    "subject" TEXT NOT NULL,
    "summary" TEXT,
    "remarks" TEXT,
    "statedAmount" BIGINT,
    "createdBy" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Correspondence_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CorrespondenceReference" (
    "correspondenceId" UUID NOT NULL,
    "referencedCorrespondenceId" UUID NOT NULL,
    "matterId" UUID NOT NULL,

    CONSTRAINT "CorrespondenceReference_pkey" PRIMARY KEY ("correspondenceId","referencedCorrespondenceId")
);

-- CreateTable
CREATE TABLE "Document" (
    "id" UUID NOT NULL,
    "correspondenceId" UUID NOT NULL,
    "documentTypeId" UUID NOT NULL,
    "storagePath" TEXT NOT NULL,
    "originalName" TEXT NOT NULL,
    "sizeBytes" BIGINT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "sha256" VARCHAR(64) NOT NULL,
    "scanStatus" "ScanStatus" NOT NULL DEFAULT 'PENDING',
    "uploadedBy" UUID NOT NULL,
    "uploadedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "supersedesDocumentId" UUID,

    CONSTRAINT "Document_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AmountRevision" (
    "id" UUID NOT NULL,
    "matterId" UUID NOT NULL,
    "field" "AmountField" NOT NULL,
    "oldValue" BIGINT NOT NULL,
    "newValue" BIGINT NOT NULL,
    "reason" TEXT NOT NULL,
    "userId" UUID NOT NULL,
    "at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AmountRevision_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WorkflowEvent" (
    "id" UUID NOT NULL,
    "matterId" UUID NOT NULL,
    "fromStatusId" UUID NOT NULL,
    "toStatusId" UUID NOT NULL,
    "actionKey" "Action" NOT NULL,
    "remarks" TEXT,
    "documentId" UUID,
    "userId" UUID NOT NULL,
    "at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "fromStatusName" TEXT NOT NULL,
    "toStatusName" TEXT NOT NULL,

    CONSTRAINT "WorkflowEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AuditEvent" (
    "id" UUID NOT NULL,
    "at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "userId" UUID,
    "action" TEXT NOT NULL,
    "entityType" TEXT NOT NULL,
    "entityId" TEXT,
    "before" JSONB,
    "after" JSONB,
    "ip" TEXT,
    "meta" JSONB,

    CONSTRAINT "AuditEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "_TransitionRoles" (
    "A" UUID NOT NULL,
    "B" UUID NOT NULL,

    CONSTRAINT "_TransitionRoles_AB_pkey" PRIMARY KEY ("A","B")
);

-- CreateIndex
CREATE UNIQUE INDEX "Entity_code_key" ON "Entity"("code");

-- CreateIndex
CREATE UNIQUE INDEX "Project_code_key" ON "Project"("code");

-- CreateIndex
CREATE INDEX "Project_entityId_idx" ON "Project"("entityId");

-- CreateIndex
CREATE UNIQUE INDEX "Project_id_entityId_key" ON "Project"("id", "entityId");

-- CreateIndex
CREATE UNIQUE INDEX "ClaimType_code_key" ON "ClaimType"("code");

-- CreateIndex
CREATE UNIQUE INDEX "DocumentType_name_key" ON "DocumentType"("name");

-- CreateIndex
CREATE UNIQUE INDEX "Status_name_key" ON "Status"("name");

-- CreateIndex
CREATE INDEX "StatusTransition_toStatusId_idx" ON "StatusTransition"("toStatusId");

-- CreateIndex
CREATE UNIQUE INDEX "StatusTransition_fromStatusId_actionKey_key" ON "StatusTransition"("fromStatusId", "actionKey");

-- CreateIndex
CREATE UNIQUE INDEX "User_username_key" ON "User"("username");

-- CreateIndex
CREATE INDEX "User_roleId_idx" ON "User"("roleId");

-- CreateIndex
CREATE UNIQUE INDEX "Role_key_key" ON "Role"("key");

-- CreateIndex
CREATE INDEX "UserScopeGrant_userId_idx" ON "UserScopeGrant"("userId");

-- CreateIndex
CREATE INDEX "UserScopeGrant_entityId_idx" ON "UserScopeGrant"("entityId");

-- CreateIndex
CREATE INDEX "UserScopeGrant_projectId_idx" ON "UserScopeGrant"("projectId");

-- CreateIndex
CREATE INDEX "UserScopeGrant_claimTypeId_idx" ON "UserScopeGrant"("claimTypeId");

-- CreateIndex
CREATE INDEX "Session_userId_idx" ON "Session"("userId");

-- CreateIndex
CREATE INDEX "Session_expiresAt_idx" ON "Session"("expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "Matter_number_key" ON "Matter"("number");

-- CreateIndex
CREATE UNIQUE INDEX "Matter_latestCorrespondenceId_key" ON "Matter"("latestCorrespondenceId");

-- CreateIndex
CREATE INDEX "Matter_projectId_claimTypeId_statusId_idx" ON "Matter"("projectId", "claimTypeId", "statusId");

-- CreateIndex
CREATE INDEX "Matter_entityId_idx" ON "Matter"("entityId");

-- CreateIndex
CREATE INDEX "Matter_claimTypeId_idx" ON "Matter"("claimTypeId");

-- CreateIndex
CREATE INDEX "Matter_statusId_idx" ON "Matter"("statusId");

-- CreateIndex
CREATE INDEX "Matter_ownerUserId_idx" ON "Matter"("ownerUserId");

-- CreateIndex
CREATE INDEX "Matter_hoHandlerUserId_idx" ON "Matter"("hoHandlerUserId");

-- CreateIndex
CREATE UNIQUE INDEX "Matter_latestCorrespondenceId_id_key" ON "Matter"("latestCorrespondenceId", "id");

-- CreateIndex
CREATE INDEX "Correspondence_matterId_letterDate_idx" ON "Correspondence"("matterId", "letterDate");

-- CreateIndex
CREATE INDEX "Correspondence_referenceNo_idx" ON "Correspondence"("referenceNo");

-- CreateIndex
CREATE UNIQUE INDEX "Correspondence_id_matterId_key" ON "Correspondence"("id", "matterId");

-- CreateIndex
CREATE INDEX "CorrespondenceReference_referencedCorrespondenceId_matterId_idx" ON "CorrespondenceReference"("referencedCorrespondenceId", "matterId");

-- CreateIndex
CREATE UNIQUE INDEX "Document_storagePath_key" ON "Document"("storagePath");

-- CreateIndex
CREATE INDEX "Document_correspondenceId_idx" ON "Document"("correspondenceId");

-- CreateIndex
CREATE INDEX "Document_documentTypeId_idx" ON "Document"("documentTypeId");

-- CreateIndex
CREATE INDEX "Document_supersedesDocumentId_idx" ON "Document"("supersedesDocumentId");

-- CreateIndex
CREATE INDEX "AmountRevision_matterId_at_idx" ON "AmountRevision"("matterId", "at");

-- CreateIndex
CREATE INDEX "WorkflowEvent_matterId_at_idx" ON "WorkflowEvent"("matterId", "at");

-- CreateIndex
CREATE INDEX "AuditEvent_entityType_entityId_at_idx" ON "AuditEvent"("entityType", "entityId", "at");

-- CreateIndex
CREATE INDEX "AuditEvent_userId_at_idx" ON "AuditEvent"("userId", "at");

-- CreateIndex
CREATE INDEX "_TransitionRoles_B_index" ON "_TransitionRoles"("B");

-- AddForeignKey
ALTER TABLE "Project" ADD CONSTRAINT "Project_entityId_fkey" FOREIGN KEY ("entityId") REFERENCES "Entity"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "StatusTransition" ADD CONSTRAINT "StatusTransition_fromStatusId_fkey" FOREIGN KEY ("fromStatusId") REFERENCES "Status"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "StatusTransition" ADD CONSTRAINT "StatusTransition_toStatusId_fkey" FOREIGN KEY ("toStatusId") REFERENCES "Status"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "User" ADD CONSTRAINT "User_roleId_fkey" FOREIGN KEY ("roleId") REFERENCES "Role"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "RolePermission" ADD CONSTRAINT "RolePermission_roleId_fkey" FOREIGN KEY ("roleId") REFERENCES "Role"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "UserScopeGrant" ADD CONSTRAINT "UserScopeGrant_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "UserScopeGrant" ADD CONSTRAINT "UserScopeGrant_entityId_fkey" FOREIGN KEY ("entityId") REFERENCES "Entity"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "UserScopeGrant" ADD CONSTRAINT "UserScopeGrant_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "UserScopeGrant" ADD CONSTRAINT "UserScopeGrant_claimTypeId_fkey" FOREIGN KEY ("claimTypeId") REFERENCES "ClaimType"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "Session" ADD CONSTRAINT "Session_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "Matter" ADD CONSTRAINT "Matter_projectId_entityId_fkey" FOREIGN KEY ("projectId", "entityId") REFERENCES "Project"("id", "entityId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "Matter" ADD CONSTRAINT "Matter_entityId_fkey" FOREIGN KEY ("entityId") REFERENCES "Entity"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "Matter" ADD CONSTRAINT "Matter_claimTypeId_fkey" FOREIGN KEY ("claimTypeId") REFERENCES "ClaimType"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "Matter" ADD CONSTRAINT "Matter_raisedById_fkey" FOREIGN KEY ("raisedById") REFERENCES "Party"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "Matter" ADD CONSTRAINT "Matter_raisedAgainstId_fkey" FOREIGN KEY ("raisedAgainstId") REFERENCES "Party"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "Matter" ADD CONSTRAINT "Matter_ownerUserId_fkey" FOREIGN KEY ("ownerUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "Matter" ADD CONSTRAINT "Matter_hoHandlerUserId_fkey" FOREIGN KEY ("hoHandlerUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "Matter" ADD CONSTRAINT "Matter_statusId_fkey" FOREIGN KEY ("statusId") REFERENCES "Status"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "Matter" ADD CONSTRAINT "Matter_latestCorrespondenceId_id_fkey" FOREIGN KEY ("latestCorrespondenceId", "id") REFERENCES "Correspondence"("id", "matterId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "Matter" ADD CONSTRAINT "Matter_createdBy_fkey" FOREIGN KEY ("createdBy") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "Matter" ADD CONSTRAINT "Matter_updatedBy_fkey" FOREIGN KEY ("updatedBy") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "Correspondence" ADD CONSTRAINT "Correspondence_matterId_fkey" FOREIGN KEY ("matterId") REFERENCES "Matter"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "Correspondence" ADD CONSTRAINT "Correspondence_fromPartyId_fkey" FOREIGN KEY ("fromPartyId") REFERENCES "Party"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "Correspondence" ADD CONSTRAINT "Correspondence_toPartyId_fkey" FOREIGN KEY ("toPartyId") REFERENCES "Party"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "Correspondence" ADD CONSTRAINT "Correspondence_createdBy_fkey" FOREIGN KEY ("createdBy") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "CorrespondenceReference" ADD CONSTRAINT "CorrespondenceReference_correspondenceId_matterId_fkey" FOREIGN KEY ("correspondenceId", "matterId") REFERENCES "Correspondence"("id", "matterId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "CorrespondenceReference" ADD CONSTRAINT "CorrespondenceReference_referencedCorrespondenceId_matterI_fkey" FOREIGN KEY ("referencedCorrespondenceId", "matterId") REFERENCES "Correspondence"("id", "matterId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "Document" ADD CONSTRAINT "Document_correspondenceId_fkey" FOREIGN KEY ("correspondenceId") REFERENCES "Correspondence"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "Document" ADD CONSTRAINT "Document_documentTypeId_fkey" FOREIGN KEY ("documentTypeId") REFERENCES "DocumentType"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "Document" ADD CONSTRAINT "Document_uploadedBy_fkey" FOREIGN KEY ("uploadedBy") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "Document" ADD CONSTRAINT "Document_supersedesDocumentId_fkey" FOREIGN KEY ("supersedesDocumentId") REFERENCES "Document"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "AmountRevision" ADD CONSTRAINT "AmountRevision_matterId_fkey" FOREIGN KEY ("matterId") REFERENCES "Matter"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "AmountRevision" ADD CONSTRAINT "AmountRevision_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "WorkflowEvent" ADD CONSTRAINT "WorkflowEvent_matterId_fkey" FOREIGN KEY ("matterId") REFERENCES "Matter"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "WorkflowEvent" ADD CONSTRAINT "WorkflowEvent_fromStatusId_fkey" FOREIGN KEY ("fromStatusId") REFERENCES "Status"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "WorkflowEvent" ADD CONSTRAINT "WorkflowEvent_toStatusId_fkey" FOREIGN KEY ("toStatusId") REFERENCES "Status"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "WorkflowEvent" ADD CONSTRAINT "WorkflowEvent_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "Document"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "WorkflowEvent" ADD CONSTRAINT "WorkflowEvent_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "AuditEvent" ADD CONSTRAINT "AuditEvent_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "_TransitionRoles" ADD CONSTRAINT "_TransitionRoles_A_fkey" FOREIGN KEY ("A") REFERENCES "Role"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "_TransitionRoles" ADD CONSTRAINT "_TransitionRoles_B_fkey" FOREIGN KEY ("B") REFERENCES "StatusTransition"("id") ON DELETE CASCADE ON UPDATE CASCADE;
