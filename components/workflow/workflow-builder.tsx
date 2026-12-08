"use client";

import {
  AlertTriangle,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Check,
  CircleDot,
  GitBranch,
  Grip,
  Map as MapIcon,
  PanelLeftClose,
  Plus,
  Save,
  ShieldCheck,
  Target,
  UserRound,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import Link from "next/link";
import {
  useActionState,
  useMemo,
  useReducer,
  useRef,
  useState,
  type DragEvent,
  type KeyboardEvent,
  type PointerEvent,
} from "react";
import {
  publishWorkflowConfig,
  saveWorkflowDraft,
  type ConfigFormState,
} from "@/app/(workspace)/admin/workflow/actions";
import {
  ConfigEditor,
  type ConfigKind,
  type ConfigOption,
} from "@/components/workflow/config-editor";
import {
  canvasReducer,
  createWorkflowGraph,
  initialCanvasState,
  layoutFromGraph,
  validateWorkflowGraph,
  workflowNodeWidth,
  type WorkflowGraphSource,
  type WorkflowLayout,
  type WorkflowNode,
} from "@/lib/workflow-graph";
import {
  primaryButtonClasses,
  secondaryButtonClasses,
} from "@/components/page-header";

type BuilderOptions = {
  statuses: ConfigOption[];
  roles: ConfigOption[];
  projects: ConfigOption[];
  documentTypes: ConfigOption[];
  departments: ConfigOption[];
  customRoles: ConfigOption[];
  users: ConfigOption[];
  transitions: ConfigOption[];
};

type BuilderRecords = {
  statuses: Record<string, Record<string, string>>;
  transitions: Record<string, Record<string, string>>;
  targets: Record<string, Record<string, string>>;
};

type VersionSummary = {
  id: string;
  version: number;
  status: "DRAFT" | "PUBLISHED";
  publishedAt: string | null;
};

export type WorkflowBuilderProps = {
  source: WorkflowGraphSource;
  initialLayout: WorkflowLayout;
  options: BuilderOptions;
  records: BuilderRecords;
  versions: VersionSummary[];
  hasUnpublishedChanges: boolean;
  conditionCount: number;
};

type Composer =
  | "status"
  | "transition"
  | "target"
  | "gate-one"
  | "gate-all"
  | "gate-any"
  | null;

const nodeHeight: Record<WorkflowNode["kind"], number> = {
  status: 80,
  transition: 92,
  gate: 80,
  target: 82,
};

const nodeStyles: Record<WorkflowNode["kind"], string> = {
  status:
    "border-teal-700 bg-white ring-teal-100 data-[inactive=true]:border-slate-300",
  transition:
    "border-slate-300 bg-slate-950 text-white ring-slate-200 data-[inactive=true]:bg-slate-500",
  gate: "border-amber-300 bg-amber-50 text-amber-950 ring-amber-100",
  target:
    "border-sky-200 bg-sky-50 text-sky-950 ring-sky-100 data-[inactive=true]:border-red-200 data-[inactive=true]:bg-red-50",
};

export function WorkflowBuilder({
  source,
  initialLayout,
  options,
  records,
  versions,
  hasUnpublishedChanges,
  conditionCount,
}: WorkflowBuilderProps) {
  const graph = useMemo(
    () => createWorkflowGraph(source, initialLayout),
    [initialLayout, source],
  );
  const [state, dispatch] = useReducer(
    canvasReducer,
    graph,
    initialCanvasState,
  );
  const [composer, setComposer] = useState<Composer>(null);
  const [panelsOpen, setPanelsOpen] = useState(true);
  const viewportRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{ id: string; x: number; y: number } | null>(null);
  const panRef = useRef<{ x: number; y: number } | null>(null);
  const messages = useMemo(
    () => validateWorkflowGraph(source, state.graph),
    [source, state.graph],
  );
  const errors = messages.filter((message) => message.severity === "error");
  const warnings = messages.filter((message) => message.severity === "warning");
  const selectedNode =
    state.graph.nodes.find((node) => node.id === state.selectedNodeId) ?? null;

  const [saveState, saveAction, savePending] = useActionState<
    ConfigFormState,
    FormData
  >(async (previous, formData) => {
    const result = await saveWorkflowDraft(previous, formData);
    if (result.message === "Workflow draft saved.") {
      dispatch({ type: "saved" });
    }
    return result;
  }, {});
  const [publishState, publishAction, publishPending] = useActionState<
    ConfigFormState,
    FormData
  >((previous) => publishWorkflowConfig(previous, new FormData()), {});

  const layout = layoutFromGraph(state.graph);
  const canPublish =
    !state.dirty && errors.length === 0 && !savePending && !publishPending;

  function moveSelected(dx: number, dy: number) {
    if (!selectedNode) return;
    dispatch({ type: "move", nodeId: selectedNode.id, dx, dy });
  }

  function fitCanvas() {
    if (state.graph.nodes.length === 0 || !viewportRef.current) return;
    const bounds = state.graph.nodes.reduce(
      (result, node) => ({
        minX: Math.min(result.minX, node.x),
        minY: Math.min(result.minY, node.y),
        maxX: Math.max(result.maxX, node.x + workflowNodeWidth(node.kind)),
        maxY: Math.max(result.maxY, node.y + nodeHeight[node.kind]),
      }),
      {
        minX: Number.POSITIVE_INFINITY,
        minY: Number.POSITIVE_INFINITY,
        maxX: Number.NEGATIVE_INFINITY,
        maxY: Number.NEGATIVE_INFINITY,
      },
    );
    const width = Math.max(1, bounds.maxX - bounds.minX + 96);
    const height = Math.max(1, bounds.maxY - bounds.minY + 96);
    const zoom = Math.min(
      1.15,
      Math.max(
        0.45,
        Math.min(
          viewportRef.current.clientWidth / width,
          viewportRef.current.clientHeight / height,
        ),
      ),
    );
    dispatch({ type: "zoom", zoom });
    dispatch({
      type: "pan",
      dx:
        (viewportRef.current.clientWidth - width * zoom) / 2 -
        bounds.minX * zoom +
        48 * zoom -
        state.pan.x,
      dy:
        (viewportRef.current.clientHeight - height * zoom) / 2 -
        bounds.minY * zoom +
        48 * zoom -
        state.pan.y,
    });
  }

  function onNodeKeyDown(
    event: KeyboardEvent<HTMLButtonElement>,
    node: WorkflowNode,
  ) {
    const amount = event.shiftKey ? 40 : 10;
    if (event.key === "ArrowLeft")
      dispatch({ type: "move", nodeId: node.id, dx: -amount, dy: 0 });
    else if (event.key === "ArrowRight")
      dispatch({ type: "move", nodeId: node.id, dx: amount, dy: 0 });
    else if (event.key === "ArrowUp")
      dispatch({ type: "move", nodeId: node.id, dx: 0, dy: -amount });
    else if (event.key === "ArrowDown")
      dispatch({ type: "move", nodeId: node.id, dx: 0, dy: amount });
    else return;
    event.preventDefault();
  }

  function onNodePointerDown(
    event: PointerEvent<HTMLButtonElement>,
    node: WorkflowNode,
  ) {
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = { id: node.id, x: event.clientX, y: event.clientY };
    dispatch({ type: "select", nodeId: node.id });
  }

  function onNodePointerMove(event: PointerEvent<HTMLButtonElement>) {
    if (!dragRef.current) return;
    const dx = (event.clientX - dragRef.current.x) / state.zoom;
    const dy = (event.clientY - dragRef.current.y) / state.zoom;
    dispatch({ type: "move", nodeId: dragRef.current.id, dx, dy });
    dragRef.current.x = event.clientX;
    dragRef.current.y = event.clientY;
  }

  function onCanvasPointerDown(event: PointerEvent<HTMLDivElement>) {
    if (
      event.target instanceof Element &&
      event.target.closest("button, input, select, textarea, form, a")
    ) {
      return;
    }
    event.currentTarget.setPointerCapture(event.pointerId);
    panRef.current = { x: event.clientX, y: event.clientY };
  }

  function onCanvasPointerMove(event: PointerEvent<HTMLDivElement>) {
    if (!panRef.current) return;
    dispatch({
      type: "pan",
      dx: event.clientX - panRef.current.x,
      dy: event.clientY - panRef.current.y,
    });
    panRef.current = { x: event.clientX, y: event.clientY };
  }

  function onPaletteDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    const value = event.dataTransfer.getData("application/x-workflow-node");
    if (
      value === "status" ||
      value === "transition" ||
      value === "target" ||
      value === "gate-one" ||
      value === "gate-all" ||
      value === "gate-any"
    ) {
      setComposer(value);
    }
  }

  return (
    <div className="space-y-4">
      <ValidationStrip
        errors={errors}
        warnings={warnings}
        unpublished={hasUnpublishedChanges || state.dirty}
      />

      <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-white px-4 py-3">
          <div className="flex items-center gap-2 text-sm">
            <span className="inline-flex items-center gap-1.5 font-semibold text-slate-900">
              <CircleDot
                aria-hidden="true"
                className="text-teal-700"
                size={16}
              />
              Workflow map
            </span>
            <span className="text-slate-500">
              {source.statuses.length} statuses · {source.transitions.length}{" "}
              transitions
            </span>
            {(state.dirty || hasUnpublishedChanges) && (
              <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-900">
                Unpublished changes
              </span>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              aria-label="Zoom out"
              className={secondaryButtonClasses}
              onClick={() => dispatch({ type: "zoom", zoom: state.zoom - 0.1 })}
              type="button"
            >
              <ZoomOut aria-hidden="true" size={16} />
            </button>
            <span className="w-12 text-center text-xs font-medium text-slate-600">
              {Math.round(state.zoom * 100)}%
            </span>
            <button
              aria-label="Zoom in"
              className={secondaryButtonClasses}
              onClick={() => dispatch({ type: "zoom", zoom: state.zoom + 0.1 })}
              type="button"
            >
              <ZoomIn aria-hidden="true" size={16} />
            </button>
            <button
              className={secondaryButtonClasses}
              onClick={fitCanvas}
              type="button"
            >
              <MapIcon aria-hidden="true" size={16} /> Fit
            </button>
            <form action={saveAction}>
              <input
                name="layout"
                type="hidden"
                value={JSON.stringify(layout)}
              />
              <button
                className={secondaryButtonClasses}
                disabled={savePending}
                type="submit"
              >
                <Save aria-hidden="true" size={16} />
                {savePending ? "Saving..." : "Save draft"}
              </button>
            </form>
            <form action={publishAction}>
              <button
                className={primaryButtonClasses}
                disabled={!canPublish}
                title={
                  state.dirty
                    ? "Save the layout draft before publishing"
                    : errors.length > 0
                      ? "Resolve workflow errors before publishing"
                      : undefined
                }
                type="submit"
              >
                <Check aria-hidden="true" size={16} />
                {publishPending ? "Publishing..." : "Validate & publish"}
              </button>
            </form>
          </div>
        </div>
        {(saveState.message || publishState.message) && (
          <p
            className="border-b border-teal-200 bg-teal-50 px-4 py-2 text-sm text-teal-900"
            role="status"
          >
            {publishState.message ?? saveState.message}
          </p>
        )}

        <div className="md:hidden">
          <LinearWorkflow
            onSelect={(nodeId) => {
              dispatch({ type: "select", nodeId });
              setComposer(null);
            }}
            selectedNodeId={state.selectedNodeId}
            source={source}
          />
          <div className="border-t border-slate-200 bg-white p-4">
            <p className="text-xs font-semibold tracking-wide text-slate-500 uppercase">
              Add workflow tile
            </p>
            <div className="mt-2 grid grid-cols-2 gap-2">
              {(
                [
                  ["status", "Status"],
                  ["transition", "Transition"],
                  ["target", "Approver"],
                  ["gate-one", "ONE gate"],
                  ["gate-all", "ALL gate"],
                  ["gate-any", "ANY gate"],
                ] as [Composer, string][]
              ).map(([kind, label]) => (
                <button
                  className="inline-flex items-center justify-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
                  key={kind}
                  onClick={() => setComposer(kind)}
                  type="button"
                >
                  <Plus aria-hidden="true" size={14} /> {label}
                </button>
              ))}
            </div>
          </div>
          <Inspector
            compact
            composer={composer}
            node={selectedNode}
            onCompose={setComposer}
            onMove={moveSelected}
            options={options}
            records={records}
          />
        </div>

        <div
          className={`hidden min-h-[44rem] md:grid ${
            panelsOpen
              ? "grid-cols-[15rem_minmax(0,1fr)_22rem]"
              : "grid-cols-[minmax(0,1fr)]"
          }`}
        >
          {panelsOpen && (
            <Palette
              onCompose={setComposer}
              onCollapse={() => setPanelsOpen(false)}
            />
          )}
          <div
            aria-label="Workflow canvas"
            className="relative min-w-0 overflow-hidden bg-slate-50"
            onDragOver={(event) => event.preventDefault()}
            onDrop={onPaletteDrop}
            onPointerCancel={() => {
              panRef.current = null;
            }}
            onPointerDown={onCanvasPointerDown}
            onPointerMove={onCanvasPointerMove}
            onPointerUp={() => {
              panRef.current = null;
            }}
            onWheel={(event) => {
              event.preventDefault();
              dispatch({
                type: "zoom",
                zoom: state.zoom - event.deltaY * 0.001,
              });
            }}
            ref={viewportRef}
            role="application"
            style={{
              backgroundImage:
                "radial-gradient(circle, rgb(203 213 225) 1px, transparent 1px)",
              backgroundSize: `${24 * state.zoom}px ${24 * state.zoom}px`,
              backgroundPosition: `${state.pan.x}px ${state.pan.y}px`,
              touchAction: "none",
            }}
          >
            {!panelsOpen && (
              <button
                className={`${secondaryButtonClasses} absolute top-3 left-3 z-20`}
                onClick={() => setPanelsOpen(true)}
                type="button"
              >
                <PanelLeftClose aria-hidden="true" size={16} />
                Panels
              </button>
            )}
            <div
              className="absolute inset-0 origin-top-left"
              style={{
                transform: `translate(${state.pan.x}px, ${state.pan.y}px) scale(${state.zoom})`,
              }}
            >
              <ConnectorLayer graph={state.graph} />
              {state.graph.nodes.map((node) => {
                const invalid = errors.some(
                  (message) => message.nodeId === node.id,
                );
                return (
                  <button
                    aria-label={`${node.kind}: ${node.label}. Use arrow keys to move.`}
                    aria-pressed={state.selectedNodeId === node.id}
                    className={`absolute flex cursor-grab touch-none items-start gap-3 rounded-xl border p-3 text-left shadow-sm transition-shadow active:cursor-grabbing ${nodeStyles[node.kind]} ${
                      state.selectedNodeId === node.id ? "shadow-md ring-4" : ""
                    } ${invalid ? "outline-2 outline-offset-2 outline-red-600" : ""}`}
                    data-inactive={!node.active}
                    key={node.id}
                    onClick={(event) => {
                      event.stopPropagation();
                      dispatch({ type: "select", nodeId: node.id });
                      setComposer(null);
                    }}
                    onKeyDown={(event) => onNodeKeyDown(event, node)}
                    onPointerCancel={() => {
                      dragRef.current = null;
                    }}
                    onPointerDown={(event) => onNodePointerDown(event, node)}
                    onPointerMove={onNodePointerMove}
                    onPointerUp={() => {
                      dragRef.current = null;
                    }}
                    style={{
                      left: node.x,
                      top: node.y,
                      width: workflowNodeWidth(node.kind),
                      minHeight: nodeHeight[node.kind],
                    }}
                    type="button"
                  >
                    <NodeIcon kind={node.kind} />
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-semibold">
                        {node.label}
                      </span>
                      <span
                        className={`mt-1 block text-xs ${
                          node.kind === "transition"
                            ? "text-slate-300"
                            : "text-slate-600"
                        }`}
                      >
                        {node.subtitle}
                      </span>
                    </span>
                    <Grip
                      aria-hidden="true"
                      className="ml-auto shrink-0 opacity-40"
                      size={14}
                    />
                  </button>
                );
              })}
            </div>
            <Minimap
              graph={state.graph}
              selectedNodeId={state.selectedNodeId}
            />
          </div>
          {panelsOpen && (
            <Inspector
              composer={composer}
              node={selectedNode}
              onCompose={setComposer}
              onMove={moveSelected}
              options={options}
              records={records}
            />
          )}
        </div>
      </section>

      <ImpactPanel
        conditionCount={conditionCount}
        source={source}
        versions={versions}
      />
    </div>
  );
}

function Palette({
  onCompose,
  onCollapse,
}: {
  onCompose: (composer: Composer) => void;
  onCollapse: () => void;
}) {
  const items: {
    kind: Exclude<Composer, null>;
    label: string;
    detail: string;
    icon: typeof CircleDot;
  }[] = [
    {
      kind: "status",
      label: "Status",
      detail: "Workflow stage",
      icon: CircleDot,
    },
    {
      kind: "transition",
      label: "Transition / action",
      detail: "Connect two statuses",
      icon: GitBranch,
    },
    {
      kind: "target",
      label: "Approval target",
      detail: "Person, role or department",
      icon: Target,
    },
    {
      kind: "gate-one",
      label: "ONE gate",
      detail: "Exactly one configured target",
      icon: ShieldCheck,
    },
    {
      kind: "gate-all",
      label: "ALL / AND gate",
      detail: "Every target must approve",
      icon: ShieldCheck,
    },
    {
      kind: "gate-any",
      label: "ANY / OR gate",
      detail: "Any one target may approve",
      icon: ShieldCheck,
    },
  ];
  return (
    <aside className="border-r border-slate-200 bg-white p-4">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold text-slate-950">Palette</h2>
          <p className="mt-1 text-xs text-slate-500">
            Drag onto the map or select.
          </p>
        </div>
        <button
          aria-label="Collapse palette and inspector"
          className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
          onClick={onCollapse}
          type="button"
        >
          <PanelLeftClose aria-hidden="true" size={17} />
        </button>
      </div>
      <div className="mt-4 space-y-2">
        {items.map((item) => (
          <button
            className="flex w-full cursor-grab items-center gap-3 rounded-lg border border-slate-200 bg-white p-3 text-left shadow-sm hover:border-teal-300 hover:bg-teal-50 focus-visible:outline-2 focus-visible:outline-teal-700"
            draggable
            key={item.kind}
            onClick={() => onCompose(item.kind)}
            onDragStart={(event) => {
              event.dataTransfer.setData(
                "application/x-workflow-node",
                item.kind,
              );
              event.dataTransfer.effectAllowed = "copy";
            }}
            type="button"
          >
            <span className="rounded-md bg-slate-100 p-2 text-teal-800">
              <item.icon aria-hidden="true" size={17} />
            </span>
            <span>
              <span className="block text-sm font-medium text-slate-900">
                {item.label}
              </span>
              <span className="block text-xs text-slate-500">
                {item.detail}
              </span>
            </span>
          </button>
        ))}
      </div>
      <div className="mt-6 border-t border-slate-100 pt-4">
        <p className="text-xs font-semibold tracking-wide text-slate-500 uppercase">
          Advanced editors
        </p>
        <div className="mt-2 space-y-1 text-sm">
          {[
            ["statuses", "Statuses"],
            ["transitions", "Transitions"],
            ["approval-targets", "Approval targets"],
            ["conditions", "Conditions"],
          ].map(([kind, label]) => (
            <Link
              className="block rounded px-2 py-1.5 text-slate-700 hover:bg-slate-50 hover:text-teal-800"
              href={`/admin/workflow/${kind}`}
              key={kind}
            >
              {label}
            </Link>
          ))}
        </div>
      </div>
    </aside>
  );
}

function Inspector({
  compact = false,
  composer,
  node,
  onCompose,
  onMove,
  options,
  records,
}: {
  compact?: boolean;
  composer: Composer;
  node: WorkflowNode | null;
  onCompose: (composer: Composer) => void;
  onMove: (dx: number, dy: number) => void;
  options: BuilderOptions;
  records: BuilderRecords;
}) {
  let kind: ConfigKind | null = null;
  let record: Record<string, string> | undefined;
  if (composer) {
    kind =
      composer === "status"
        ? "statuses"
        : composer === "transition" || composer.startsWith("gate-")
          ? "transitions"
          : "approval-targets";
    if (composer === "transition" && node?.kind === "status") {
      record = { fromStatusId: node.entityId };
    }
    if (composer === "target" && node?.transitionId) {
      record = { transitionId: node.transitionId };
    }
    if (composer.startsWith("gate-")) {
      const transitionRecord =
        node?.kind === "transition" || node?.kind === "gate"
          ? records.transitions[node.entityId]
          : undefined;
      record = {
        ...transitionRecord,
        approvalMode:
          composer === "gate-all"
            ? "ALL"
            : composer === "gate-any"
              ? "ANY"
              : "ONE",
      };
    }
  } else if (node?.kind === "status") {
    kind = "statuses";
    record = records.statuses[node.entityId];
  } else if (node?.kind === "transition" || node?.kind === "gate") {
    kind = "transitions";
    record = records.transitions[node.entityId];
  } else if (node?.kind === "target") {
    kind = "approval-targets";
    record = records.targets[node.entityId];
  }

  return (
    <aside
      className={`overflow-y-auto bg-slate-50 p-4 ${
        compact
          ? "max-h-none border-t border-slate-200"
          : "max-h-[44rem] border-l border-slate-200"
      }`}
    >
      <div className="mb-4 flex items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold text-slate-950">
            {composer ? "Add to workflow" : "Selected node"}
          </h2>
          <p className="mt-1 text-xs text-slate-500">
            Server validation and audit apply to every save.
          </p>
        </div>
        {composer && (
          <button
            aria-label="Close add panel"
            className="rounded-md p-1 text-slate-500 hover:bg-slate-200"
            onClick={() => onCompose(null)}
            type="button"
          >
            <Plus className="rotate-45" size={16} />
          </button>
        )}
      </div>
      {node && !composer && (
        <>
          <div className="mb-4 rounded-lg border border-slate-200 bg-white p-3">
            <p className="text-xs font-medium tracking-wide text-slate-500 uppercase">
              {node.kind}
            </p>
            <p className="mt-1 text-sm font-semibold text-slate-900">
              {node.label}
            </p>
            <div className="mt-3 grid grid-cols-2 gap-2">
              {[
                { label: "Left", dx: -24, dy: 0, Icon: ArrowLeft },
                { label: "Right", dx: 24, dy: 0, Icon: ArrowRight },
                { label: "Up", dx: 0, dy: -24, Icon: ArrowUp },
                { label: "Down", dx: 0, dy: 24, Icon: ArrowDown },
              ].map(({ label, dx, dy, Icon }) => (
                <button
                  aria-label={`Move ${label}`}
                  className="inline-flex items-center justify-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  key={label}
                  onClick={() => onMove(dx, dy)}
                  type="button"
                >
                  <Icon aria-hidden="true" size={14} /> {label}
                </button>
              ))}
            </div>
            {node.kind === "status" && (
              <button
                className={`${secondaryButtonClasses} mt-3 w-full justify-center`}
                onClick={() => onCompose("transition")}
                type="button"
              >
                <GitBranch aria-hidden="true" size={15} /> Connect status
              </button>
            )}
            {(node.kind === "transition" || node.kind === "gate") && (
              <button
                className={`${secondaryButtonClasses} mt-3 w-full justify-center`}
                onClick={() => onCompose("target")}
                type="button"
              >
                <Target aria-hidden="true" size={15} /> Add approval target
              </button>
            )}
          </div>
        </>
      )}
      {kind ? (
        <ConfigEditor
          key={`${kind}-${record?.id ?? composer ?? node?.id ?? "new"}`}
          kind={kind}
          options={options}
          record={record}
        />
      ) : (
        <p className="rounded-lg border border-dashed border-slate-300 bg-white p-5 text-sm text-slate-600">
          Select a node to inspect it, or add a node from the palette.
        </p>
      )}
    </aside>
  );
}

function ConnectorLayer({
  graph,
}: {
  graph: ReturnType<typeof createWorkflowGraph>;
}) {
  const lookup = new Map(graph.nodes.map((node) => [node.id, node]));
  return (
    <svg
      aria-hidden="true"
      className="absolute inset-0 h-[1600px] w-[2200px] overflow-visible"
    >
      <defs>
        <marker
          id="workflow-arrow"
          markerHeight="8"
          markerWidth="8"
          orient="auto"
          refX="7"
          refY="4"
        >
          <path d="M 0 0 L 8 4 L 0 8 z" fill="#64748b" />
        </marker>
        <marker
          id="workflow-approval-arrow"
          markerHeight="8"
          markerWidth="8"
          orient="auto"
          refX="7"
          refY="4"
        >
          <path d="M 0 0 L 8 4 L 0 8 z" fill="#0284c7" />
        </marker>
      </defs>
      {graph.edges.map((edge) => {
        const from = lookup.get(edge.from);
        const to = lookup.get(edge.to);
        if (!from || !to) return null;
        const approval = edge.kind === "approval";
        const fromWidth = workflowNodeWidth(from.kind);
        const toWidth = workflowNodeWidth(to.kind);
        const fromOnLeft = from.x <= to.x;
        const startX = fromOnLeft ? from.x + fromWidth : from.x;
        const startY = from.y + nodeHeight[from.kind] / 2;
        const endX = fromOnLeft ? to.x : to.x + toWidth;
        const endY = to.y + nodeHeight[to.kind] / 2;
        const bend = Math.max(48, Math.abs(endX - startX) / 2);
        const direction = fromOnLeft ? 1 : -1;
        return (
          <path
            className={approval ? "text-sky-600" : "text-slate-500"}
            d={`M ${startX} ${startY} C ${startX + bend * direction} ${startY}, ${endX - bend * direction} ${endY}, ${endX} ${endY}`}
            fill="none"
            key={edge.id}
            markerEnd={`url(#workflow-${approval ? "approval-" : ""}arrow)`}
            stroke="currentColor"
            strokeDasharray={approval ? "5 4" : undefined}
            strokeWidth={2}
          />
        );
      })}
    </svg>
  );
}

function Minimap({
  graph,
  selectedNodeId,
}: {
  graph: ReturnType<typeof createWorkflowGraph>;
  selectedNodeId: string | null;
}) {
  const maxX = Math.max(
    1400,
    ...graph.nodes.map((node) => node.x + workflowNodeWidth(node.kind) + 80),
  );
  const maxY = Math.max(
    800,
    ...graph.nodes.map((node) => node.y + nodeHeight[node.kind] + 80),
  );
  return (
    <div
      aria-label="Workflow minimap"
      className="pointer-events-none absolute right-3 bottom-3 h-28 w-44 rounded-lg border border-slate-300 bg-white/90 p-2 shadow-lg"
    >
      <svg className="h-full w-full" viewBox={`0 0 ${maxX} ${maxY}`}>
        {graph.nodes.map((node) => (
          <rect
            fill={
              node.id === selectedNodeId
                ? "#0f766e"
                : node.kind === "transition"
                  ? "#334155"
                  : node.kind === "target"
                    ? "#bae6fd"
                    : "#e2e8f0"
            }
            height={nodeHeight[node.kind]}
            key={node.id}
            rx={10}
            width={workflowNodeWidth(node.kind)}
            x={node.x}
            y={node.y}
          />
        ))}
      </svg>
    </div>
  );
}

function NodeIcon({ kind }: { kind: WorkflowNode["kind"] }) {
  const Icon =
    kind === "status"
      ? CircleDot
      : kind === "transition"
        ? GitBranch
        : kind === "gate"
          ? ShieldCheck
          : UserRound;
  return (
    <span className="mt-0.5 shrink-0 rounded-md bg-current/10 p-1.5">
      <Icon aria-hidden="true" size={15} />
    </span>
  );
}

function ValidationStrip({
  errors,
  unpublished,
  warnings,
}: {
  errors: ReturnType<typeof validateWorkflowGraph>;
  unpublished: boolean;
  warnings: ReturnType<typeof validateWorkflowGraph>;
}) {
  const count = errors.length + warnings.length + (unpublished ? 1 : 0);
  return (
    <section
      aria-label="Workflow validation"
      className={`flex flex-wrap items-start gap-3 rounded-xl border px-4 py-3 text-sm ${
        errors.length > 0
          ? "border-red-200 bg-red-50 text-red-950"
          : "border-amber-200 bg-amber-50 text-amber-950"
      }`}
    >
      <AlertTriangle aria-hidden="true" className="mt-0.5 shrink-0" size={18} />
      <div className="min-w-0 flex-1">
        <p className="font-semibold">
          {errors.length > 0
            ? `${errors.length} issue${errors.length === 1 ? "" : "s"} must be resolved`
            : count === 0
              ? "Workflow is ready to publish"
              : "Review before publishing"}
        </p>
        <ul className="mt-1 space-y-0.5 text-xs">
          {errors.slice(0, 4).map((message, index) => (
            <li key={`${message.message}-${index}`}>{message.message}</li>
          ))}
          {warnings.slice(0, 3).map((message, index) => (
            <li key={`${message.message}-${index}`}>{message.message}</li>
          ))}
          {unpublished && (
            <li>Saved or canvas changes have not been published.</li>
          )}
        </ul>
      </div>
      {count > 7 && (
        <span className="text-xs font-medium">
          {count} checks shown in detail
        </span>
      )}
    </section>
  );
}

function LinearWorkflow({
  onSelect,
  selectedNodeId,
  source,
}: {
  onSelect: (nodeId: string) => void;
  selectedNodeId: string | null;
  source: WorkflowGraphSource;
}) {
  const graph = createWorkflowGraph(source);
  return (
    <ol className="divide-y divide-slate-100">
      {graph.nodes
        .filter((node) => node.kind !== "gate")
        .map((node) => (
          <li key={node.id}>
            <button
              aria-pressed={selectedNodeId === node.id}
              className="flex w-full items-center gap-3 p-4 text-left hover:bg-slate-50"
              onClick={() => onSelect(node.id)}
              type="button"
            >
              <NodeIcon kind={node.kind} />
              <span className="min-w-0">
                <span className="block text-sm font-semibold text-slate-900">
                  {node.label}
                </span>
                <span className="block text-xs text-slate-600">
                  {node.kind} · {node.subtitle}
                </span>
              </span>
            </button>
          </li>
        ))}
    </ol>
  );
}

function ImpactPanel({
  conditionCount,
  source,
  versions,
}: {
  conditionCount: number;
  source: WorkflowGraphSource;
  versions: VersionSummary[];
}) {
  return (
    <section className="grid gap-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm lg:grid-cols-[1fr_auto]">
      <div>
        <h2 className="text-sm font-semibold text-slate-950">Impact preview</h2>
        <p className="mt-1 text-sm text-slate-600">
          Publishing freezes this configuration for new dynamic approval cycles.
          Presentation positions never participate in runtime routing.
        </p>
        <dl className="mt-4 flex flex-wrap gap-x-6 gap-y-2 text-sm">
          {[
            ["Statuses", source.statuses.length],
            ["Transitions", source.transitions.length],
            ["Approval targets", source.targets.length],
            ["Advanced conditions", conditionCount],
          ].map(([label, value]) => (
            <div className="flex gap-2" key={String(label)}>
              <dt className="text-slate-600">{label}</dt>
              <dd className="font-semibold text-slate-900">{value}</dd>
            </div>
          ))}
        </dl>
      </div>
      <div className="min-w-52 border-t border-slate-100 pt-4 lg:border-t-0 lg:border-l lg:pt-0 lg:pl-5">
        <p className="text-xs font-semibold tracking-wide text-slate-500 uppercase">
          Recent versions
        </p>
        <ul className="mt-2 space-y-1 text-sm">
          {versions.length === 0 && (
            <li className="text-slate-500">No version saved.</li>
          )}
          {versions.map((version) => (
            <li className="flex justify-between gap-4" key={version.id}>
              <span className="font-medium text-slate-900">
                v{version.version}
              </span>
              <span className="text-slate-600">
                {version.publishedAt
                  ? new Date(version.publishedAt).toLocaleDateString()
                  : version.status}
              </span>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
