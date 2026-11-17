// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
// Learnings and the learning-options screen, ported from
// portfolio/web/learnings-view.js. That module built every screen as an HTML
// string and wrote five of them straight into the live DOM. All five are
// component state here, so nothing is parsed as markup:
//   1. the file panel's "Loading committed source…" note  -> FilePreview "loading"
//   2. the rendered page of committed source               -> FilePreview "page"
//   3. the note shown when that read failed                -> FilePreview "error"
//   4. the loaded entry inside #learning-evidence-body     -> EvidenceBody "entry"
//   5. the note shown when the entry could not be read     -> EvidenceBody "error"
// The two request counters and the `dialog.open` probes that guarded those
// writes are gone with them: unmounting a dialog body (Escape, the close
// button, or another dialog taking the slot) cancels the read, so a late
// response can neither reopen a dismissed dialog nor overwrite a newer one.
//
// The esc() helper at line 6 of the source is deleted, not reimplemented: every
// value below is a JSX text child or an attribute, so React escapes it and a
// workspace name, intent title, recorded entry text, file path or server error
// message can no longer carry markup into the page. Escaping by hand here would
// double-encode, showing &amp;lt; where the reader should see <.
//
// words() at line 7 of the source is the CASE-PRESERVING, BLANK-WHEN-EMPTY
// variant, which format.ts spells wordsOrBlank. Plain words() lower-cases first
// and answers "Not recorded" for an empty value: it would render a recorded
// STAGE_COMPLETED as "Stage Completed" and put text where the source showed
// nothing. Both are silent text regressions, so this file imports wordsOrBlank.
// number() at line 8 is format.ts's num().
//
// Class names, ids, ARIA attributes and element order are preserved
// byte-for-byte because portfolio/web/learnings-view.css is the contract with
// this markup and it selects on direct children (`.learning-origin>time`,
// `.learning-source-link>code`, `.learning-file-lines>div>span`,
// `.learning-tabs>a>span`, `.learning-pagination>div`) and on the three-column
// `.learning-entry` grid. From ../chrome/Primitives only PageHeading (the old
// heading(), identical markup) and Empty (the view-unavailable notice the
// string app rendered through its own empty()) are reused. The rest would each
// force a class this module's strings do not have:
//   * Pagination renders `.table-foot` + `.pagination` and the words "matching
//     intents"; `.learning-pagination` is its own element with its own text.
//   * Badge renders `tag <color>`, where every badge here is
//     `learning-kind <category>` so learnings-view.css can colour it.
//   * Table renders `.table-wrap` + a bare <table>; nothing here is a table.
//   * Card and Stat add `.card-head` / `.stat-icon` wrappers with no source.
// Identical classes outrank reuse, so those are hand-rolled.
//
// Reused from the two converted siblings rather than rebuilt: LearningLayouts,
// LearningLayoutChoices and LearningLayoutSummary (the old layouts.render(),
// .choices() and .summary()), their LearningEntry, LearningLayoutsData,
// LearningLayoutsSummary, LearningTarget, LearningOpenEvidence,
// LearningSelectEntry and LearningRenderEntry types, and LearningsHeatmap plus
// HeatmapSelection with their HeatmapNavigate, HeatmapScope and
// LearningsHeatmapData types. The `categories` map and the kind badge are
// duplicated only because learnings-layouts.js duplicated them too and the
// sibling keeps both module-private.
//
// data-learning-kind and data-learning-category stay on `.learning-entry`: they
// identify an entry, not an action, exactly as data-attention-intent and
// data-delivery-unit do in the ported AttentionView and DeliveryView. The
// attributes that existed only to be read back off the DOM by this module's
// document-level click listener (data-learning-open, data-learning-commit,
// data-learning-page and the dialog footer's data-action) are gone, replaced by
// onClick. Nothing external selects on them: portfolio/scripts/
// verify-learnings-browser.mjs and scripts/capture-readme.mjs drive this view
// through its labels and accessible names ("Find a learning or note",
// "Workspace", "Initiative", "Stage", "Apply", "Reset", "View evidence",
// "Download file", "Clear selection"), through `.learning-reader-list>a`,
// `.learning-evidence-context`, `.learning-evidence-entry`,
// `.learning-file-lines .highlight`, `.learning-pattern-selection` and
// `.learning-scope-note`, and through the `#learning-heatmap` /
// `#learning-results` ids — all of which are kept. Those scripts run outside
// `bun test`, so losing one would leave the suite green.
//
// Old factory -> new component:
//   createLearningsView({…}).view(params)        -> <LearningsView …/>
//   createLearningsView({…}).optionsView(params) -> <LearningsOptionsView …/>
//   .bind()        -> the form's own onSubmit, plus the effects already inside
//                     the two converted siblings (their own bind() passes)
//   heading        -> <PageHeading>
//   modal          -> onOpenModal(ModalRequest)
//   route          -> navigate
//   getParams      -> the params prop
//   href           -> imported from ../router
//   api            -> imported from ../api, as the other ported views do
//   rerender       -> see usePushedHash below
//   record / metadata -> ReactNode render props the layouts already accept
//
// Three deliberate differences, all of them re-renders the string version could
// not have:
//   * The payload is re-read when the carried params change, not on every
//     re-render, and the data already on screen stays while that read is in
//     flight — which is what the string version did too, since it only replaced
//     the content once its fetch resolved. It also keeps LearningsHeatmap
//     mounted, and that is what preserves its horizontal scroll offset across a
//     cell selection; bind() restored that offset by hand instead.
//   * The filter bar is re-mounted (key={query}) whenever the carried params
//     change, so its uncontrolled fields keep reading from the URL as the
//     rebuilt string did. Text typed but not applied now survives a re-render
//     at the same URL — a background refresh used to discard it.
//   * The file panel's one-tick "Loading source…" text is gone: the panel opens
//     in its own loading state, which the string version reached a tick later.
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { api, exportResponse } from "../api";
import { LearningsExportControl } from "../../../../engineering/ui/src/components/LearningsExport";
import { Empty, PageHeading } from "../chrome/Primitives";
import type { ModalRequest } from "../chrome/Modal";
import { num, wordsOrBlank } from "../format";
import { href, type HrefValues } from "../router";
import {
  LearningLayoutChoices, LearningLayoutSummary, LearningLayouts,
  type LearningEntry, type LearningLayoutsData, type LearningLayoutsSummary,
  type LearningOpenEvidence, type LearningRenderEntry, type LearningSelectEntry, type LearningTarget,
} from "./LearningsLayouts";
import {
  HeatmapSelection, LearningsHeatmap,
  type HeatmapNavigate, type HeatmapScope, type LearningsHeatmapData,
} from "./LearningsHeatmap";

const categories: Record<string, string> = {
  rule: "Rule learned", open_question: "Open question", tradeoff: "Tradeoff",
  interpretation: "Interpretation", deviation: "Deviation", mandated: "Mandated", forbidden: "Forbidden",
};

/** The params every learnings href and every learnings read carries. */
const keys = ["workspace", "initiative", "space", "q", "stage", "kind", "category", "page", "cellWorkspace", "cellStage"];
/** Changing any of these drops the heatmap cell selection, as before. */
const scopeKeys = ["workspace", "initiative", "space", "q", "stage", "kind", "category"];

/** Was state(params): the carried params that are actually set. */
const state = (params: URLSearchParams): Record<string, string> => {
  const carried: Record<string, string> = {};
  for (const key of keys) {
    const value = params.get(key);
    if (value) carried[key] = value;
  }
  return carried;
};

/** The repository one entry's memory file was read from, at its branch. */
export interface LearningEntryRepository { id: string; name: string; branch: string }

/**
 * One recorded entry. LearningEntry from the sibling types only the fields its
 * three layouts read; the recorded-context list below also reads the repository
 * the payload carries on every row.
 */
export interface LearningsEntry extends LearningEntry {
  repository: LearningEntryRepository;
}

export interface LearningsSummary extends LearningLayoutsSummary {
  workspaces: number; practices: number;
  tradeoffs: number; interpretations: number; deviations: number;
}

/** The filters the payload echoes back, including the selected initiative. */
export interface LearningsScope extends HeatmapScope {
  workspace: string | null; initiative: string | null; space: string | null;
  q: string; stage: string | null;
  cellWorkspace: string | null; cellStage: string | null;
}

/** One <option> in the workspace, initiative or stage filter. */
export interface LearningsFilterOption { id: string; name: string }

/** A connected repository, and whether its memory is current. */
export interface LearningsRepository {
  id: string; name: string; demo: boolean; state: string; paused: boolean; collected: boolean;
}

/** A memory file that could not be read, named by its repository. */
export interface LearningsIssue { repositoryName: string; path: string; code: string; message: string }

/** The slice of the /api/leadership/learnings payload this view reads. */
export interface LearningsData extends LearningLayoutsData, LearningsHeatmapData {
  entries: LearningsEntry[];
  summary: LearningsSummary;
  scope: LearningsScope;
  workspaces: LearningsFilterOption[];
  initiatives: LearningsFilterOption[];
  stages: string[];
  repositories: LearningsRepository[];
  issues: LearningsIssue[];
}

/** One page of a committed memory file, from /learnings/:id/file. */
export interface LearningFilePage {
  lines: Array<{ number: number; text: string; shortened: boolean; highlight: boolean }>;
  firstLine: number; lastLine: number; totalLines: number;
  previousLine: number | null; nextLine: number | null; redacted: boolean; url: string | null;
}

export interface LearningsViewProps {
  /** Current hash params. Was getParams(), read live on every call. */
  params: URLSearchParams;
  /** Was route(). */
  navigate: (view: string, values?: HrefValues) => void;
  /** Was modal(title, description, bodyHtml, footerHtml). */
  onOpenModal: (request: ModalRequest) => void;
  /** Closes the dialog the footer button offers; the old markup used data-action="close". */
  onCloseModal: () => void;
}

const total = (summary: LearningsSummary): number => summary.rules + summary.notes + summary.practices;

const errorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : "This committed memory is unavailable.";

/** The API path of one learning entry, its id encoded as a segment. */
export const learningEntryPath = (id: string): string => `/api/leadership/learnings/${encodeURIComponent(id)}`;

const sourceUrl = (entry: LearningEntry): string =>
  `${learningEntryPath(entry.id)}/file?${new URLSearchParams({ checkpoint: entry.source.commit })}`;

/** Was target(changes): this screen's href, carrying the current params plus the changes. */
const learningTarget = (params: URLSearchParams, changes: HrefValues): string => {
  const options = params.get("view") === "learning-options";
  const scopeChanged = scopeKeys.some(key => key in changes);
  return href(options ? "learning-options" : "learnings", {
    ...state(params),
    ...(options ? { layout: params.get("layout") || "workspaces" } : {}),
    page: "",
    ...(scopeChanged ? { cellWorkspace: "", cellStage: "" } : {}),
    ...changes,
  });
};

/**
 * The payload for the carried params. The data already on screen stays while
 * the next read is in flight, as the string version's content did, so the
 * heatmap is never unmounted and keeps its scroll offset.
 */
function useLearnings(params: URLSearchParams): { data: LearningsData | null; error: string | null; query: string } {
  const query = new URLSearchParams(state(params)).toString();
  const [data, setData] = useState<LearningsData | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    api<LearningsData>("/api/leadership/learnings?" + query)
      .then(next => { if (!cancelled) { setData(next); setError(null); } })
      .catch((failure: Error) => { if (!cancelled) setError(failure.message); });
    return () => { cancelled = true; };
  }, [query]);

  return { data, error, query };
}

/**
 * Was `history.pushState(…); await rerender();` followed by the focus and
 * scroll work both navigation callbacks did once the re-render had landed.
 *
 * Pushing rather than assigning location.hash is what keeps the reading
 * position: a hash assignment is a navigation, and the string app also reset
 * the scroll from its own hashchange handler. pushState fires neither
 * popstate nor hashchange, so useHash() in ../router would never re-read the
 * URL — dispatching popstate is what rerender() used to do, and it leaves
 * hashchange-only listeners (the chrome's menu) alone. The queued work then
 * runs in an effect after the re-render, under the same "is the hash still the
 * one I pushed" guard the awaited version used.
 */
function usePushedHash(): (next: string, after: () => void) => void {
  const pending = useRef<{ hash: string; run: () => void } | null>(null);

  useEffect(() => {
    const task = pending.current;
    if (!task) return;
    pending.current = null;
    if (location.hash === task.hash) task.run();
  });

  return useCallback((next: string, after: () => void) => {
    const changed = location.hash !== next;
    history.pushState(null, "", next);
    if (!changed) { after(); return; }
    pending.current = { hash: next, run: after };
    dispatchEvent(new PopStateEvent("popstate"));
  }, []);
}

/** Was the select(name, label, all, options) helper inside filters(). */
function LearningSelect({ name, label, all, options, selected }: {
  name: string; label: string; all: string; options: LearningsFilterOption[]; selected: string;
}) {
  return (
    <div className="field"><label htmlFor={`learning-${name}`}>{label}</label><select id={`learning-${name}`} name={name} defaultValue={selected}>
      <option value="">{all}</option>{options.map(option => <option value={option.id} key={option.id}>{option.name}</option>)}
    </select></div>
  );
}

/**
 * Was filters(data, params). The fields are uncontrolled, as the string
 * version's were: the form reads them through FormData on submit. Dropdowns
 * submit immediately; search text submits with Apply or Enter. The caller keys
 * this on the carried params so the URL stays the source of truth.
 */
function LearningFilters({ data, params, navigate, onDraftChange }: {
  data: LearningsData; params: URLSearchParams; navigate: LearningsViewProps["navigate"];
  onDraftChange?: (fields: Record<string, string>) => void;
}) {
  const options = params.get("view") === "learning-options";
  return (
    <form id="learning-filters" className="filterbar learning-filters"
      onChange={event => {
        if (event.target instanceof HTMLSelectElement) event.currentTarget.requestSubmit();
        else onDraftChange?.(Object.fromEntries([...new FormData(event.currentTarget)]
          .map(([key, value]) => [key, String(value)])));
      }}
      onSubmit={event => {
        event.preventDefault();
        const fields = Object.fromEntries([...new FormData(event.currentTarget)]
          .map(([key, value]) => [key, String(value)] as [string, string]));
        navigate(options ? "learning-options" : "learnings", {
          ...fields,
          ...(options ? { layout: params.get("layout") || "workspaces" } : {}),
        });
      }}>
      <div className="field search"><label htmlFor="learning-query">Find a learning or note</label><input id="learning-query" type="search" name="q" maxLength={200} defaultValue={params.get("q") ?? ""} placeholder="Search the recorded text…" /></div>
      <LearningSelect name="workspace" label="Workspace" all="All workspaces" options={data.workspaces} selected={params.get("workspace") ?? ""} />
      <LearningSelect name="initiative" label="Initiative" all="All initiatives" options={data.initiatives} selected={params.get("initiative") ?? ""} />
      <LearningSelect name="stage" label="Stage" all="All stages" options={data.stages.map(stage => ({ id: stage, name: wordsOrBlank(stage) }))} selected={params.get("stage") ?? ""} />
      {["kind", "category", "space"].filter(key => params.get(key)).map(key => <input type="hidden" name={key} value={params.get(key) ?? ""} key={key} />)}
      <button className="secondary">Apply</button>{Object.keys(state(params)).length ? <a href={options ? href("learning-options", { layout: params.get("layout") || "workspaces" }) : href("learnings")} className="ghost">Reset</a> : null}
    </form>
  );
}

/** Was tabs(data): the kind tabs, and the note categories under them. */
function LearningTabs({ data, params, target }: {
  data: LearningsData; params: URLSearchParams; target: LearningTarget;
}) {
  const kind = params.get("kind") || "", category = params.get("category") || "", s = data.summary;
  const tabs: Array<[string, string, number]> = [
    ["", "All entries", total(s)], ["rule", "Rules learned", s.rules], ["note", "Agent notes", s.notes], ["practice", "Practices", s.practices],
  ];
  const noteTabs: Array<[string, string, number]> = [
    ["", "All notes", s.notes], ["open_question", "Open questions", s.openQuestions], ["tradeoff", "Tradeoffs", s.tradeoffs],
    ["interpretation", "Interpretations", s.interpretations], ["deviation", "Deviations", s.deviations],
  ];
  return (
    <>
      <nav className="learning-tabs" aria-label="Learning categories">{tabs.map(([key, name, count]) => (
        <a href={target({ kind: key, category: "" })} key={key} aria-current={kind === key ? "page" : undefined}>{name}<span>{num(count)}</span></a>
      ))}</nav>
      {kind === "note" ? (
        <nav className="learning-note-tabs" aria-label="Agent note types">{noteTabs.map(([key, name, count]) => (
          <a href={target({ category: key })} key={key} aria-current={category === key ? "page" : undefined}>{name} <span>{num(count)}</span></a>
        ))}</nav>
      ) : null}
    </>
  );
}

/** Was collectionNotes(data): the initiative note, and the memory it could not refresh. */
function CollectionNotes({ data }: { data: LearningsData }) {
  const unavailable = data.repositories.filter(repository => !repository.collected || repository.state === "error" || repository.paused);
  const sources = unavailable.length + data.issues.length;
  return (
    <>
      {data.scope.initiative ? <p className="learning-scope-note">Showing member intents’ notes and their shared memory. Shared rules may also apply to other intents.</p> : null}
      {sources ? (
        <details className="learning-issues"><summary>Some memory could not be refreshed · {sources} {sources === 1 ? "source" : "sources"}</summary>
          <ul>{unavailable.map(repository => (
            <li key={repository.id}>{repository.name} — {!repository.collected ? "memory has not been collected yet" : repository.paused ? "sync is paused; showing the last collected commit" : "sync failed; showing the last collected commit"}. <a href={href("repositories")}>View connections →</a></li>
          ))}
          {data.issues.map((issue, index) => (
            <li key={`${issue.repositoryName}:${issue.path}:${index}`}>{issue.repositoryName} · <code>{issue.path}</code> — {issue.message}</li>
          ))}</ul>
        </details>
      ) : null}
    </>
  );
}

/** Was pagination(data). Not Pagination from ../chrome/Primitives: different element, classes and text. */
function LearningPagination({ data, target }: { data: LearningsData; target: LearningTarget }) {
  if (data.pages <= 1) return null;
  return (
    <div className="learning-pagination"><span>{num(data.total)} matching entries · page {data.page} of {data.pages}</span><div>
      {data.page > 1 ? <a className="secondary" href={target({ page: data.page - 1 })}>← Previous</a> : null}
      {data.page < data.pages ? <a className="secondary" href={target({ page: data.page + 1 })}>Next →</a> : null}
    </div></div>
  );
}

/**
 * Was record(entry): the full entry card, which the expandable table layout
 * renders inside an expanded row. The badge is this module's own, not Badge
 * from ../chrome/Primitives, because `.learning-kind <category>` is what
 * learnings-view.css colours.
 */
function LearningRecord({ entry, onOpenEvidence }: { entry: LearningEntry; onOpenEvidence: LearningOpenEvidence }) {
  const context = entry.shared ? `Shared ${entry.scope} memory` : entry.intentTitle;
  return (
    <article className="learning-entry" data-learning-kind={entry.kind} data-learning-category={entry.category}>
      <div className="learning-origin">
        <a className="learning-workspace" href={href("intents", { workspace: entry.space.workspace.id })}>{entry.space.workspace.name}</a>
        {entry.hasIntentAudit ? <a href={href("intent", { id: entry.intentId })}>{context}</a> : <span>{context}</span>}
        <small>Workflow context · {entry.space.name}</small>
        {entry.stage ? <small>{wordsOrBlank(entry.stage)}{entry.cid ? ` · ${entry.cid}` : ""}{entry.unit ? ` · ${entry.unit}` : ""}</small> : null}
        {entry.learnedOn ? <time dateTime={entry.learnedOn}>{entry.learnedOn}</time> : null}
        {entry.initiatives.length ? <div className="learning-initiatives"><span>{entry.shared ? "In scope for" : "Initiative"}</span>{entry.initiatives.map(group => (
          <a href={href("initiative", { id: group.id })} key={group.id}>{group.name}</a>
        ))}</div> : null}
      </div>
      <div className="learning-content">
        <span className={`learning-kind ${entry.category}`}>{categories[entry.category]}</span>
        <p>{entry.text || <span className="muted">Empty entry in source</span>}</p>
        {entry.shortened ? <small>Long entry — open the source file for the full text.</small> : null}
        {entry.redacted ? <small>Sensitive values redacted, as in the file preview.</small> : null}
      </div>
      <div className="learning-source-link">
        <button className="secondary" onClick={() => onOpenEvidence(entry.id, entry.source.commit)}>View evidence →</button>
        <small>{entry.source.path.split("/").at(-1)} · L{entry.source.line}</small>
        <code title={entry.source.commit}>{entry.source.commit.slice(0, 8)}</code>
      </div>
    </article>
  );
}

/** Was metadata(entry): the recorded context, under the reading pane and in the dialog. */
function LearningContext({ entry }: { entry: LearningsEntry }) {
  return (
    <dl className="learning-evidence-context">
      <div><dt>Workspace</dt><dd>{entry.space.workspace.name}</dd></div>
      <div><dt>Workflow context</dt><dd>{entry.space.name}</dd></div>
      <div><dt>{entry.shared ? "Scope" : "Intent"}</dt><dd>{entry.shared ? `Shared ${entry.scope} memory` : entry.intentTitle}</dd></div>
      <div><dt>Stage / unit</dt><dd>{[wordsOrBlank(entry.stage), entry.unit].filter(Boolean).join(" · ") || "Not recorded"}</dd></div>
      <div><dt>Repository / branch</dt><dd>{entry.repository.name} · {entry.repository.branch}</dd></div>
      <div><dt>Learned date</dt><dd>{entry.learnedOn || "Not recorded"}</dd></div>
      {entry.cid ? <div><dt>Rule reference</dt><dd>{entry.stage}:{entry.cid}</dd></div> : null}
    </dl>
  );
}

type FileState =
  | { kind: "loading" }
  | { kind: "page"; page: LearningFilePage }
  | { kind: "error"; message: string };

/**
 * Was filePage(start) and the three writes into #learning-file-preview. The
 * loading note replaces the page already on screen before each read, as it did
 * there; the id and its aria-live stay on the panel.
 */
function FilePreview({ entry }: { entry: LearningsEntry }) {
  const [start, setStart] = useState<number | null>(null);
  const [state, setState] = useState<FileState>({ kind: "loading" });

  useEffect(() => {
    let cancelled = false;
    api<LearningFilePage>(sourceUrl(entry) + (start ? "&start=" + start : ""))
      .then(page => { if (!cancelled) setState({ kind: "page", page }); })
      .catch((failure: unknown) => { if (!cancelled) setState({ kind: "error", message: errorMessage(failure) }); });
    return () => { cancelled = true; };
  }, [entry, start]);

  const read = (line: number) => { setState({ kind: "loading" }); setStart(line); };

  if (state.kind === "loading") return <p className="learning-empty">Loading committed source…</p>;
  if (state.kind === "error") return <p className="learning-empty" role="alert">{state.message}</p>;
  const page = state.page, previous = page.previousLine, next = page.nextLine;
  return (
    <>
      <div className="learning-file-tools"><span>Lines {page.firstLine}–{page.lastLine} of {page.totalLines}{page.redacted ? " · sensitive values redacted" : ""}</span>
        {page.url ? <a href={page.url} target="_blank" rel="noopener noreferrer">Open in repository ↗</a> : null}</div>
      <div className="learning-file-lines">{page.lines.map(line => (
        <div className={line.highlight ? "highlight" : ""} key={line.number}><span>{line.number}</span><code>{line.text || " "}{line.shortened ? " … [line shortened; download for full text]" : ""}</code></div>
      ))}</div>
      {previous || next ? (
        <div className="learning-file-pages">
          {previous ? <button className="secondary" onClick={() => read(previous)}>← Earlier lines</button> : null}
          {next ? <button className="secondary" onClick={() => read(next)}>Later lines →</button> : null}
        </div>
      ) : null}
    </>
  );
}

/** Was evidence(entry): the saved entry, its context, and the committed file. */
function LearningEvidence({ entry }: { entry: LearningsEntry }) {
  return (
    <>
      <div className="learning-evidence-entry"><span className={`learning-kind ${entry.category}`}>{categories[entry.category]}</span><p>{entry.text}</p>
        {entry.shortened ? <small>Entry shortened here. The file below contains the full text.</small> : null}</div>
      <LearningContext entry={entry} />
      {entry.shared ? <p className="learning-scope-note">Shared memory does not identify an originating intent unless one is recorded in the entry itself.</p> : null}
      <section className="learning-file"><div className="learning-file-heading"><div><h3>Committed source</h3><code>{entry.source.path}:{entry.source.line}</code><small>Read at commit {entry.source.commit.slice(0, 12)}</small></div>
        <a className="secondary" href={sourceUrl(entry) + "&download=true"}>Download file ↓</a></div>
        <div id="learning-file-preview" aria-live="polite"><FilePreview entry={entry} /></div>
      </section>
    </>
  );
}

type EvidenceState =
  | { kind: "loading" }
  | { kind: "entry"; entry: LearningsEntry }
  | { kind: "error"; message: string };

/**
 * Was the body of open(id, checkpoint) and the two writes into
 * #learning-evidence-body. The checkpoint comparison stays where it was: a
 * commit that has moved on since the list was read is an error, not a silently
 * different file.
 */
function EvidenceBody({ id, checkpoint }: { id: string; checkpoint: string }) {
  const [state, setState] = useState<EvidenceState>({ kind: "loading" });

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const entry = await api<LearningsEntry>(learningEntryPath(id));
        if (cancelled) return;
        if (entry.source.commit !== checkpoint) throw new Error("Committed memory has changed. Close this dialog and refresh Learnings.");
        setState({ kind: "entry", entry });
      } catch (failure) {
        if (!cancelled) setState({ kind: "error", message: errorMessage(failure) });
      }
    })();
    return () => { cancelled = true; };
  }, [id, checkpoint]);

  return (
    <div id="learning-evidence-body">
      {state.kind === "loading" ? "Loading entry…"
        : state.kind === "error" ? <p role="alert">{state.message}</p>
          : <LearningEvidence entry={state.entry} />}
    </div>
  );
}

/** Was open(id, checkpoint) and the document-level [data-learning-open] listener. */
function useLearningEvidence({ onOpenModal, onCloseModal }: Pick<LearningsViewProps, "onOpenModal" | "onCloseModal">): LearningOpenEvidence {
  return useCallback<LearningOpenEvidence>((id, commit) => {
    // The old code added the learning-dialog class after opening and took it
    // off again only when the dialog closed, so the failure note kept it too:
    // variant does the same, since the request outlives both body states.
    onOpenModal({
      title: "Learning evidence",
      description: "The saved entry and the committed file behind it.",
      body: <EvidenceBody id={id} checkpoint={commit} />,
      footer: <button className="secondary" onClick={onCloseModal}>Close</button>,
      variant: "learning-dialog",
    });
  }, [onOpenModal, onCloseModal]);
}

interface LearningsScreen {
  data: LearningsData | null;
  error: string | null;
  /** The carried params, serialized: the read's key and the filter bar's. */
  query: string;
  target: LearningTarget;
  openEvidence: LearningOpenEvidence;
  selectEntry: LearningSelectEntry;
  navigateTo: HeatmapNavigate;
}

/** Everything both screens need: the read, the hrefs, and the two navigations. */
function useLearningsScreen({ params, onOpenModal, onCloseModal }: LearningsViewProps): LearningsScreen {
  const { data, error, query } = useLearnings(params);
  const push = usePushedHash();
  const openEvidence = useLearningEvidence({ onOpenModal, onCloseModal });

  const target = useCallback<LearningTarget>(changes => learningTarget(params, changes), [params]);

  // Was the selectEntry callback handed to createLearningLayouts(). The list's
  // own offset is the sibling's business; the page offset and the reading focus
  // are restored here, exactly as they were once the re-render had landed.
  const selectEntry = useCallback<LearningSelectEntry>(next => {
    if (location.hash === next) return;
    const scroll = window.scrollY;
    const wasReading = document.activeElement?.matches(".learning-reader-list a, .learning-reading-pane header a") ?? false;
    push(next, () => {
      if (wasReading) document.querySelector<HTMLElement>('.learning-reader-list [aria-current="true"]')?.focus({ preventScroll: true });
      window.scrollTo({ top: scroll });
    });
  }, [push]);

  // Was the navigate callback handed to createLearningHeatmap().
  const navigateTo = useCallback<HeatmapNavigate>((next, focusId) => {
    push(next, () => {
      const focus = document.getElementById(focusId);
      focus?.focus({ preventScroll: true });
      focus?.scrollIntoView({ block: "start" });
    });
  }, [push]);

  return { data, error, query, target, openEvidence, selectEntry, navigateTo };
}

const recordOf = (onOpenEvidence: LearningOpenEvidence): LearningRenderEntry =>
  entry => <LearningRecord entry={entry} onOpenEvidence={onOpenEvidence} />;

/**
 * The reading pane hands back one of the entries it was given, so the row it
 * names carries the repository the context list reads. The lookup is what
 * recovers that: LearningRenderEntry is typed in the sibling, which declares
 * the narrower LearningEntry.
 */
const metadataOf = (data: LearningsData): LearningRenderEntry => entry => {
  const row = data.entries.find(candidate => candidate.id === entry.id);
  return row ? <LearningContext entry={row} /> : null;
};

/** Was view(params): the learnings screen, with its heatmap and reading pane. */
export function LearningsView(props: LearningsViewProps): ReactNode {
  const { params, navigate } = props;
  const { data, error, query, target, openEvidence, selectEntry, navigateTo } = useLearningsScreen(props);
  const [draft, setDraft] = useState<{ query: string; fields: Record<string, string> } | null>(null);
  useEffect(() => { setDraft(null); }, [query]);
  const pendingSearch = draft?.query === query && (draft.fields.q ?? "") !== (params.get("q") ?? "");
  const exportParams = pendingSearch ? new URLSearchParams(state(new URLSearchParams(draft.fields))) : params;
  const filteredValues = state(exportParams);
  delete filteredValues.page;

  if (error) return <Empty title="This view is unavailable" description={error} />;
  if (!data) return <div className="loading">Loading learnings…</div>;
  const s = data.summary;
  const exportFilterNames: Record<string, string> = {
    workspace: "Workspace", initiative: "Initiative", space: "Workflow context", q: "Search",
    stage: "Stage", kind: "Type", category: "Category", cellWorkspace: "Heatmap workspace", cellStage: "Heatmap stage",
  };
  const exportFilters = keys.filter(key => key !== "page" && exportParams.get(key)?.trim()).map(key => {
    const value = exportParams.get(key)!;
    const name = key === "workspace" || key === "cellWorkspace"
      ? data.workspaces.find(workspace => workspace.id === value)?.name ?? value
      : key === "initiative" ? data.initiatives.find(initiative => initiative.id === value)?.name ?? value
      : key === "category" ? categories[value] ?? wordsOrBlank(value)
      : key === "stage" || key === "cellStage" || key === "kind" ? wordsOrBlank(value) : value;
    return `${exportFilterNames[key]}: ${name}`;
  });

  return (
    <>
      <PageHeading title="Learnings" description="Saved rules, practices, and agent notes across your portfolio." />
      <section className="learnings-export-banner" aria-label="Export portfolio learnings">
        <div>
          <h3>Reuse learnings across projects</h3>
          <p>Download learnings across workspaces in one file for your agent or team.</p>
        </div>
        <LearningsExportControl request={exportResponse} scopes={[
          { id: "all", label: "All connected workspaces",
            description: "Every intent and shared memory you can access, regardless of page filters.",
            url: "/api/leadership/learnings/export" },
          { id: "filtered", label: "Current filtered results",
            description: exportFilters.length
              ? `${exportFilters.join(" · ")}. Includes all results pages.`
              : "Includes all learnings. Select a page filter to narrow this export.",
            url: "/api/leadership/learnings/export?" + new URLSearchParams(filteredValues).toString(),
            downloadLabel: pendingSearch ? "Apply search and download" : undefined,
            onDownload: pendingSearch ? () => navigate("learnings", filteredValues) : undefined },
        ]} />
      </section>
      <div className="learning-scope"><span>{num(s.workspaces)} workspaces · {num(s.filesRead)} committed memory files</span></div>
      <LearningFilters data={data} params={params} navigate={navigate} key={query}
        onDraftChange={fields => setDraft({ query, fields })} />
      <CollectionNotes data={data} />
      <LearningLayoutSummary summary={s} />
      <LearningTabs data={data} params={params} target={target} />
      <LearningsHeatmap data={data} params={params} target={target} onNavigate={navigateTo} />
      <section id="learning-results" tabIndex={-1} aria-label="Learning entries and reading pane">
        <HeatmapSelection data={data} target={target} onNavigate={navigateTo} />
        <LearningLayouts data={data} params={params} target={target} record={recordOf(openEvidence)} metadata={metadataOf(data)}
          onSelectEntry={selectEntry} onOpenEvidence={openEvidence} />
        <LearningPagination data={data} target={target} />
      </section>
      <p className="learning-footnote">Open questions here are saved agent notes. Check <a href={href("attention")}>Needs attention</a> for unresolved decisions and blockers in the audit.</p>
    </>
  );
}

/** Was optionsView(params): the same entries and filters, in three layouts. */
export function LearningsOptionsView(props: LearningsViewProps): ReactNode {
  const { params, navigate } = props;
  const { data, error, query, target, openEvidence, selectEntry } = useLearningsScreen(props);

  if (error) return <Empty title="This view is unavailable" description={error} />;
  if (!data) return <div className="loading">Loading learnings…</div>;
  const allDemo = data.repositories.length > 0 && data.repositories.every(repository => repository.demo);

  return (
    <>
      <PageHeading title="Learnings · layout options" description="Three ways to organize the same saved rules, practices, and agent notes."
        actions={<a className="secondary" href={href("learnings", state(params))}>← Current layout</a>} />
      <div className="learning-options-scope">{allDemo ? <span className="demo-label">DEMO PORTFOLIO</span> : null}<span>{num(data.summary.workspaces)} workspaces · {num(data.summary.filesRead)} committed memory files</span>
        <span>Full wording, context, and source evidence in every option</span></div>
      <LearningLayoutChoices params={params} target={target} />
      <LearningFilters data={data} params={params} navigate={navigate} key={query} />
      <CollectionNotes data={data} />
      <LearningLayoutSummary summary={data.summary} />
      <LearningTabs data={data} params={params} target={target} />
      <LearningLayouts data={data} params={params} target={target} record={recordOf(openEvidence)} metadata={metadataOf(data)}
        onSelectEntry={selectEntry} onOpenEvidence={openEvidence} />
      <LearningPagination data={data} target={target} />
      <p className="learning-footnote">These layouts use the same recorded entries and filters. Open questions remain agent notes; <a href={href("attention")}>Needs attention</a> shows unresolved audit decisions and blockers.</p>
    </>
  );
}
