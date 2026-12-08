-- Dynamic role-based workflow routing. Additive only: new enums, nullable
-- Matter pin, and new runtime tables. No existing row is rewritten or dropped.

-- CreateEnum
CREATE TYPE "WorkflowInstanceStatus" AS ENUM ('ACTIVE', 'COMPLETED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "WorkflowTokenStatus" AS ENUM ('ACTIVE', 'WAITING', 'COMPLETED', 'CONSUMED');

-- AlterTable
ALTER TABLE "Matter" ADD COLUMN "workflowConfigVersionId" UUID;

-- CreateTable
CREATE TABLE "WorkflowInstance" (
    "id" UUID NOT NULL,
    "matterId" UUID NOT NULL,
    "configVersionId" UUID NOT NULL,
    "entryStageId" TEXT NOT NULL,
    "status" "WorkflowInstanceStatus" NOT NULL DEFAULT 'ACTIVE',
    "startedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" TIMESTAMPTZ(3),
    "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WorkflowInstance_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WorkflowToken" (
    "id" UUID NOT NULL,
    "instanceId" UUID NOT NULL,
    "stageId" TEXT NOT NULL,
    "stageKey" TEXT NOT NULL,
    "branchKey" TEXT NOT NULL,
    "viaRouteId" TEXT,
    "splitGroup" TEXT,
    "splitOrder" INTEGER,
    "status" "WorkflowTokenStatus" NOT NULL DEFAULT 'ACTIVE',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WorkflowToken_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WorkflowStageDecision" (
    "id" UUID NOT NULL,
    "instanceId" UUID NOT NULL,
    "tokenId" UUID NOT NULL,
    "stageId" TEXT NOT NULL,
    "stageKey" TEXT NOT NULL,
    "userId" UUID NOT NULL,
    "assigneeId" TEXT,
    "actionKey" "Action" NOT NULL,
    "at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WorkflowStageDecision_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WorkflowRoutingEvent" (
    "id" UUID NOT NULL,
    "matterId" UUID NOT NULL,
    "instanceId" UUID NOT NULL,
    "stageId" TEXT,
    "routeId" TEXT,
    "action" TEXT NOT NULL,
    "userId" UUID,
    "meta" JSONB,
    "at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WorkflowRoutingEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "WorkflowInstance_matterId_key" ON "WorkflowInstance"("matterId");

-- CreateIndex
CREATE INDEX "WorkflowInstance_configVersionId_idx" ON "WorkflowInstance"("configVersionId");

-- CreateIndex
CREATE INDEX "WorkflowToken_instanceId_status_idx" ON "WorkflowToken"("instanceId", "status");

-- CreateIndex
CREATE INDEX "WorkflowToken_instanceId_stageId_idx" ON "WorkflowToken"("instanceId", "stageId");

-- CreateIndex
CREATE INDEX "WorkflowToken_instanceId_splitGroup_idx" ON "WorkflowToken"("instanceId", "splitGroup");

-- CreateIndex
CREATE UNIQUE INDEX "WorkflowStageDecision_tokenId_userId_key" ON "WorkflowStageDecision"("tokenId", "userId");

-- CreateIndex
CREATE INDEX "WorkflowStageDecision_instanceId_stageId_idx" ON "WorkflowStageDecision"("instanceId", "stageId");

-- CreateIndex
CREATE INDEX "WorkflowRoutingEvent_matterId_at_idx" ON "WorkflowRoutingEvent"("matterId", "at");

-- CreateIndex
CREATE INDEX "WorkflowRoutingEvent_instanceId_at_idx" ON "WorkflowRoutingEvent"("instanceId", "at");

-- CreateIndex
CREATE INDEX "Matter_workflowConfigVersionId_idx" ON "Matter"("workflowConfigVersionId");

-- AddForeignKey
ALTER TABLE "Matter" ADD CONSTRAINT "Matter_workflowConfigVersionId_fkey" FOREIGN KEY ("workflowConfigVersionId") REFERENCES "WorkflowConfigVersion"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "WorkflowInstance" ADD CONSTRAINT "WorkflowInstance_matterId_fkey" FOREIGN KEY ("matterId") REFERENCES "Matter"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "WorkflowInstance" ADD CONSTRAINT "WorkflowInstance_configVersionId_fkey" FOREIGN KEY ("configVersionId") REFERENCES "WorkflowConfigVersion"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "WorkflowToken" ADD CONSTRAINT "WorkflowToken_instanceId_fkey" FOREIGN KEY ("instanceId") REFERENCES "WorkflowInstance"("id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "WorkflowStageDecision" ADD CONSTRAINT "WorkflowStageDecision_instanceId_fkey" FOREIGN KEY ("instanceId") REFERENCES "WorkflowInstance"("id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "WorkflowStageDecision" ADD CONSTRAINT "WorkflowStageDecision_tokenId_fkey" FOREIGN KEY ("tokenId") REFERENCES "WorkflowToken"("id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "WorkflowStageDecision" ADD CONSTRAINT "WorkflowStageDecision_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "WorkflowRoutingEvent" ADD CONSTRAINT "WorkflowRoutingEvent_matterId_fkey" FOREIGN KEY ("matterId") REFERENCES "Matter"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "WorkflowRoutingEvent" ADD CONSTRAINT "WorkflowRoutingEvent_instanceId_fkey" FOREIGN KEY ("instanceId") REFERENCES "WorkflowInstance"("id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "WorkflowRoutingEvent" ADD CONSTRAINT "WorkflowRoutingEvent_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Close the PUBLISHED -> DRAFT downgrade hole: once a version is published,
-- no column of that row may change and the row may not be deleted.
CREATE OR REPLACE FUNCTION "prevent_published_workflow_config_change"() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD."status"::text = 'PUBLISHED' THEN
      RAISE EXCEPTION 'Published workflow configuration versions are immutable';
    END IF;
    RETURN OLD;
  END IF;
  IF OLD."status"::text = 'PUBLISHED' THEN
    RAISE EXCEPTION 'Published workflow configuration versions are immutable';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
