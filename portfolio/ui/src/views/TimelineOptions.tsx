// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
// Ported from portfolio/web/timeline-options.js: the saved comparison of three
// timeline redesigns at #view=timeline-options. That module returned HTML
// strings for repository-app.js to assign to #content.innerHTML, and handed
// two more to modal(), which assigned them to #modal-content.innerHTML. Every
// click went through the app's document-level listener, which read
// data-timeline-* attributes back off the DOM to decide what to open.
//
// Everything below is elements, so nothing is parsed as markup: an intent
// title, a recorded audit field, an attention reason or a line of a committed
// file can no longer carry HTML into the page. The module's esc() helper is
// deliberately gone rather than reimplemented — JSX interpolation already
// produces text nodes, so escaping by hand would double-encode (&amp;lt; where
// the reader should see <).
//
// Class names, ids, ARIA attributes and element order are preserved
// byte-for-byte, because portfolio/web/timeline-options.css is the contract
// with this markup (`.tp-axis>div`, `.tp-story>li:before`, `.tp-file pre>span`).
//
// Two formatters this file is easy to get wrong, both silent text regressions:
//   this module's date()  → shortDate   (day only, no time, no empty guard)
//   this module's words() → wordsOrBlank (keeps case, "" when the value is empty)
// format.ts's date() would add an hour and minute and print "Not recorded" for
// an absent value, and its words() lowercases first, which would turn the
// recorded WORKFLOW_STARTED into "Workflow Started" instead of the
// "WORKFLOW STARTED" this view has always shown.
//
// Old export → new export:
//   timelineMilestones / timelineSpans → unchanged pure functions
//   createTimelineOptions({ api, heading, modal, getParams, navigate })
//     → <TimelineOptionsView params navigate onOpenModal onCloseModal />
//       heading()  → <PageHeading>
//       modal()    → onOpenModal(ModalRequest) whose body is a ReactNode
//       getParams  → the params prop
//       api        → the shared api() from ../api, as the other ported views use
//       .view()    → the component's own load effect
//       .bind()    → onSubmit / onChange on the filter form
//       .reset()   → component state; it is discarded with the component
//
// data-* attributes: nothing under portfolio/scripts/ or scripts/ selects on
// this view. The Playwright checks that mention "timeline"
// (verify-visual-options.mjs, verify-repository-browser.mjs) drive Portfolio's
// own `.v-timeline-*` layout, and engineering/tests/timeline-dom.test.tsx
// covers Engineering's Timeline; neither touches `.tp-*` or data-timeline-*.
// data-timeline-option and data-timeline-design identify the selected option
// and the rendered design, so they stay. data-timeline-event, -nearby, -file,
// -file-id, -file-start, -close and data-action existed only to be read back by
// the click listener, and are replaced by onClick.
import { Fragment, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { api } from "../api";
import { Empty, PageHeading } from "../chrome/Primitives";
import type { ModalRequest } from "../chrome/Modal";
import { phaseNames, shortDate, shortSha, wordsOrBlank } from "../format";
import { href, type HrefValues } from "../router";
import { intentWorkspace, WorkspaceFilter, WorkspaceLink, type InitiativeGroup, type WorkspaceRef, type WorkspaceScoped } from "./WorkspacesView";

const DAY = 86400000;
/** Time of day only. The module's own formatter; format.ts has no time variant. */
const time = (value: string | number): string =>
  new Date(value).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
/**
 * Day and time, or the recorded absence of one. Built on shortDate, not date.
 * Takes a timestamp as well as an ISO string, because the delivery panel head
 * stamps the two ends of its computed range.
 */
const stamp = (value: string | number | null | undefined): string => value ? `${shortDate(value)}, ${time(value)}` : "Not recorded";
const elapsed = (value: number): string => value < 3600000 ? `${Math.max(1, Math.floor(value / 60000))}m` : value < DAY
  ? `${Math.floor(value / 3600000)}h ${Math.floor(value % 3600000 / 60000)}m` : `${Math.floor(value / DAY)}d ${Math.floor(value % DAY / 3600000)}h`;
/** The five lifecycle phases in lane order; format.ts declares them in that order. */
const phases: Array<[string, string]> = Object.entries(phaseNames);
const stages: Record<string, string[]> = {
  initialization: ["workspace-scaffold", "workspace-detection", "state-init"],
  ideation: ["intent-capture", "market-research", "feasibility", "scope-definition", "team-formation", "rough-mockups", "approval-handoff"],
  inception: ["reverse-engineering", "practices-discovery", "requirements-analysis", "user-stories", "application-design", "refined-mockups", "units-generation", "delivery-planning"],
  construction: ["functional-design", "nfr-requirements", "nfr-design", "infrastructure-design", "code-generation", "build-and-test", "ci-pipeline"],
  operation: ["deployment-pipeline", "environment-provisioning", "deployment-execution", "observability-setup", "performance-validation", "incident-response", "feedback-optimization"]
};
const phaseOf = (e: TimelineEvent): string | null => {
  const explicit = e.fields["From phase"] || e.fields.Phase;
  if (explicit && phases.some(([id]) => id === explicit)) return explicit;
  return Object.keys(stages).find(id => stages[id].includes(e.stage ?? "")) || null;
};
/** category, label, tone, glyph. */
type Kind = [string, string, string, string];
const kinds: Record<string, Kind> = {
  WORKFLOW_STARTED: ["started", "Intent started", "run", "▶"],
  WORKFLOW_COMPLETED: ["completed", "Intent completed", "ok", "✓"],
  PHASE_STARTED: ["progress", "Phase started", "run", "▶"],
  PHASE_COMPLETED: ["progress", "Phase completed", "ok", "✓"],
  PHASE_SKIPPED: ["progress", "Phase skipped", "dim", "–"],
  UNIT_COMPLETED: ["progress", "Unit completed", "ok", "✓"],
  STAGE_AWAITING_APPROVAL: ["decision", "Approval requested", "wait", "◆"],
  GATE_APPROVED: ["decision", "Gate approved", "ok", "◆"],
  GATE_REJECTED: ["revision", "Changes requested", "bad", "↺"],
  PLAN_APPROVAL_RECORDED: ["decision", "Plan approved", "ok", "◇"],
  PLAN_APPROVAL_OVERRIDDEN: ["decision", "Plan approval overridden", "wait", "◇"],
  PLAN_APPROVAL_BLOCKED: ["blocker", "Plan approval blocked", "bad", "×"],
  STAGE_REVISING: ["revision", "Revision started", "pur", "↺"],
  WORKFLOW_PARKED: ["paused", "Intent parked", "dim", "Ⅱ"],
  WORKFLOW_UNPARKED: ["started", "Intent resumed", "run", "↺"],
  UNIT_PAUSED: ["paused", "Unit paused", "dim", "Ⅱ"],
  UNIT_RESUMED: ["started", "Unit resumed", "run", "↺"]
};
const statusTones: Record<string, string> = {
  blocked: "bad", awaiting_approval: "wait", revising: "pur", completed: "ok", parked: "dim", archived: "dim"
};
const statusTone = (i: { status: string }): string => statusTones[i.status] || "run";
const phaseStateLabels: Record<string, string> = {
  completed: "Completed", underway: "In progress at last audit", skipped: "Skipped", not_recorded: "Not recorded"
};

interface TimelineOption {
  id: string; letter: string; name: string; intent: string; detail: string; recommended?: boolean;
}
const options: TimelineOption[] = [
  { id: "delivery", letter: "A", name: "Delivery timeline", intent: "Compare progress and waiting across intents.", detail: "Calendar lanes, phase spans, and approval or blocker markers.", recommended: true },
  { id: "activity", letter: "B", name: "Portfolio activity", intent: "See what changed and what needs follow-up.", detail: "A dated story of milestones across all workspaces." },
  { id: "journeys", letter: "C", name: "Intent journeys", intent: "Review how each intent reached its current state.", detail: "Phase paths with an expandable history for each intent." }
];

/** One recorded audit event, as the intent detail payload returns it. */
export interface TimelineEvent {
  id: string;
  type: string;
  at: string | null;
  stage: string | null;
  unit: string | null;
  fields: Record<string, string>;
  ref: { line: number };
  path: string;
}

/** A recorded event promoted to a milestone, with its presentation decided. */
export interface Milestone extends Omit<TimelineEvent, "at"> {
  at: string;
  category: string;
  label: string;
  tone: string;
  glyph: string;
  phase: string | null;
  headline: string;
}

/** One observed phase visit. Never a forecast: it stops at a recorded event. */
export interface TimelineSpan {
  id: string;
  name: string;
  start: string;
  end: string;
  completed: boolean;
  skipped: boolean;
  event: TimelineEvent;
}

/**
 * The attention fields this view reads. Kept local rather than imported from
 * AttentionView: the vanilla module never depended on attention-view.js, and
 * this is the whole slice of an item the three designs show.
 */
export interface TimelineAttention {
  kind: string;
  label: string;
  since: string | null;
  evidence: string[];
  reason: string;
  decision: string | null;
  nextStep: string;
  owner: string | null;
}

/** A committed audit or artifact file the evidence dialog links through to. */
export interface TimelineFile {
  id: string;
  kind: string;
  path: string;
  evidence: string[];
}

/** GET /api/leadership/intents/:id, narrowed to what the three designs read. */
export interface TimelineIntent extends WorkspaceScoped {
  intentId: string;
  title: string;
  workspace: string;
  workspaceId: string;
  status: string;
  statusLabel: string;
  stage: string | null;
  lastEventAt: string | null;
  head: string;
  sessionsRecorded: number;
  publication: { at: string | null };
  phases: Array<{ id: string; name: string; status: string }>;
  initiatives?: Array<{ id: string; name: string }>;
  delivery?: { unitsBuilt: number | null; unitsTotal: number | null } | null;
  attention: TimelineAttention[];
  evidence: TimelineEvent[];
  deliveryDetail: { files: TimelineFile[] };
}

/** An intent with its milestones derived once, as `models` held before. */
export interface TimelineModel extends TimelineIntent {
  milestones: Milestone[];
}

/** GET /api/leadership, narrowed to the fields this view reads. */
interface TimelineOverview {
  asOf: string;
  intents: Array<{ intentId: string; title: string }>;
  workspaces: WorkspaceRef[];
  initiativeGroups: InitiativeGroup[];
  summary: { matchingIntents: number };
  limit: number;
}

/** One page of a committed file, from /api/leadership/intents/:id/files/:fileId. */
interface TimelineFilePage {
  source: { path: string };
  lines: Array<{ number: number; text: string }>;
  firstLine: number;
  lastLine: number;
  totalLines: number;
  previousLine: number | null;
  nextLine: number | null;
  redacted: boolean;
}

const describe = (e: TimelineEvent): string =>
  e.fields.Reason || e.fields["Decision needed"] || e.fields.Impact || e.fields["Next Action"] || e.fields.Details || "";

const errorMessage = (error: unknown): string => error instanceof Error ? error.message : String(error);

/** Only recorded milestones; a generic decision record never implies approval. */
export function timelineMilestones(intent: { evidence?: TimelineEvent[] | null }): Milestone[] {
  return (intent.evidence || []).flatMap((e): Milestone[] => {
    if (!e.at || !Number.isFinite(Date.parse(e.at)) || e.fields.Workflow?.startsWith("single-stage:")) return [];
    let kind: Kind | null | undefined = kinds[e.type];
    if (e.type === "REVIEW_COMPLETED") kind = e.fields.Verdict === "NOT-READY"
      ? ["revision", "Review needs changes", "bad", "×"] : e.fields.Verdict === "READY" ? ["progress", "Review ready", "ok", "✓"] : null;
    if (e.type === "SENSOR_FAILED" && /\b(blocking|blocked|blocks)\b/i.test(e.fields["Gate effect"] || e.fields["Gate Effect"] || "") &&
      !/non[- ]?block/i.test(e.fields["Gate effect"] || e.fields["Gate Effect"] || "")) kind = ["blocker", "Blocking check failed", "bad", "×"];
    if (!kind) return [];
    const [category, label, tone, glyph] = kind, phase = phaseOf(e);
    const subject = e.type.startsWith("PHASE_") ? wordsOrBlank(phase) : e.unit || wordsOrBlank(e.stage);
    return [{ ...e, at: e.at, category, label, tone, glyph, phase, headline: `${label}${subject ? " · " + subject : ""}` }];
  }).sort((a, b) => a.at.localeCompare(b.at));
}

/** Phase spans stop at observed events. They are not forecasts or active effort. */
export function timelineSpans(intent: { evidence?: TimelineEvent[] | null }): TimelineSpan[] {
  const events = (intent.evidence || []).filter((e): e is TimelineEvent & { at: string } =>
    !!e.at && Number.isFinite(Date.parse(e.at)) && !e.fields.Workflow?.startsWith("single-stage:"))
    .sort((a, b) => a.at.localeCompare(b.at));
  return phases.flatMap(([id, name]) => {
    const explicit = events.filter(e => phaseOf(e) === id);
    if (!explicit.length) return [];
    const visits: Array<Array<TimelineEvent & { at: string }>> = [];
    for (const e of explicit) {
      if (!visits.length || e.type === "PHASE_STARTED") visits.push([]);
      visits[visits.length - 1].push(e);
    }
    return visits.map(visit => {
      const start = visit[0];
      const end = [...visit].reverse().find(e => ["PHASE_COMPLETED", "PHASE_SKIPPED"].includes(e.type));
      const last = end || visit[visit.length - 1];
      return { id, name, start: start.at, end: last.at, completed: end?.type === "PHASE_COMPLETED",
        skipped: end?.type === "PHASE_SKIPPED", event: end || start };
    });
  });
}

interface TimelineState {
  option: string;
  workspace: string;
  initiative: string;
  q: string;
  window: string;
  category: string;
}

const pick = (value: string | null, allowed: readonly string[], fallback: string): string =>
  value && allowed.includes(value) ? value : fallback;

/** The view's own state, read from the hash. Key order is the link's param order. */
const timelineState = (query: URLSearchParams): TimelineState => ({
  option: pick(query.get("option"), options.map(o => o.id), "delivery"),
  workspace: query.get("workspace") || "", initiative: query.get("initiative") || "", q: query.get("q") || "",
  window: pick(query.get("window"), ["recent", "24h", "7d", "all"], "recent"),
  category: pick(query.get("category"), ["decisions", "completed"], "all")
});

/**
 * The intent link. Built from URLSearchParams rather than the router's href()
 * because this module never dropped empty values: its links have always
 * carried `workspace=&initiative=&q=` when those filters are unset, and href()
 * would strip them. The option and category links do filter, so they use href().
 */
const toIntent = (i: { intentId: string }, s: TimelineState): string =>
  "#" + new URLSearchParams({ view: "intent", id: i.intentId, from: "timeline-options", ...s });

/** Same unfiltered grammar as toIntent(), for the heading's way back. */
const toPortfolio = (s: TimelineState): string =>
  "#" + new URLSearchParams({ view: "portfolio", layout: "map", workspace: s.workspace, initiative: s.initiative });

/**
 * The vanilla tag(). Hand-rolled rather than reusing Primitives' <Badge>, which
 * emits `tag <color>`: timeline-options.css styles `.tp-badge.tp-<tone>` and
 * defines neither of the classes Badge would force on this markup.
 */
function StatusBadge({ intent }: { intent: { status: string; statusLabel: string } }) {
  return <span className={`tp-badge tp-${statusTone(intent)}`}>{intent.statusLabel}</span>;
}

/**
 * The vanilla eventButton(). The empty `extra` keeps the trailing space the
 * string template produced, and no `type` is set, so the attribute set is the
 * one the stylesheet was written against.
 */
function EventButton({ extra = "", onClick, children }: { extra?: string; onClick: () => void; children: ReactNode }) {
  return <button className={`tp-event-button ${extra}`} onClick={onClick}>{children}</button>;
}

/**
 * Invalidates an in-flight file request when the dialog that asked for it goes
 * away. The vanilla module bumped modalEpoch from the #modal element's own
 * "close" event; this view does not reach outside its own tree, so the body it
 * hands over carries the guard instead, and unmounting it — the close button,
 * Escape, a backdrop dismissal, or a newer dialog taking this slot — is what
 * cancels the handover. Renders nothing.
 */
function DialogLifetime({ onDismissed }: { onDismissed: () => void }) {
  useEffect(() => onDismissed, [onDismissed]);
  return null;
}

export interface TimelineOptionsViewProps {
  /** Current hash params: `option`, `workspace`, `initiative`, `q`, `window`, `category`. */
  params: URLSearchParams;
  navigate: (view: string, values?: HrefValues) => void;
  onOpenModal: (request: ModalRequest) => void;
  onCloseModal: () => void;
}

interface Loaded {
  data: TimelineOverview;
  asOf: string;
  models: TimelineModel[];
  /** How many summaries the preview folded together, for the bounded-preview note. */
  previewed: number;
  failures: string[];
}

/**
 * The saved comparison of three timeline designs. The render helpers below stay
 * nested, as the factory's closures were: delivery(), activity(), journeys(),
 * spotlight() and storyList() all read the same resolved state, clock and
 * handlers, and threading those through five component signatures would invent
 * a prop surface the port does not need.
 */
export function TimelineOptionsView({ params, navigate, onOpenModal, onCloseModal }: TimelineOptionsViewProps) {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [error, setError] = useState<string | null>(null);
  const search = params.toString();
  // The vanilla view() ran again on every navigation, so the data and the
  // `asOf` clock were re-read whenever any parameter changed. Keyed on the
  // whole query, this effect keeps that.
  useEffect(() => {
    let cancelled = false;
    setLoaded(null);
    void (async () => {
      try {
        const s = timelineState(new URLSearchParams(search));
        const filters = new URLSearchParams();
        for (const key of ["workspace", "initiative", "q"] as const) if (s[key]) filters.set(key, s[key]);
        const data = await api<TimelineOverview>("/api/leadership?" + filters);
        const summaries = [...data.intents];
        // A comparison preview is bounded; the actual portfolio retains full paging.
        for (let page = 2; page <= Math.min(3, Math.ceil(data.summary.matchingIntents / data.limit)); page++) {
          const next = new URLSearchParams(filters);
          next.set("page", String(page));
          summaries.push(...(await api<TimelineOverview>("/api/leadership?" + next)).intents);
        }
        const intents: TimelineIntent[] = [], failures: string[] = [];
        for (let index = 0; index < summaries.length; index += 4) {
          const batch = await Promise.allSettled(summaries.slice(index, index + 4)
            .map(i => api<TimelineIntent>("/api/leadership/intents/" + i.intentId)));
          batch.forEach((result, offset) => result.status === "fulfilled"
            ? intents.push(result.value) : failures.push(summaries[index + offset].title));
        }
        if (cancelled) return;
        setLoaded({ data, asOf: data.asOf, previewed: summaries.length, failures,
          models: intents.map(i => ({ ...i, milestones: timelineMilestones(i) })) });
        setError(null);
      } catch (failure) {
        if (!cancelled) setError(errorMessage(failure));
      }
    })();
    return () => { cancelled = true; };
  }, [search]);

  // Stands in for the vanilla modalEpoch, which a pending file request compared
  // against before it wrote into the dialog.
  const epoch = useRef(0);
  const dismiss = useCallback(() => { epoch.current++; }, []);

  if (error) return <Empty title="This view is unavailable" description={error} />;
  if (!loaded) return <div className="loading">Loading the timeline designs…</div>;

  const { data, asOf, models, previewed, failures } = loaded;
  const s = timelineState(params);
  const selected = options.find(o => o.id === s.option) ?? options[0];

  function openEvidence(i: TimelineModel, e: TimelineEvent, members: TimelineEvent[]) {
    try {
      const milestone = timelineMilestones(i).find(m => m.id === e.id);
      const files = i.deliveryDetail.files.filter(f => f.evidence.includes(e.id));
      const reason = i.attention.find(a => a.evidence.includes(e.id));
      const nearby = members.filter(m => m.id !== e.id);
      const fields = Object.entries(e.fields).filter(([key]) => !key.startsWith("Tokens") && !key.startsWith("Cache"));
      epoch.current++;
      onOpenModal({
        title: milestone?.headline || wordsOrBlank(e.type),
        description: `${i.title} · ${i.workspace}`,
        body: (
          <>
            <DialogLifetime onDismissed={dismiss} />
            <div className="timeline-preview tp-evidence">
              <div className="tp-evidence-times">
                <div><span>Event recorded</span><strong>{stamp(e.at)}</strong></div>
                <div><span>Audit published</span><strong>{stamp(i.publication.at)}</strong></div>
              </div>
              {nearby.length ? (
                <div className="tp-nearby">
                  <h3>Also in this marker</h3>
                  {nearby.map(event => (
                    <EventButton key={event.id} onClick={() => openEvidence(i, event, [])}>
                      {stamp(event.at)} · {i.milestones.find(m => m.id === event.id)?.headline || wordsOrBlank(event.type)}
                    </EventButton>
                  ))}
                </div>
              ) : null}
              {reason || describe(e) ? (
                <div className="tp-evidence-summary">
                  <h3>{reason?.decision || "What happened"}</h3>
                  <p>{reason?.reason || describe(e)}</p>
                  {reason?.nextStep ? <p><b>Next step:</b> {reason.nextStep}</p> : null}
                </div>
              ) : null}
              <h3>Recorded evidence</h3>
              <dl className="tp-evidence-fields">
                {fields.length
                  ? fields.map(([key, value]) => <div key={key}><dt>{key}</dt><dd>{value}</dd></div>)
                  : <div><dt>Event</dt><dd>{e.type}</dd></div>}
              </dl>
              <h3>Source files</h3>
              <div className="tp-source-files">
                {files.map(file => (
                  <button key={file.id} className="secondary" onClick={() => { void openFile(i, e, file); }}>
                    {file.kind === "audit" ? "Read audit file" : file.path.split("/").at(-1)} ↗
                  </button>
                ))}
              </div>
              <p className="tp-source-path">{e.path}:{e.ref.line}<br />Snapshot <code>{shortSha(i.head)}</code></p>
            </div>
          </>
        ),
        footer: (
          <>
            <a className="secondary" href={toIntent(i, s)} onClick={onCloseModal}>Open full intent →</a>
            <button className="primary" onClick={onCloseModal}>Done</button>
          </>
        )
      });
    } catch (failure) {
      openUnavailable(failure);
    }
  }

  /**
   * Reads one page of a committed file and only then replaces the dialog, as
   * the vanilla did: the evidence panel stays on screen while the page loads.
   * A response that arrives after the dialog moved on is dropped. The failure
   * notice is not epoch-guarded, which is also what the vanilla catch did.
   */
  async function openFile(i: TimelineModel, e: TimelineEvent, file: TimelineFile, start?: number) {
    try {
      const mine = ++epoch.current;
      const url = `/api/leadership/intents/${i.intentId}/files/${file.id}?checkpoint=${encodeURIComponent(i.head)}`;
      const page = await api<TimelineFilePage>(url + "&start=" + (start || (file.kind === "audit" ? Math.max(1, e.ref.line - 3) : 1)));
      if (mine !== epoch.current) return;
      const paging: Array<[number | null, string]> = [[page.previousLine, "Previous lines"], [page.nextLine, "Next lines"]];
      onOpenModal({
        title: file.path.split("/").at(-1),
        description: `${i.title} · committed snapshot ${shortSha(i.head)}`,
        body: (
          <>
            <DialogLifetime onDismissed={dismiss} />
            <div className="timeline-preview tp-file">
              <p>{page.source.path}</p>
              {/*
                The vanilla joined these spans with "\n", between the spans and
                not inside them. Inside a <pre> that separator is rendered text
                rather than layout whitespace, so it is kept rather than dropped.
              */}
              <pre>{page.lines.map((line, index) => (
                <Fragment key={line.number}>
                  {index ? "\n" : null}
                  <span className={file.kind === "audit" && line.number === e.ref.line ? "tp-file-highlight" : ""}><b>{line.number}</b>{line.text}</span>
                </Fragment>
              ))}</pre>
              <p>Lines {page.firstLine}–{page.lastLine} of {page.totalLines}{page.redacted ? " · sensitive values redacted" : ""}</p>
            </div>
          </>
        ),
        footer: (
          <>
            <button className="secondary" onClick={() => openEvidence(i, e, [])}>← Evidence</button>
            {paging.map(([at, label]) => at
              ? <button key={label} className="secondary" onClick={() => { void openFile(i, e, file, at); }}>{label}</button>
              : null)}
            <a className="secondary" href={url + "&download=true"}>Download file</a>
            <button className="primary" onClick={onCloseModal}>Done</button>
          </>
        )
      });
    } catch (failure) {
      openUnavailable(failure);
    }
  }

  function openUnavailable(failure: unknown) {
    onOpenModal({
      title: "Evidence unavailable",
      description: errorMessage(failure),
      body: <DialogLifetime onDismissed={dismiss} />,
      footer: <button className="primary" onClick={onCloseModal}>Close</button>
    });
  }

  function range(intents: TimelineModel[]): { start: number; end: number } {
    const end = Date.parse(asOf);
    const earliest = Math.min(end, ...intents.flatMap(i => i.milestones.map(e => Date.parse(e.at))));
    if (s.window === "recent") {
      const recent = intents.flatMap(i => i.milestones.map(e => Date.parse(e.at))).filter(at => at >= end - DAY && at <= end);
      if (recent.length) {
        const first = Math.min(...recent), last = Math.max(...recent), padding = Math.max(300000, (last - first) * .04);
        return { start: first - padding, end: Math.min(end, last + padding) };
      }
    }
    return { end, start: s.window === "all" ? earliest - 3600000 : end - (s.window === "7d" ? 7 * DAY : DAY) };
  }
  const inRange = (e: Milestone, r: { start: number; end: number }): boolean =>
    Date.parse(e.at) >= r.start && Date.parse(e.at) <= r.end;

  function storyList(i: TimelineModel, events: Milestone[]) {
    return (
      <ol className="tp-story">
        {events.map(e => (
          <li key={e.id} className={`tp-${e.tone}`}>
            <span className="tp-story-dot">{e.glyph}</span>
            <div>
              <time>{stamp(e.at)}</time>
              <EventButton onClick={() => openEvidence(i, e, [])}>{e.headline}</EventButton>
              {describe(e) ? <p>{describe(e)}</p> : null}
            </div>
          </li>
        ))}
      </ol>
    );
  }

  function spotlight(i: TimelineModel) {
    const attention = i.attention.find(a => !["freshness", "sync"].includes(a.kind));
    const keyEvent = [...i.milestones].reverse().find(e => attention?.evidence?.includes(e.id)) || i.milestones.at(-1);
    return (
      <aside className="tp-spotlight">
        <div className="tp-section-label">A CLOSER LOOK</div>
        <a className="tp-intent-title" href={toIntent(i, s)}>{i.title} ↗</a>
        <p className="tp-context">{i.workspace}</p>
        <StatusBadge intent={i} />
        {attention ? (
          <div className={`tp-reason tp-${statusTone(i)}`}>
            <strong>{attention.decision || attention.label}</strong>
            <p>{attention.reason || ""}</p>
            {attention.owner ? <small>Owner · {attention.owner}</small> : null}
            {keyEvent ? <EventButton onClick={() => openEvidence(i, keyEvent, [])}>Read evidence →</EventButton> : null}
          </div>
        ) : null}
        <h3>Recent milestones</h3>
        {storyList(i, [...i.milestones].slice(-4))}
        <a className="secondary" href={toIntent(i, s)}>Open full intent →</a>
      </aside>
    );
  }

  function delivery(intents: TimelineModel[]) {
    const r = range(intents), width = 800;
    const x = (at: string): number => 12 + Math.max(0, Math.min(1, (Date.parse(at) - r.start) / (r.end - r.start))) * (width - 24);
    const groups = new Map<string, { workspace: WorkspaceRef | null; intents: TimelineModel[] }>();
    for (const i of intents) {
      const workspace = intentWorkspace(i), id = workspace?.id || "unknown";
      const group = groups.get(id) ?? { workspace, intents: [] };
      groups.set(id, group);
      group.intents.push(i);
    }
    const columns = [0, .25, .5, .75, 1];
    const grid = columns.map(p => <line key={p} x1={12 + p * 776} x2={12 + p * 776} y1="0" y2="56" className="tp-grid-line" />);
    const focus = intents.find(i => ["awaiting_approval", "blocked"].includes(i.status)) ?? intents[0];
    return (
      <div className="tp-delivery-layout">
        <section className="tp-surface tp-lanes">
          <div className="tp-panel-head">
            <div>
              <h2>Delivery timeline</h2>
              <p>{stamp(r.start)} – {stamp(r.end)} · {s.window === "recent" ? "fitted to events from the last 24 hours" : "calendar time"}</p>
            </div>
            <span className="tp-quiet">Click a bar or marker for evidence</span>
          </div>
          <div className="tp-lanes-scroll" tabIndex={0} role="region" aria-label="Intent delivery timeline">
            <div className="tp-lanes-inner">
              <div className="tp-axis">
                <span>Workspace / intent</span>
                <div>{columns.map(p => (
                  <span key={p}>{["recent", "24h"].includes(s.window) ? time(r.start + p * (r.end - r.start)) : shortDate(r.start + p * (r.end - r.start))}</span>
                ))}</div>
                <span>Last recorded status</span>
              </div>
              {/*
                A keyed Fragment, not a wrapper element: the band and the lane
                rows were siblings of .tp-axis, and a group wrapper would make
                `.tp-lane-row:last-child` match the last row of every group
                instead of the last row in the scroller.
              */}
              {[...groups.entries()].map(([id, g]) => (
                <Fragment key={id}>
                  <div className="tp-workspace-band"><WorkspaceLink workspace={g.workspace} /><span>{g.intents.length} intents</span></div>
                  {g.intents.map(i => {
                    const spans = timelineSpans(i).filter(p => Date.parse(p.end) >= r.start && Date.parse(p.start) <= r.end);
                    const markers = i.milestones.filter(e => ["decision", "revision", "blocker", "paused", "completed"].includes(e.category) && inRange(e, r));
                    // Close events share a marker so a dense batch remains readable at portfolio scale.
                    const clustered: Array<{ event: Milestone; members: Milestone[] }> = [];
                    for (const e of markers) {
                      const previous = clustered[clustered.length - 1];
                      if (previous && x(e.at) - x(previous.event.at) < 18) {
                        previous.event = e; previous.members.push(e);
                      } else clustered.push({ event: e, members: [e] });
                    }
                    const last = Date.parse(i.lastEventAt ?? ""), before = Number.isFinite(last) && last < r.start;
                    const waiting = i.attention.find((a): a is TimelineAttention & { since: string } =>
                      ["decision", "plan", "question", "check", "review", "revision"].includes(a.kind) && !!a.since);
                    return (
                      <div className="tp-lane-row" key={i.intentId}>
                        <div className="tp-lane-name">
                          <a href={toIntent(i, s)}>{i.title}</a>
                          <small>{i.stage ? wordsOrBlank(i.stage) : i.status === "completed" ? "Workflow completed" : "Stage not recorded"}</small>
                        </div>
                        <svg viewBox="0 0 800 56" preserveAspectRatio="none" role="group" aria-label={i.title + " recorded phase spans"}>
                          {grid}
                          {before ? <text x="15" y="31" className="tp-before">← Last event {shortDate(i.lastEventAt)}</text> : null}
                          {waiting && !before ? (
                            <line x1={x(waiting.since)} x2="788" y1="28" y2="28" className="tp-wait-tail">
                              <title>Unresolved in the last committed audit. {elapsed(Date.parse(asOf) - Date.parse(waiting.since))} since the recorded request; local progress may be newer.</title>
                            </line>
                          ) : null}
                          {spans.map(p => (
                            <a key={`${p.id}:${p.start}`} href={toIntent(i, s)} aria-label={i.title + ": " + p.name}
                              onClick={event => { event.preventDefault(); openEvidence(i, p.event, []); }}>
                              <rect x={x(p.start)} y="19" width={Math.max(3, x(p.end) - x(p.start))} height="18" rx="3"
                                className={`tp-span ${p.completed ? "tp-span-complete" : p.skipped ? "tp-span-skipped" : ""}`} />
                              <title>{p.name + " · " + stamp(p.start) + " → " + stamp(p.end) + " · observed event span"}</title>
                            </a>
                          ))}
                          {clustered.map(({ event: e, members }) => (
                            <a key={e.id} href={toIntent(i, s)}
                              aria-label={i.title + ": " + (members.length > 1 ? members.length + " nearby events" : e.headline)}
                              onClick={event => { event.preventDefault(); openEvidence(i, e, members); }}>
                              <circle cx={x(e.at)} cy="28" r="10" className={`tp-marker tp-${e.tone}`} />
                              <text x={x(e.at)} y="32" textAnchor="middle" className={`tp-marker-glyph tp-${e.tone}`}>{members.length > 1 ? members.length : e.glyph}</text>
                              <title>{e.headline + " · " + stamp(e.at) + (members.length > 1 ? ` · ${members.length} nearby events` : "")}</title>
                            </a>
                          ))}
                        </svg>
                        <div className="tp-lane-state"><StatusBadge intent={i} /><small>{stamp(i.lastEventAt)}</small></div>
                      </div>
                    );
                  })}
                </Fragment>
              ))}
            </div>
          </div>
          <div className="tp-legend">
            <span><i className="tp-legend-complete"></i>Completed phase</span>
            <span><i className="tp-legend-observed"></i>Observed phase span</span>
            <span className="tp-wait">◆ Approval</span>
            <span className="tp-bad">× Blocker / revision</span>
            <span className="tp-dim">Ⅱ Parked</span>
          </div>
          <p className="tp-footnote">Bars stop at recorded events. Dashed lines show elapsed time after an unresolved request; they do not confirm that work is still waiting locally. Zoom in for closely spaced milestones.</p>
        </section>
        {focus ? spotlight(focus) : null}
      </div>
    );
  }

  function activity(intents: TimelineModel[]) {
    const r = range(intents);
    const events = intents.flatMap(intent => intent.milestones.filter(e => inRange(e, r) &&
      (s.category === "all" || s.category === "decisions" && ["decision", "blocker", "revision"].includes(e.category) || s.category === "completed" && e.category === "completed"))
      .map(event => ({ intent, event }))).sort((a, b) => b.event.at.localeCompare(a.event.at));
    const days = new Map<string, Map<string, { intent: TimelineModel; events: Milestone[] }>>();
    for (const { intent, event } of events) {
      const day = new Date(event.at).toLocaleDateString("en-CA");
      const groups = days.get(day) ?? new Map<string, { intent: TimelineModel; events: Milestone[] }>();
      days.set(day, groups);
      const group = groups.get(intent.intentId) ?? { intent, events: [] };
      groups.set(intent.intentId, group);
      group.events.push(event);
    }
    return (
      <div className="tp-activity-layout">
        <section className="tp-surface">
          <div className="tp-panel-head">
            <div><h2>Portfolio activity</h2><p>Meaningful changes from committed audit history</p></div>
            <nav className="tp-segmented" aria-label="Activity categories">
              {([["all", "All milestones"], ["decisions", "Decisions & blockers"], ["completed", "Completed intents"]] as Array<[string, string]>).map(([id, label]) => (
                <a key={id} href={href("timeline-options", { ...s, category: id })} aria-current={s.category === id ? "page" : undefined}>{label}</a>
              ))}
            </nav>
          </div>
          <div className="tp-feed">
            {days.size ? [...days.entries()].map(([day, groups]) => {
              const first = [...groups.values()][0].events[0];
              return (
                <section className="tp-feed-day" key={day}>
                  <div className="tp-day-heading"><h3>{shortDate(first.at)}</h3><span>{groups.size} intents updated</span></div>
                  {[...groups.values()].map(({ intent: i, events: dayEvents }) => {
                    const e = dayEvents[0];
                    return (
                      <article className="tp-feed-item" key={i.intentId}>
                        <span className={`tp-feed-glyph tp-${e.tone}`}>{e.glyph}</span>
                        <div>
                          <div className="tp-feed-meta">
                            <a href={toIntent(i, s)}>{i.title}</a>
                            <span>· {i.workspace}</span>
                            <time>{time(e.at)}</time>
                          </div>
                          <EventButton extra="tp-feed-headline" onClick={() => openEvidence(i, e, [])}>{e.headline}</EventButton>
                          {describe(e)
                            ? <p>{describe(e)}</p>
                            : <p>{e.phase ? wordsOrBlank(e.phase) + " · " : ""}Milestone recorded in the intent’s audit.</p>}
                          {e.fields.Owner ? <span className="tp-owner">Owner · {e.fields.Owner}</span> : null}
                          <div className="tp-feed-actions">
                            <EventButton onClick={() => openEvidence(i, e, [])}>Read evidence ↗</EventButton>
                            <span>Audit committed {stamp(i.publication.at)}</span>
                          </div>
                          {dayEvents.length > 1 ? (
                            <details className="tp-earlier">
                              <summary>{dayEvents.length - 1} earlier milestone{dayEvents.length === 2 ? "" : "s"} that day</summary>
                              {storyList(i, dayEvents.slice(1).reverse())}
                            </details>
                          ) : null}
                        </div>
                      </article>
                    );
                  })}
                </section>
              );
            }) : <div className="tp-empty">No matching milestones in this time range. Try a wider range or another category.</div>}
          </div>
        </section>
        <aside className="tp-surface tp-readout">
          <div className="tp-section-label">IN THIS RANGE</div>
          <strong>{events.length}</strong>
          <p>recorded milestones</p>
          <div className="tp-readout-divider"></div>
          {([["decision", "Approval events"], ["blocker", "Blocker events"], ["completed", "Intent completions"]] as Array<[string, string]>).map(([key, label]) => (
            <div className="tp-readout-row" key={key}><span>{label}</span><b>{events.filter(item => item.event.category === key).length}</b></div>
          ))}
          <div className="tp-readout-divider"></div>
          <h3>Designed for a quick review</h3>
          <p>Read the latest change for each intent, then expand its earlier milestones. Routine file writes stay in the full audit.</p>
          <p className="tp-quiet">Event time leads the story. The commit time shows when that evidence was published.</p>
        </aside>
      </div>
    );
  }

  function journeys(intents: TimelineModel[]) {
    const r = range(intents);
    return (
      <section className="tp-journeys">
        <div className="tp-panel-head">
          <div><h2>Intent journeys</h2><p>Current recorded phase, milestones, and the reason for the latest change</p></div>
          <span className="tp-quiet">Phase paths show order · not elapsed time</span>
        </div>
        {intents.map(i => {
          const events = i.milestones.filter(e => inRange(e, r));
          const attention = i.attention.find(a => !["freshness", "sync"].includes(a.kind));
          const last = events.at(-1);
          return (
            <article className="tp-surface tp-journey" key={i.intentId}>
              <div className="tp-journey-top">
                <div>
                  <p className="tp-section-label">{i.workspace}</p>
                  <a className="tp-intent-title" href={toIntent(i, s)}>{i.title} ↗</a>
                  <p className="tp-context">{i.initiatives?.map(g => g.name).join(" · ") || "No initiative linked"}</p>
                </div>
                <StatusBadge intent={i} />
              </div>
              <div className="tp-phase-path">{i.phases.map(p => {
                const matching = [...i.milestones].reverse().find(e => e.phase === p.id);
                const content = (
                  <>
                    <span className="tp-phase-state">{p.status === "completed" ? "✓" : p.status === "underway" ? "▶" : p.status === "skipped" ? "–" : "○"}</span>
                    <span><strong>{p.name}</strong><small>{phaseStateLabels[p.status]}</small></span>
                  </>
                );
                return matching
                  ? <EventButton key={p.id} extra={`tp-phase-step tp-phase-${p.status}`} onClick={() => openEvidence(i, matching, [])}>{content}</EventButton>
                  : <div className={`tp-phase-step tp-phase-${p.status}`} key={p.id}>{content}</div>;
              })}</div>
              <div className="tp-journey-body">
                <div className="tp-latest-change">
                  <span className="tp-section-label">{attention ? "NEEDS ATTENTION" : "LATEST MILESTONE IN RANGE"}</span>
                  <strong>{attention?.decision || attention?.label || last?.headline || "No milestones in this range"}</strong>
                  <p>{attention?.reason || (last ? describe(last) || stamp(last.at) : "Widen the time range to see this intent’s history.")}</p>
                  {attention?.owner ? <span className="tp-owner">Owner · {attention.owner}</span> : null}
                </div>
                <div className="tp-journey-stats">
                  <div><b>{i.delivery?.unitsBuilt == null ? "—" : `${i.delivery.unitsBuilt}${i.delivery.unitsTotal == null ? "" : " / " + i.delivery.unitsTotal}`}</b><span>units built</span></div>
                  <div><b>{i.sessionsRecorded}</b><span>sessions recorded</span></div>
                  <div><b>{events.length}</b><span>milestones in range</span></div>
                </div>
              </div>
              <details className="tp-journey-history">
                <summary>View milestone history <span>{events.length} events</span></summary>
                {storyList(i, events)}
                {!events.length ? <p>No milestone events in this time range.</p> : null}
              </details>
            </article>
          );
        })}
      </section>
    );
  }

  const submit = (form: HTMLFormElement | null) => {
    if (!form) return;
    navigate("timeline-options", {
      ...s, ...Object.fromEntries([...new FormData(form)].map(([key, value]) => [key, String(value)]))
    });
  };

  return (
    <>
      <PageHeading
        title="A clearer view of progress over time"
        description="Three redesigns inspired by Engineering’s Timeline and Story views."
        actions={<a className="secondary" href={toPortfolio(s)}>Back to portfolio ↗</a>}
        eyebrow="PORTFOLIO · SAVED DESIGN OPTIONS"
      />
      <section className="timeline-preview">
        <nav className="tp-options" aria-label="Timeline design options">
          {options.map(o => (
            <a key={o.id} href={href("timeline-options", { ...s, option: o.id })} data-timeline-option={o.id}
              aria-current={s.option === o.id ? "page" : undefined}>
              <span className="tp-option-letter">{o.letter}</span>
              <div>
                <h2>{o.name}{o.recommended ? <span className="tp-recommend">Recommended</span> : null}</h2>
                <strong>{o.intent}</strong>
                <p>{o.detail}</p>
              </div>
            </a>
          ))}
        </nav>
        <div className="tp-preview-note">
          <span className="tp-preview-label">SAVED FOR LATER</span>
          <span>Timeline is deferred in Portfolio. These design previews remain available for later review.</span>
          <span>Click milestones to inspect evidence.</span>
        </div>
        <form id="timeline-option-filters" className="tp-filterbar"
          onSubmit={event => { event.preventDefault(); submit(event.currentTarget); }}>
          <div className="field">
            <label htmlFor="timeline-search">Find an intent</label>
            <input id="timeline-search" name="q" type="search" defaultValue={s.q} placeholder="Intent, workspace, or stage…" />
          </div>
          <WorkspaceFilter workspaces={data.workspaces} selected={s.workspace} id="timeline-workspace" />
          <div className="field">
            <label htmlFor="timeline-initiative">Initiative</label>
            <select id="timeline-initiative" name="initiative" defaultValue={s.initiative}
              onChange={event => submit(event.currentTarget.form)}>
              <option value="">All initiatives</option>
              {data.initiativeGroups.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}
            </select>
          </div>
          <div className="field tp-time-filter">
            <label htmlFor="timeline-window">Event time range</label>
            <select id="timeline-window" name="window" defaultValue={s.window}
              onChange={event => submit(event.currentTarget.form)}>
              {([["recent", "Recent activity · fit"], ["24h", "Last 24 hours"], ["7d", "Last 7 days"], ["all", "Whole history"]] as Array<[string, string]>)
                .map(([id, label]) => <option key={id} value={id}>{label}</option>)}
            </select>
          </div>
          <button className="secondary">Apply</button>
        </form>
        {failures.length ? <p className="tp-load-error">Could not load history for {failures.join(", ")}. Refresh to retry.</p> : null}
        {data.summary.matchingIntents > previewed
          ? <p className="tp-load-error">Previewing {previewed} of {data.summary.matchingIntents} intents. Filter by workspace or initiative to narrow the selection.</p>
          : null}
        <div data-timeline-design={selected.id}>
          {!models.length
            ? <div className="tp-surface tp-empty">No intents with readable audits in this selection.</div>
            : s.option === "delivery" ? delivery(models) : s.option === "activity" ? activity(models) : journeys(models)}
        </div>
        <div className="tp-preview-footer">
          <span>{models.length} intents · {new Set(models.map(i => i.workspaceId)).size} workspaces · recorded audit events</span>
          <span>{selected.name} · proposed name for this view</span>
        </div>
      </section>
    </>
  );
}
