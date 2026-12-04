import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const source = (relative: string) =>
  readFileSync(
    fileURLToPath(new URL(`../${relative}`, import.meta.url)),
    "utf8",
  );

describe("guided workflow UI surfaces", () => {
  it("makes the plain-language designer the default admin screen", () => {
    const page = source("app/(workspace)/admin/workflow/page.tsx");
    expect(page).toContain("GuidedWorkflowDesigner");
    expect(page).not.toContain("RoutingDesigner");
    expect(page).not.toContain("WorkflowBuilder");
    expect(page).toContain("workflowRoutingFromSnapshot");
  });

  it("keeps the raw editors under Advanced with a warning and breadcrumb", () => {
    const advanced = source("app/(workspace)/admin/workflow/advanced/page.tsx");
    expect(advanced).toContain("RoutingDesigner");
    expect(advanced).toContain("WorkflowBuilder");
    expect(advanced).toContain("Advanced settings");
    expect(advanced).toContain("Back to the standard editor");
    expect(advanced.toLowerCase()).toContain("warning");
  });

  it("builds the guided path from plain terms and native dialogs", () => {
    const guided = source("components/workflow/guided-workflow-designer.tsx");
    for (const label of [
      "Approval workflow",
      "Build",
      "Test",
      "Start from a template",
      "The path",
      "People in this workflow",
      "Save",
      "Check",
      "Review & publish",
      "Add step",
      "Add decision",
      "Move earlier",
      "Move later",
      "Duplicate",
      "Remove",
      "one after another",
      "at the same time",
      "choose one path",
      "Wait for paths",
      "specific number must approve",
      "This version is not live yet",
      "Nothing in this test changes a real claim",
    ]) {
      expect(guided.toLowerCase()).toContain(label.toLowerCase());
    }
    expect(guided).toContain("<dialog");
    expect(guided).toContain('aria-live="polite"');
    expect(guided).toContain("min-h-11");
    expect(guided).toContain("beforeunload");
    expect(guided).toContain("runWorkflowTestAction");
    expect(guided).toContain("previewWorkflowPublishAction");
    expect(guided).toContain("confirmRestart");
  });

  it("does not render raw engine vocabulary in the guided screen", () => {
    const guided = source("components/workflow/guided-workflow-designer.tsx");
    for (const raw of [
      ">START<",
      ">TASK<",
      ">SPLIT<",
      ">JOIN<",
      ">END<",
      ">SEQUENTIAL<",
      ">PARALLEL<",
      ">EXCLUSIVE<",
      ">QUORUM<",
      "Required approvals",
      "Action key",
      "Assignee order",
      "Join mode",
    ]) {
      expect(guided).not.toContain(raw);
    }
  });

  it("shows a readable matter panel with the executing version and join denominator", () => {
    const panel = source("components/workflow/workflow-panel.tsx");
    for (const label of [
      "Approval",
      "What you can do now",
      "Following the workflow",
      "Waiting for paths",
      "Recent activity",
      "evaluation.required",
    ]) {
      expect(panel).toContain(label);
    }
    expect(panel).toContain("instance?.configVersionId");
    expect(panel).not.toContain("token.stageKey");
    expect(panel).not.toContain("Join progress");
  });

  it("wires the no-write test and publish actions", () => {
    const actions = source(
      "app/(workspace)/admin/workflow/usability-actions.ts",
    );
    expect(actions).toContain("runWorkflowTestAction");
    expect(actions).toContain("previewWorkflowPublishAction");
    expect(actions).not.toContain("logAudit");
    expect(actions).not.toContain("revalidatePath");
    const adminActions = source("app/(workspace)/admin/workflow/actions.ts");
    expect(adminActions).toContain("publishGuidedWorkflow");
    expect(adminActions).toContain("RestartConfirmationRequiredError");
  });
});
