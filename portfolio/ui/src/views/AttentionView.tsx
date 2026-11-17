// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
// Ported from portfolio/web/attention-view.js. That module parsed four HTML
// strings into live markup — three into a file-preview panel and one straight
// into `document.querySelector("#modal .modal-body")` — and dispatched every
// button through the app's document-level click listener, reading
// data-attention-* attributes back off the DOM.
//
// Here the markup is elements, so there is nothing to parse: the file preview
// is component state, and the shared dialog is declarative, so this view hands
// a ModalRequest whose body is a ReactNode to its caller instead of writing
// into the dialog. The esc() helper is deliberately gone: JSX interpolation
// produces text nodes, so escaping is React's job and doing it by hand would
// double-encode (&amp;lt; where the reader should see <).
//
// data-attention-intent / -item / -workflow / -file-card / -selected stay on
// the elements that carry them: they identify a row, not an action, and the
// browser checks in portfolio/scripts/verify-attention-browser.mjs and
// scripts/capture-readme.mjs select on them. The attributes that existed only
// to be read back by the click listener (data-attention-select,
// -file, -file-page, data-start, data-action) are gone, replaced by onClick.
import { useCallback, useEffect, useState } from "react";
import { Badge } from "../chrome/Primitives";
import type { ModalRequest } from "../chrome/Modal";
import { date, shortSha, words } from "../format";
import { href } from "../router";

export type AttentionKind =
  | "decision" | "question" | "review" | "check" | "plan" | "revision" | "freshness" | "quality" | "sync";

const kinds: Record<AttentionKind, string> = {
  decision: "Decision needed", question: "Question waiting", review: "Review needs changes",
  check: "Blocking check", plan: "Plan approval", revision: "Changes requested",
  freshness: "Checkpoint overdue", quality: "Needs verification", sync: "Sync failed",
};

const tone = (kind: AttentionKind): string =>
  kind === "check" ? "red" : ["quality", "sync", "freshness"].includes(kind) ? "gray" : "amber";

const age = (value: string | null): string => {
  const hours = Math.max(0, Math.floor((Date.now() - Date.parse(value ?? "")) / 3_600_000));
  return Number.isFinite(hours)
    ? hours >= 24 ? `${Math.floor(hours / 24)}d since recorded` : hours ? `${hours}h since recorded` : "Recorded within the hour"
    : "Time not recorded";
};

/** The audit fields promoted out of the "all recorded fields" list, in order. */
const factKeys = ["Reason", "Blocked reason", "Feedback", "Decision needed", "Question", "Requested change",
  "Gate effect", "Gate Effect", "Findings count", "Blocking Sensor IDs", "Verdict", "Revision count"];

const errorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : "This committed record is unavailable.";

/** `api()` from ../api, injected the way the old factory took it. */
export type AttentionApi = <T>(path: string) => Promise<T>;

/** Opens the detail dialog for one intent, optionally scrolled to one item. */
export type AttentionOpen = (intentId: string, itemId?: string, workflow?: string) => void;

export interface AttentionOption { key: string; text: string }

export interface AttentionFileRef {
  id: string; kind: "audit" | "artifact"; path: string; line: number; commit: string;
}

export interface AttentionItem {
  id: string; kind: AttentionKind; label: string; since: string | null; evidence: string[];
  stage: string | null; unit: string | null; sensor: string | null;
  reason: string; reasonRecorded: boolean; decision: string | null; requestedChange: string | null;
  impact: string | null; owner: string | null; nextStep: string; nextStepRecorded: boolean;
  options?: AttentionOption[]; files?: AttentionFileRef[];
}

/** One recorded audit event, as the intent payload returns it. */
export interface AttentionEvidence {
  id: string; type: string; at: string | null; stage: string | null; unit: string | null;
  session: string | null; fields: Record<string, string>; ref: { line: number };
  path: string; url: string | null;
}

/** The intent row the trigger and the detail cards read. */
export interface AttentionIntent {
  intentId?: string; id?: string; workflowId?: string; title: string;
  needsAttention: boolean; attention: AttentionItem[];
}

/** The slice of /api/leadership/intents/:id this dialog reads. */
export interface AttentionRecord extends AttentionIntent {
  intentId: string; workflowId: string; repositoryName: string; statusLabel: string;
  head: string; demo?: boolean; publication: { at: string | null }; evidence: AttentionEvidence[];
}

/** One page of a committed file, from /attention-files/:id. */
export interface AttentionFilePage {
  lines: Array<{ number: number; text: string; shortened: boolean; highlight: boolean }>;
  firstLine: number; lastLine: number; totalLines: number;
  previousLine: number | null; nextLine: number | null; redacted: boolean; url: string | null;
}

export interface AttentionTriggerProps {
  intent: AttentionIntent;
  /** Narrows the trigger to one item, as the old `item` argument did. */
  item?: AttentionItem | null;
  label?: string;
  onOpen: AttentionOpen;
}

/** The "See why →" button. Was attentionTrigger(intent, item, label). */
export function AttentionTrigger({ intent, item = null, label = "See why", onOpen }: AttentionTriggerProps) {
  if (!intent.needsAttention && !intent.attention.length) return null;
  const intentId = intent.intentId || intent.id || "";
  return (
    <button className="attention-trigger" data-attention-intent={intentId}
      data-attention-item={item ? item.id : undefined} data-attention-workflow={intent.workflowId || undefined}
      aria-label={`${label}: ${item ? kinds[item.kind] + " · " : ""}${intent.title}`}
      onClick={() => onOpen(intentId, item?.id, intent.workflowId)}>
      {label} <span aria-hidden="true">→</span>
      {!item && intent.attention.length > 1 ? <small>{intent.attention.length} items</small> : null}
    </button>
  );
}

export interface AttentionCardsProps { intent: AttentionIntent; onOpen: AttentionOpen }

/** The per-item cards on an intent checkpoint. Was renderAttentionCards(intent). */
export function AttentionCards({ intent, onOpen }: AttentionCardsProps) {
  if (!intent.attention.length) {
    return <p className="help">No unresolved gate, blocking check, or stale audit at this checkpoint.</p>;
  }
  return (
    <div className="attention-detail-cards">
      {intent.attention.map(item => (
        <article className={`attention-detail-card ${tone(item.kind)}`} key={item.id}>
          <div className="attention-card-title"><strong>{item.label}</strong><span>{age(item.since)}</span></div>
          <p>{item.reason || item.label}</p>
          {item.decision ? <p className="attention-card-question"><strong>Decision:</strong> {item.decision}</p> : null}
          <AttentionTrigger intent={intent} item={item} label="Explore details" onOpen={onOpen} />
        </article>
      ))}
    </div>
  );
}

/** Builds the committed-file URL, with an optional page start. */
type AttentionFileUrl = (file: AttentionFileRef, start?: number) => string;

/** The API path of one attention file, each id encoded as a segment. */
export const attentionFilePath = (intentId: string, fileId: string): string =>
  `/api/leadership/intents/${encodeURIComponent(intentId)}/attention-files/${encodeURIComponent(fileId)}`;

function AttentionTimeline({ item, record }: { item: AttentionItem; record: AttentionRecord }) {
  const wanted = new Set(item.evidence);
  const events = record.evidence.filter(event => wanted.has(event.id));
  if (!events.length) {
    return (
      <p className="attention-empty-evidence">{item.kind === "freshness"
        ? `The audit was last published ${date(record.publication.at)}. A recent repository sync does not refresh that audit.`
        : item.kind === "sync" ? "The repository sync failed before a newer audit could be read."
          : "No attributable event was recorded for this item."}</p>
    );
  }
  return (
    <ol className="attention-timeline">
      {events.map(event => {
        const fields = factKeys.filter(key => event.fields[key]);
        return (
          <li key={event.id}>
            <div className="attention-event-heading"><strong>{words(event.type)}</strong><time>{date(event.at)}</time></div>
            <p className="attention-event-scope">{[event.stage, event.unit, event.session].filter(Boolean).join(" · ")}</p>
            {fields.length
              ? <dl className="attention-event-facts">{fields.map(key => <div key={key}><dt>{key}</dt><dd>{event.fields[key]}</dd></div>)}</dl>
              : <p className="attention-event-note">No additional explanation was recorded for this event.</p>}
            <details className="attention-event-fields"><summary>All recorded fields</summary>
              <dl>{Object.entries(event.fields).map(([key, value]) => <div key={key}><dt>{key}</dt><dd>{value}</dd></div>)}</dl>
            </details>
            <div className="attention-provenance"><code>{event.path}:{event.ref.line}</code>
              {event.url ? <a href={event.url} target="_blank" rel="noopener noreferrer">Open committed record ↗</a> : null}</div>
          </li>
        );
      })}
    </ol>
  );
}

/** One rendered page of a committed file. Was renderFile(data, file). */
function AttentionFilePreview({ file, page, url, onPage }: {
  file: AttentionFileRef; page: AttentionFilePage; url: AttentionFileUrl; onPage: (start: number) => void;
}) {
  const previous = page.previousLine, next = page.nextLine;
  return (
    <>
      <div className="attention-file-toolbar"><span>Lines {page.firstLine}–{page.lastLine} of {page.totalLines}{page.redacted ? " · sensitive text redacted" : ""}</span>
        <a href={url(file) + "&download=true"} download>Download file ↓</a>{page.url ? <a href={page.url} target="_blank" rel="noopener noreferrer">Open in repository ↗</a> : null}</div>
      <pre className="attention-file-lines" tabIndex={0} aria-label={`Contents of ${file.path}`}>{page.lines.map(line => (
        <span key={line.number} className={line.highlight ? "highlight" : ""}><b>{line.number}</b><code>{line.text}{line.shortened ? " … [line shortened]" : ""}</code></span>
      ))}</pre>
      <div className="attention-file-pagination">{previous ? <button onClick={() => onPage(previous)}>← Previous lines</button> : null}{next ? <button onClick={() => onPage(next)}>Next lines →</button> : null}</div>
    </>
  );
}

type PreviewState =
  | { kind: "loading" }
  | { kind: "page"; page: AttentionFilePage }
  | { kind: "error"; message: string }
  | null;

/**
 * One supporting file. The three markup writes of the old loadFile() — the
 * loading note, the rendered page, and the error note — are this state.
 * Hiding the panel keeps the last page in the tree, as the old `hidden` toggle
 * did, and re-opening reads the file again.
 */
function AttentionFileCard({ file, api, url }: { file: AttentionFileRef; api: AttentionApi; url: AttentionFileUrl }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<PreviewState>(null);

  const load = useCallback(async (start?: number) => {
    setPreview({ kind: "loading" });
    try {
      setPreview({ kind: "page", page: await api<AttentionFilePage>(url(file, start)) });
    } catch (error) {
      setPreview({ kind: "error", message: errorMessage(error) });
    }
  }, [api, file, url]);

  return (
    <section className="attention-file" data-attention-file-card={file.id}>
      <div className="attention-file-heading">
        <div><span>{file.kind === "audit" ? "AUDIT SOURCE" : "REFERENCED ARTIFACT"}</span><strong>{file.path.split("/").at(-1)}</strong><code>{file.path}</code></div>
        <button className="secondary" aria-expanded={open} aria-controls={`attention-file-${file.id}`} disabled={busy}
          onClick={async () => {
            if (open) { setOpen(false); return; }
            setOpen(true);
            setBusy(true);
            try { await load(); } finally { setBusy(false); }
          }}>{open ? "Hide file" : "Preview file"}</button>
      </div>
      <div id={`attention-file-${file.id}`} className="attention-file-content" hidden={!open}>
        {preview === null ? null
          : preview.kind === "loading" ? <p className="help">Reading the committed file…</p>
            : preview.kind === "error" ? <p className="attention-file-error" role="status">{preview.message}</p>
              : <AttentionFilePreview file={file} page={preview.page} url={url} onPage={start => { void load(start); }} />}
      </div>
    </section>
  );
}

/** Was fileCards(item). */
function AttentionFiles({ item, api, url }: { item: AttentionItem; api: AttentionApi; url: AttentionFileUrl }) {
  const files = item.files ?? [];
  if (!files.length) {
    return <p className="attention-empty-evidence">No supporting file is referenced by this item’s audit events.</p>;
  }
  return (
    <div className="attention-files">
      {files.map(file => <AttentionFileCard key={file.id} file={file} api={api} url={url} />)}
    </div>
  );
}

export interface AttentionDetailsProps {
  record: AttentionRecord;
  /** The item the trigger asked for; falls back to the first open item. */
  itemId?: string;
  api: AttentionApi;
  onCloseModal: () => void;
}

/**
 * The dialog body. Was body(), which the old handleClick() re-rendered by
 * overwriting the markup inside `#modal .modal-body` and then re-focusing the
 * clicked switch button, because replacing that markup had destroyed it.
 * Selecting an item is state here, so the button survives the re-render and
 * keeps focus on its own.
 */
export function AttentionDetails({ record, itemId, api, onCloseModal }: AttentionDetailsProps) {
  const [selectedId, setSelectedId] = useState(() =>
    record.attention.some(a => a.id === itemId) ? itemId ?? "" : record.attention[0]?.id ?? "");

  const fileUrl = useCallback<AttentionFileUrl>((file, start) => {
    const query = new URLSearchParams({ checkpoint: file.commit, workflow: record.workflowId });
    return `${attentionFilePath(record.intentId, file.id)}?${query}` +
      (start === undefined ? "" : `&start=${encodeURIComponent(start)}`);
  }, [record.intentId, record.workflowId]);

  const item = record.attention.find(a => a.id === selectedId);
  if (!item) {
    return (
      <div className="empty"><h3>No open attention items</h3><p>The current audit no longer reports an open item for this intent.</p></div>
    );
  }

  return (
    <>
      <div className="attention-context"><span>{record.attention.length} open {record.attention.length === 1 ? "item" : "items"} at this checkpoint</span>
        <span>Audit committed {date(record.publication.at)}{record.demo ? <>{" "}<Badge color="blue">Demo audit</Badge></> : null}</span></div>
      {record.attention.length > 1 ? (
        <nav className="attention-item-switch" aria-label="Attention items">
          {record.attention.map((a, index) => (
            <button key={a.id} aria-pressed={a.id === selectedId} aria-controls="attention-selected"
              onClick={() => setSelectedId(a.id)}>
              <span className="attention-item-number">{index + 1}</span><span>{kinds[a.kind]}<small>{a.sensor || words(a.stage)}</small></span>
            </button>
          ))}
        </nav>
      ) : null}
      <section id="attention-selected" data-attention-selected={item.id}>
        <div className={`attention-reason ${tone(item.kind)}`}><div className="attention-section-label">{kinds[item.kind]}</div>
          <h3>Why this needs attention</h3><p>{item.reason || item.label}</p>
          {!item.reasonRecorded
            ? <small>Based on recorded audit status. A written reason was not provided.</small>
            : <small>Reason recorded in the committed audit.</small>}
        </div>
        {item.decision
          ? <section className="attention-request"><span className="attention-section-label">DECISION NEEDED</span><p>{item.decision}</p></section>
          : null}
        {item.options?.length
          ? <div className="delivery-options" aria-label="Recorded options">{item.options.map(option => <div key={option.key}><b>{option.key}</b><p>{option.text}</p></div>)}</div>
          : null}
        {item.requestedChange && item.requestedChange !== item.reason
          ? <section className="attention-request"><span className="attention-section-label">REQUESTED CHANGE</span><p>{item.requestedChange}</p></section>
          : null}
        {item.impact ? <p className="attention-impact"><strong>Impact</strong> {item.impact}</p> : null}
        <dl className="attention-metadata">
          <div><dt>Recorded owner</dt><dd>{item.owner || "Not recorded"}</dd></div>
          <div><dt>Stage / unit</dt><dd>{words(item.stage)}{item.unit ? <small>{item.unit}</small> : null}</dd></div>
          <div><dt>Open since</dt><dd>{date(item.since)}<small>{age(item.since)}</small></dd></div>
        </dl>
        <section className="attention-next-step"><span className="attention-section-label">{item.nextStepRecorded ? "RECORDED NEXT STEP" : "SUGGESTED FOLLOW-UP"}</span><p>{item.nextStep}</p>
          {item.kind === "sync" ? <a href={href("repositories")} onClick={onCloseModal}>Review repository connection →</a> : null}
        </section>
        <section className="attention-evidence-section"><h3>What led to this</h3><p className="attention-section-description">The recorded events behind this item.</p><AttentionTimeline item={item} record={record} /></section>
        <section className="attention-evidence-section"><h3>Supporting files</h3><p className="attention-section-description">Read the committed content here, or download it for a closer look. Snapshot <code>{shortSha(record.head)}</code>.</p><AttentionFiles item={item} api={api} url={fileUrl} /></section>
      </section>
    </>
  );
}

export interface AttentionLoaderProps {
  intentId: string;
  itemId?: string;
  workflow?: string;
  api: AttentionApi;
  intentHref: (record: AttentionRecord) => string;
  onOpenModal: (request: ModalRequest) => void;
  onCloseModal: () => void;
}

/**
 * The loading body, which reads the checkpoint and then replaces the request it
 * was opened with so the dialog carries the intent's own title, repository and
 * footer. The old open() guarded that second write with a `request` counter and
 * a `dialog.open` probe; unmounting this body — Escape, the close button, or a
 * different trigger reusing this slot — cancels the handover instead, so a late
 * response can neither reopen a dismissed dialog nor overwrite a newer one.
 */
export function AttentionLoader({ intentId, itemId, workflow, api, intentHref, onOpenModal, onCloseModal }: AttentionLoaderProps) {
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const record = await api<AttentionRecord>(`/api/leadership/intents/${encodeURIComponent(intentId)}` +
          (workflow ? `?workflow=${encodeURIComponent(workflow)}` : ""));
        if (cancelled) return;
        onOpenModal({
          title: record.title,
          description: `${record.repositoryName} · ${record.statusLabel}`,
          body: <AttentionDetails record={record} itemId={itemId} api={api} onCloseModal={onCloseModal} />,
          footer: (
            <>
              <span className="attention-footer-note">Status at the latest committed audit.</span>
              <a className="secondary" href={intentHref(record)} onClick={onCloseModal}>Open intent →</a>
              <button className="primary" onClick={onCloseModal}>Done</button>
            </>
          ),
          variant: "attention-dialog",
        });
      } catch (error) {
        if (cancelled) return;
        // The old code did not re-add the attention-dialog class after a
        // failure, so the notice keeps the default dialog width: no variant.
        onOpenModal({
          title: "Attention details unavailable",
          description: errorMessage(error),
          body: <p className="help">Close this panel and refresh the dashboard to retry.</p>,
          footer: <button className="secondary" onClick={onCloseModal}>Close</button>,
        });
      }
    })();
    return () => { cancelled = true; };
  }, [intentId, itemId, workflow, api, intentHref, onOpenModal, onCloseModal]);

  return <p className="help">Loading the reason and its evidence…</p>;
}

export interface AttentionViewProps {
  api: AttentionApi;
  /** Computes the intent link carrying the current list state, as the old `intentHref` callback did. */
  intentHref: (record: AttentionRecord) => string;
  onOpenModal: (request: ModalRequest) => void;
  onCloseModal: () => void;
}

/**
 * Was createAttentionView({ api, modal, intentHref }), which returned a
 * handleClick() for the app's document-level listener to consult. The buttons
 * carry their own onClick now, so all this owes its caller is open().
 */
export function useAttentionView({ api, intentHref, onOpenModal, onCloseModal }: AttentionViewProps): { open: AttentionOpen } {
  const open = useCallback<AttentionOpen>((intentId, itemId, workflow) => {
    onOpenModal({
      title: "Attention details",
      description: "Reading the committed checkpoint…",
      body: <AttentionLoader intentId={intentId} itemId={itemId} workflow={workflow}
        api={api} intentHref={intentHref} onOpenModal={onOpenModal} onCloseModal={onCloseModal} />,
      footer: <button className="secondary" onClick={onCloseModal}>Close</button>,
      variant: "attention-dialog",
    });
  }, [api, intentHref, onOpenModal, onCloseModal]);
  return { open };
}
