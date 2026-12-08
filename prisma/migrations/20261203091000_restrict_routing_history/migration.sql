-- Preserve routing history: decision and routing-event rows must not be
-- removed by cascading a runtime instance/token delete. The application only
-- inserts these rows; a DBA role grants SELECT/INSERT through
-- scripts/append-only.sql.

ALTER TABLE "WorkflowStageDecision" DROP CONSTRAINT "WorkflowStageDecision_instanceId_fkey";
ALTER TABLE "WorkflowStageDecision" ADD CONSTRAINT "WorkflowStageDecision_instanceId_fkey" FOREIGN KEY ("instanceId") REFERENCES "WorkflowInstance"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "WorkflowStageDecision" DROP CONSTRAINT "WorkflowStageDecision_tokenId_fkey";
ALTER TABLE "WorkflowStageDecision" ADD CONSTRAINT "WorkflowStageDecision_tokenId_fkey" FOREIGN KEY ("tokenId") REFERENCES "WorkflowToken"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "WorkflowRoutingEvent" DROP CONSTRAINT "WorkflowRoutingEvent_instanceId_fkey";
ALTER TABLE "WorkflowRoutingEvent" ADD CONSTRAINT "WorkflowRoutingEvent_instanceId_fkey" FOREIGN KEY ("instanceId") REFERENCES "WorkflowInstance"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
