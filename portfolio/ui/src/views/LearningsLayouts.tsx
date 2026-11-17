// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
// Ported from portfolio/web/learnings-layouts.js. That module had no
// `.innerHTML` of its own — it returned HTML strings that learnings-view.js
// assigned — so every value it interpolated was one escaping mistake away from
// injected markup. Here the three layouts are components, so the strings and
// the esc() helper that guarded them are both gone: JSX interpolation produces
// text nodes, and doing the escaping by hand would double-encode (&amp;lt;
// where the reader should see <).
//
// Class names, ids, ARIA attributes and element order are preserved
// byte-for-byte because portfolio/web/learnings-layouts.css is the contract
// with this markup, and it selects on direct children and on attribute
// presence (`.learning-group-entry>p`, `.learning-group-entry-top>time`,
// `.learning-reader-list>a[aria-current]`, `.learning-expanded-row[hidden]`).
// Nothing from ../chrome/Primitives is reused for that reason: Badge renders
// `tag <color>` where this module needs its own `learning-kind <category>`,
// Table renders `.table-wrap` + a bare <table> instead of
// `.learning-comparison-wrap` + `.learning-comparison-table`, and Empty adds
// an `.empty-icon` div this module's empty state never had.
//
// Old export → new export:
//   createLearningLayouts({…}).choices()      → <LearningLayoutChoices …/>
//   createLearningLayouts({…}).summary(data)  → <LearningLayoutSummary …/>
//   createLearningLayouts({…}).render(data)   → <LearningLayouts …/>
//   .bind()                                   → the effect in ReaderLayout
//   injected record / metadata                → ReactNode render props
//   injected href                             → imported from ../router
//   injected getParams / target / selectEntry → params / target / onSelectEntry
//
// The document-level click listener is gone. The attributes that existed only
// to be read back off the DOM by it (data-learning-open, -commit, -row,
// -expand, -collapse) are replaced by onClick: nothing selects them —
// portfolio/scripts/verify-learnings-browser.mjs and scripts/capture-readme.mjs
// drive these layouts through the `.learning-row-toggle` class, the button
// accessible names ("Expand all", "Collapse all", "View evidence") and the
// `#learning-expanded-<id>` / `hidden` pair, all of which are kept.
//
// One deliberate difference: expansion state (which workspace groups and which
// table rows are open) now outlives a re-render, where rebuilding the string
// reset it to "first one open". The sibling LearningsHeatmap port made the same
// trade for its collapse toggle and scroll offset.
import { Fragment, useEffect, useRef, useState, type MouseEvent, type ReactNode, type RefObject } from "react";
import { wordsOrBlank } from "../format";
import { href, type HrefValues } from "../router";

const categories: Record<string, string> = {
  rule: "Rule learned", open_question: "Open question", tradeoff: "Tradeoff", interpretation: "Interpretation",
  deviation: "Deviation", mandated: "Mandated", forbidden: "Forbidden",
};

interface LayoutOption { id: string; letter: string; name: string; description: string }

const layouts: LayoutOption[] = [
  { id: "workspaces", letter: "A", name: "By workspace", description: "Shared memory and intent notes, together in one place." },
  { id: "reader", letter: "B", name: "List + reading pane", description: "Scan a short list. Read the full entry beside it." },
  { id: "table", letter: "C", name: "Expandable table", description: "Compare context across entries. Expand any row to read." },
];

export interface LearningWorkspaceRef { id: string; name: string }
export interface LearningSpaceRef { id: string; name: string; workspace: LearningWorkspaceRef }
export interface LearningInitiativeRef { id: string; name: string }
/** Where the entry was read from, at the commit it was read at. */
export interface LearningSourceRef { path: string; line: number; commit: string }

/** One recorded learning, note or practice, as /api/leadership/learnings returns it. */
export interface LearningEntry {
  id: string; kind: string; category: string; scope: string;
  text: string; shortened: boolean; redacted: boolean;
  stage: string | null; cid: string | null; unit: string | null; learnedOn: string | null;
  space: LearningSpaceRef;
  intentId: string | null; intentTitle: string | null; hasIntentAudit: boolean;
  initiatives: LearningInitiativeRef[];
  /** Shared memory is applicable context, not proof of who authored the rule. */
  shared: boolean;
  source: LearningSourceRef;
}

/** The counts the summary strip and the empty state read. */
export interface LearningLayoutsSummary {
  rules: number; ruleScopes: { project: number; team: number; org: number };
  notes: number; openQuestions: number;
  mandated: number; forbidden: number; filesRead: number;
}

/** The slice of the /api/leadership/learnings payload these layouts read. */
export interface LearningLayoutsData {
  entries: LearningEntry[]; total: number; page: number; pages: number; limit: number;
  summary: LearningLayoutsSummary;
}

/** Builds a learnings href from the current params plus the given changes. */
export type LearningTarget = (changes: HrefValues) => string;
/** Opens the evidence dialog for one entry, at the commit it was read at. */
export type LearningOpenEvidence = (id: string, commit: string) => void;
/** Navigates to a reader href while keeping the reading position. */
export type LearningSelectEntry = (next: string) => void;
/** The caller's own entry markup: record() for a full card, metadata() for the context list. */
export type LearningRenderEntry = (entry: LearningEntry) => ReactNode;

/** A plain left click is handled here; a modified click stays the browser's. */
const modified = (event: MouseEvent<HTMLAnchorElement>) =>
  event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0;

const count = (entries: LearningEntry[], kind: string): number =>
  entries.filter(entry => entry.kind === kind).length;

const stats = (entries: LearningEntry[]): string =>
  ([["rule", "rules"], ["note", "notes"], ["practice", "practices"]] as const)
    .flatMap(([kind, label]) => count(entries, kind) ? [`${count(entries, kind)} ${label}`] : []).join(" · ");

const firstLine = (text: string, limit = 120): string =>
  text.length > limit ? text.slice(0, limit).trimEnd() + "…" : text;

/** Only the layout-options view offers a choice; everywhere else reads. */
const layoutId = (params: URLSearchParams): string => {
  if (params.get("view") !== "learning-options") return "reader";
  const chosen = params.get("layout") ?? "";
  return layouts.some(option => option.id === chosen) ? chosen : "workspaces";
};

/**
 * This module's own badge, which is not the shared Badge primitive: it carries
 * the recorded category as a class so learnings-view.css can colour it.
 */
function KindBadge({ entry }: { entry: LearningEntry }) {
  return <span className={`learning-kind ${entry.category}`}>{categories[entry.category]}</span>;
}

function EvidenceButton({ entry, label = "View evidence →", onOpenEvidence }: {
  entry: LearningEntry; label?: string; onOpenEvidence: LearningOpenEvidence;
}) {
  return <button className="secondary" onClick={() => onOpenEvidence(entry.id, entry.source.commit)}>{label}</button>;
}

function Initiatives({ entry }: { entry: LearningEntry }) {
  if (!entry.initiatives.length) return null;
  return (
    <div className="learning-initiatives"><span>{entry.shared ? "In scope for" : "Initiative"}</span>
      {entry.initiatives.map(group => <a href={href("initiative", { id: group.id })} key={group.id}>{group.name}</a>)}</div>
  );
}

function LearnedOn({ entry }: { entry: LearningEntry }) {
  if (!entry.learnedOn) return null;
  return <time dateTime={entry.learnedOn}>Learned {entry.learnedOn}</time>;
}

/** The three layout previews, offered on the layout-options view only. */
export function LearningLayoutChoices({ params, target }: { params: URLSearchParams; target: LearningTarget }) {
  const current = layoutId(params);
  return (
    <nav className="learning-layout-options" aria-label="Learning layout options">
      {layouts.map(option => (
        <a href={target({ layout: option.id, entry: "" })} key={option.id}
          aria-current={current === option.id ? "page" : undefined}>
          <span className="learning-option-letter">{option.letter}</span><span><strong>{option.name}</strong><small>{option.description}</small></span>
        </a>
      ))}
    </nav>
  );
}

/** Rules, notes and practices counted across the current selection. */
export function LearningLayoutSummary({ summary }: { summary: LearningLayoutsSummary }) {
  return (
    <div className="learning-options-summary">
      <span><strong>{summary.rules}</strong> rules <small>{summary.ruleScopes.project} project · {summary.ruleScopes.team} team · {summary.ruleScopes.org} org</small></span>
      <span><strong>{summary.notes}</strong> agent notes <small>{summary.openQuestions} open questions</small></span>
      <span><strong>{summary.mandated} / {summary.forbidden}</strong> practices <small>mandated / forbidden</small></span>
    </div>
  );
}

/** One entry inside a workspace group: the short form, with its own evidence link. */
function CompactEntry({ entry, onOpenEvidence }: { entry: LearningEntry; onOpenEvidence: LearningOpenEvidence }) {
  return (
    <article className="learning-group-entry">
      <div className="learning-group-entry-top"><KindBadge entry={entry} /><span>{wordsOrBlank(entry.stage) || (entry.shared ? `${entry.scope} memory` : "")}{entry.cid ? ` · ${entry.cid}` : ""}{entry.unit ? ` · ${entry.unit}` : ""}</span><LearnedOn entry={entry} /></div>
      <p>{entry.text || <span className="muted">Empty entry in source</span>}</p>
      {entry.shortened ? <small>Entry shortened — the source file contains the full text.</small> : null}
      {entry.redacted ? <small>Sensitive values redacted.</small> : null}
      <div className="learning-group-entry-bottom"><Initiatives entry={entry} /><div><small>{entry.source.path.split("/").at(-1)}:{entry.source.line} · {entry.source.commit.slice(0, 8)}</small><EvidenceButton entry={entry} onOpenEvidence={onOpenEvidence} /></div></div>
    </article>
  );
}

interface WorkspaceGroup { key: string; first: LearningEntry; entries: LearningEntry[] }
interface WorkspaceBook { workspace: LearningWorkspaceRef; entries: LearningEntry[]; groups: WorkspaceGroup[] }

/** Entries by workspace, then by intent (or shared memory) within it. */
function shelve(entries: LearningEntry[]): WorkspaceBook[] {
  const workspaces = new Map<string, { workspace: LearningWorkspaceRef; entries: LearningEntry[] }>();
  for (const entry of entries) {
    const workspace = entry.space.workspace;
    const book = workspaces.get(workspace.id) ?? { workspace, entries: [] };
    book.entries.push(entry);
    workspaces.set(workspace.id, book);
  }
  return [...workspaces.values()].map(book => {
    const groups = new Map<string, WorkspaceGroup>();
    for (const entry of book.entries) {
      const key = entry.space.id + "/" + (entry.intentId || "shared");
      const group = groups.get(key) ?? { key, first: entry, entries: [] };
      group.entries.push(entry);
      groups.set(key, group);
    }
    return { ...book, groups: [...groups.values()] };
  });
}

/** Option A: shared memory and intent notes, grouped under their workspace. */
function WorkspaceLayout({ data, onOpenEvidence }: {
  data: LearningLayoutsData; onOpenEvidence: LearningOpenEvidence;
}) {
  // The <details> elements were toggled straight on the DOM before; now the
  // open ones are state, defaulting to the first group of each workspace.
  const [open, setOpen] = useState<Record<string, boolean | undefined>>({});
  const shelf = shelve(data.entries);
  const setAll = (value: boolean) =>
    setOpen(Object.fromEntries(shelf.flatMap(book => book.groups.map(group => [group.key, value] as const))));
  return (
    <>
      <div className="learning-layout-heading"><div><h2>Read by workspace</h2><p>Shared memory stays separate from the notes recorded for each intent.</p></div>
        <div className="learning-expand-tools"><button className="ghost" onClick={() => setAll(true)}>Expand all</button><button className="ghost" onClick={() => setAll(false)}>Collapse all</button></div></div>
      <div className="learning-workspace-layout">{shelf.map(book => (
        <section className="learning-workspace-book" key={book.workspace.id}><header><div><span className="learning-workspace-icon" aria-hidden="true">▱</span><div>
          <h3><a href={href("intents", { workspace: book.workspace.id })}>{book.workspace.name}</a></h3><p>{stats(book.entries)}</p></div></div>
          <small>{book.entries.length} entries{data.pages > 1 ? " on this page" : ""}</small></header>
          {book.groups.map((group, index) => (
            <details className="learning-workspace-group" key={group.key} open={open[group.key] ?? (index === 0)}
              onToggle={event => {
                // Read the state now: React runs the updater later, when the
                // event's currentTarget has already been cleared to null.
                const isOpen = event.currentTarget.open;
                setOpen(current => ({ ...current, [group.key]: isOpen }));
              }}>
              <summary><span><strong>{group.first.shared ? "Shared memory" : group.first.intentTitle}</strong>
                <small>Workflow context · {group.first.space.name}{group.first.shared ? "" : " · Intent notes"}</small></span>
                <span className="learning-group-count">{stats(group.entries)}</span></summary>
              <div>{group.entries.map(entry => <CompactEntry entry={entry} onOpenEvidence={onOpenEvidence} key={entry.id} />)}</div>
            </details>
          ))}</section>
      ))}</div>
    </>
  );
}

interface ReaderLayoutProps {
  data: LearningLayoutsData;
  params: URLSearchParams;
  target: LearningTarget;
  metadata: LearningRenderEntry;
  onSelectEntry: LearningSelectEntry;
  onOpenEvidence: LearningOpenEvidence;
  /** The list offset, held by the caller so it survives a layout switch. */
  scroll: RefObject<number>;
}

/** Option B, and the default everywhere else: a short list beside the full entry. */
function ReaderLayout({ data, params, target, metadata, onSelectEntry, onOpenEvidence, scroll }: ReaderLayoutProps) {
  const list = useRef<HTMLElement | null>(null);
  const restored = useRef(false);
  const selected: LearningEntry | undefined = data.entries.find(entry => entry.id === params.get("entry")) || data.entries[0];
  const selectedId = selected?.id;

  // bind() restored the offset and nudged the selection into view after every
  // string re-render. The element survives a React re-render, so the offset
  // only needs restoring on mount; the nudge still runs per selection.
  useEffect(() => {
    const node = list.current;
    if (!node) return;
    if (!restored.current) {
      node.scrollTop = scroll.current;
      restored.current = true;
    }
    const item = node.querySelector<HTMLElement>('[aria-current="true"]');
    if (!item) return;
    const bounds = node.getBoundingClientRect(), box = item.getBoundingClientRect();
    if (box.top < bounds.top) node.scrollTop -= bounds.top - box.top;
    else if (box.bottom > bounds.bottom) node.scrollTop += box.bottom - bounds.bottom;
  }, [selectedId, scroll]);

  if (!selected) return null;
  const index = data.entries.findIndex(entry => entry.id === selected.id);
  const select = (event: MouseEvent<HTMLAnchorElement>, next: string) => {
    if (modified(event)) return;
    event.preventDefault();
    scroll.current = list.current?.scrollTop ?? 0;
    onSelectEntry(next);
  };
  const previous = index > 0 ? target({ page: data.page, entry: data.entries[index - 1].id }) : "";
  const next = index < data.entries.length - 1 ? target({ page: data.page, entry: data.entries[index + 1].id }) : "";

  return (
    <>
      <div className="learning-layout-heading"><div><h2>Browse and read</h2><p>Select any entry to keep its full wording and context in view.</p></div><span>{data.total} matching entries</span></div>
      <div className="learning-reader-layout"><nav className="learning-reader-list" aria-label="Learning entries" ref={list}
        onScroll={event => { scroll.current = event.currentTarget.scrollTop; }}>
        {data.entries.map(entry => {
          const entryHref = target({ page: data.page, entry: entry.id });
          return (
            <a href={entryHref} key={entry.id} aria-current={entry.id === selected.id ? "true" : undefined}
              onClick={event => select(event, entryHref)}>
              <span className="learning-reader-list-meta"><KindBadge entry={entry} /><small>{entry.space.workspace.name}</small></span>
              <strong>{firstLine(entry.text) || "Empty entry in source"}</strong>
              <span>{entry.shared ? `Shared ${entry.scope} memory` : entry.intentTitle}</span>
              <small>{wordsOrBlank(entry.stage)}{entry.learnedOn ? " · " + entry.learnedOn : ""}</small>
            </a>
          );
        })}</nav>
        <article className="learning-reading-pane" aria-label="Selected learning">
          <header><span><KindBadge entry={selected} /><small>Entry {(data.page - 1) * data.limit + index + 1} of {data.total}</small></span>
            <div>{previous ? <a className="ghost" aria-label="Previous entry" href={previous} onClick={event => select(event, previous)}>←</a> : null}
              {next ? <a className="ghost" aria-label="Next entry" href={next} onClick={event => select(event, next)}>→</a> : null}</div>
          </header>
          <div className="learning-reading-body"><p className="learning-reading-text">{selected.text}</p>
            {selected.shortened ? <small>Entry shortened here; the source file contains the full text.</small> : null}
            {selected.redacted ? <small>Sensitive values redacted.</small> : null}
            <Initiatives entry={selected} />
            {metadata(selected)}
            {selected.shared ? <p className="learning-scope-note">Shared memory is context for this workspace’s intents. It does not identify an originating intent.</p> : null}
            <div className="learning-reading-source"><div><strong>Source evidence</strong><code>{selected.source.path}:{selected.source.line}</code>
              <small>Commit {selected.source.commit.slice(0, 12)}</small></div><EvidenceButton entry={selected} onOpenEvidence={onOpenEvidence} /></div>
          </div>
        </article>
      </div>
    </>
  );
}

/** Option C: one row per entry, each expandable into the caller's full card. */
function TableLayout({ data, record, onOpenEvidence }: {
  data: LearningLayoutsData; record: LearningRenderEntry; onOpenEvidence: LearningOpenEvidence;
}) {
  // setRow() wrote aria-expanded and the row's hidden flag straight onto the
  // DOM; the expanded rows are state now, defaulting to the first row.
  const [open, setOpen] = useState<Record<string, boolean | undefined>>({});
  const setAll = (value: boolean) => setOpen(Object.fromEntries(data.entries.map(entry => [entry.id, value] as const)));
  return (
    <>
      <div className="learning-layout-heading"><div><h2>Compare across the portfolio</h2><p>Workspace and initiative context stay in separate columns. Expand a row for the full entry.</p></div>
        <div className="learning-expand-tools"><button className="ghost" onClick={() => setAll(true)}>Expand all</button><button className="ghost" onClick={() => setAll(false)}>Collapse all</button></div></div>
      <div className="learning-comparison-wrap"><table className="learning-comparison-table"><thead><tr>
        <th scope="col">Type</th><th scope="col">Learning / note</th><th scope="col">Workspace</th><th scope="col">Intent / shared context</th>
        <th scope="col">Stage / unit</th><th scope="col">Initiatives</th><th scope="col">Evidence</th>
      </tr></thead><tbody>{data.entries.map((entry, index) => {
        const expanded = open[entry.id] ?? (index === 0);
        return (
          <Fragment key={entry.id}>
            <tr className="learning-comparison-row">
              <td><KindBadge entry={entry} /></td><td><button className="learning-row-toggle" aria-expanded={expanded} aria-controls={`learning-expanded-${entry.id}`}
                onClick={() => setOpen(current => ({ ...current, [entry.id]: !expanded }))}>
                <span aria-hidden="true">{expanded ? "▾" : "▸"}</span><span>{firstLine(entry.text, 100) || "Empty entry"}</span></button>
                <LearnedOn entry={entry} /></td>
              <td><a href={href("intents", { workspace: entry.space.workspace.id })}>{entry.space.workspace.name}</a><small>{entry.space.name}</small></td>
              <td>{entry.hasIntentAudit ? <a href={href("intent", { id: entry.intentId })}>{entry.intentTitle}</a> :
                entry.shared ? `Shared ${entry.scope} memory` : entry.intentTitle}</td>
              <td>{wordsOrBlank(entry.stage) || "—"}{entry.cid ? <small>{entry.cid}</small> : null}{entry.unit ? <small>{entry.unit}</small> : null}</td>
              <td>{entry.initiatives.length ? <div className="learning-table-initiatives">{entry.initiatives.map(group =>
                <a href={href("initiative", { id: group.id })} key={group.id}>{group.name}</a>)}</div> : <small>Not linked</small>}</td>
              <td><EvidenceButton entry={entry} label="Source →" onOpenEvidence={onOpenEvidence} /></td>
            </tr>
            <tr className="learning-expanded-row" id={`learning-expanded-${entry.id}`} hidden={!expanded}><td colSpan={7}>{record(entry)}</td></tr>
          </Fragment>
        );
      })}
      </tbody></table></div>
    </>
  );
}

export interface LearningLayoutsProps {
  data: LearningLayoutsData;
  params: URLSearchParams;
  target: LearningTarget;
  /** The caller's full entry card, shown inside an expanded table row. */
  record: LearningRenderEntry;
  /** The caller's recorded-context list, shown under the reading pane text. */
  metadata: LearningRenderEntry;
  onSelectEntry: LearningSelectEntry;
  onOpenEvidence: LearningOpenEvidence;
}

/** The selected layout, or the empty state when nothing matches the filters. */
export function LearningLayouts({ data, params, target, record, metadata, onSelectEntry, onOpenEvidence }: LearningLayoutsProps) {
  // readerScroll outlived a layout switch in the old closure, so it is held
  // here rather than in ReaderLayout, which unmounts on that switch.
  const readerScroll = useRef(0);
  if (!data.total) return (
    <div className="empty">
      <h2>No recorded entries in this selection</h2>
      <p>{data.summary.filesRead ? "Change a filter or reset to the whole portfolio." :
        "Commit the native memory files used by Engineering, then sync the repository to see them here."}</p>
    </div>
  );
  const layout = layoutId(params);
  return layout === "reader" ?
    <ReaderLayout data={data} params={params} target={target} metadata={metadata}
      onSelectEntry={onSelectEntry} onOpenEvidence={onOpenEvidence} scroll={readerScroll} /> :
    layout === "table" ? <TableLayout data={data} record={record} onOpenEvidence={onOpenEvidence} /> :
      <WorkspaceLayout data={data} onOpenEvidence={onOpenEvidence} />;
}
