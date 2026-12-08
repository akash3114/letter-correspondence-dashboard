# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Super Admins are the primary users of workflow configuration. They administer how letter-correspondence matters move through verification, approval, closure, and reopen flows.

Project Managers, Head Office users, and Auditors remain important operational and acceptance personas, but they use the configured workflow rather than the visual builder.

## Product Purpose

The product manages controlled letter correspondence from intake through workflow, documents, audit, closure, and reporting. Workflow configuration must make complex approval rules understandable and safe to maintain without requiring administrators to interpret tables or database-shaped forms.

## Positioning

The product combines audit-preserving correspondence management with a visual workflow map that connects statuses, actions, people, roles, departments, and approval gates. The canvas is not a separate rules engine: it is a direct, validated representation of the persisted workflow configuration.

## Operating Context

- Administrators typically design medium workflows with 6-12 steps.
- The first visual-builder release supports a full workflow map rather than one-transition-at-a-time editing.
- Sequential stages, named people, system roles, custom roles, departments, and ONE/ALL/ANY approval gates are required.
- Project/document-type conditions remain available through advanced configuration but are not drawn as condition branches in the first visual-builder release.
- Desktop is the primary authoring environment. A readable linear representation is required on narrow screens.

## Capabilities and Constraints

- Authorization, validation, audit, and publication remain server-side.
- Published immutable workflow snapshots govern runtime behavior.
- Visual position is presentation data and must never determine transition execution.
- “A verifies, then B approves” is represented by separate connected workflow transitions, not hidden ordering within one target group.
- Keyboard and button-based alternatives are required for every drag-and-drop operation.
- The existing application shell and restrained teal/slate visual vocabulary remain unchanged.

## Brand Commitments

The product name is “letter-correspondence-dashboard.” No redesign or rebrand is requested.

## Evidence on Hand

- `PLAN.md` and `implementation.md` define the Phase 3 workflow and audit requirements.
- `/admin/workflow` currently exposes configuration through forms and a transition matrix.
- The existing schema includes statuses, transitions, dynamic approval targets, conditions, custom roles, workflow configuration versions, and workflow events.
- `README.md` and `docs/workflow-and-audit.md` describe the established operating terminology.

## Product Principles

- Make the workflow path visible without making workflow authority client-side.
- Make sequence and approval logic visually distinct.
- Prefer familiar product controls and progressive disclosure over decorative canvas behavior.
- Preserve auditability, reversibility, and history protection in every builder action.
- Make drag-and-drop an acceleration, never a requirement.

## Accessibility & Inclusion

The visual builder must be fully operable by keyboard, expose clear focus and status announcements, avoid color-only meaning, and provide a narrow-screen linear workflow view.
