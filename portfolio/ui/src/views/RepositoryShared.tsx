// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
// The small builders repository-app.js shared between its inline views:
// connectButton(), repositorySelect(), datasetNote(), evidenceButton(),
// sessionsTable() and the form-to-route step bindForms() attached to each
// filter form. They returned HTML strings with every value passed through
// esc(); here they are components and JSX does the escaping, so esc() is gone.
//
// words() here is the lowercasing variant from ../format, because that is the
// one repository-app.js defined for itself.
import type { ReactNode } from "react";
import { Badge, PageHeading, Table } from "../chrome/Primitives";
import { date, words } from "../format";
import { href, type HrefValues } from "../router";
import { isWorkspaceAdmin, usePortfolioApp } from "./AppContext";
import { WorkspaceLink, intentWorkspace, type WorkspaceScoped } from "./WorkspacesView";

/** Was connectButton(). data-action="providers" became the onClick. */
export function ConnectButton() {
  const { session, navigate } = usePortfolioApp();
  return isWorkspaceAdmin(session)
    ? <button className="primary" onClick={() => navigate("connect")}>＋ Connect organization</button>
    : null;
}

/** Was repositorySelect(repositories, value). Uncontrolled: the form is read on submit. */
export function RepositorySelect({ repositories, value = "" }: {
  repositories: Array<{ id: string; name: string }>; value?: string;
}) {
  return (
    <div className="field">
      <label htmlFor="repository-filter">Repository</label>
      <select id="repository-filter" name="repository" defaultValue={value}>
        <option value="">All repositories</option>
        {repositories.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}
      </select>
    </div>
  );
}

export interface DatasetNoteData {
  repositories: Array<{ id: string; status: { state: string } }>;
  scope?: { repository?: string | null; repositoryIds?: string[] | null } | null;
}

/** Was datasetNote(data): the "still syncing" strip. */
export function DatasetNote({ data }: { data: DatasetNoteData }) {
  const selected = data.repositories.filter(r => (!data.scope?.repository || r.id === data.scope.repository) &&
    (!data.scope?.repositoryIds || data.scope.repositoryIds.includes(r.id)));
  return selected.some(r => r.status.state === "syncing")
    ? <div className="info-strip"><div>Reading the latest committed audits. Each repository updates when its sync finishes.</div></div>
    : null;
}

/** Was evidenceButton(ids, text). data-evidence became the onClick. */
export function EvidenceButton({ ids, text = "View audit record", onOpen }: {
  ids: string[] | null | undefined; text?: string; onOpen: (id: string) => void;
}) {
  const last = ids?.at(-1);
  return ids?.length && last !== undefined
    ? <button className="ghost evidence-button" onClick={() => onOpen(last)}>{text} ↗</button>
    : null;
}

export interface SessionRow extends WorkspaceScoped {
  intentId?: string;
  title?: string;
  name: string;
  start: string | null;
  end: string | null;
  lastEventAt?: string | null;
  stage?: string | null;
  status: string;
  auditCommittedAt?: string | null;
  retained?: boolean;
  evidence?: string[];
}

const sessionStatus = (s: SessionRow): ReactNode => (
  <Badge color={s.status === "ended" ? "gray" : "amber"}>
    {s.status === "ended" ? "Ended" : s.status === "end_only" ? "Start not recorded" : "End not recorded"}
  </Badge>
);

/** Was sessionsTable(rows, linkIntent). */
export function SessionsTable({ rows, linkIntent = false, onOpenEvidence }: {
  rows: SessionRow[]; linkIntent?: boolean; onOpenEvidence?: (id: string) => void;
}) {
  return (
    <Table headers={linkIntent
      ? ["Intent / workspace", "Session", "Last recorded stage", "Recorded status", "Audit committed"]
      : ["Session", "Started", "Ended", "Recorded status"]}>
      {rows.map((s, index) => linkIntent ? (
        <tr key={index}>
          <td><a className="row-title" href={href("intent", { id: s.intentId })}>{s.title}</a><span className="row-meta"><WorkspaceLink workspace={intentWorkspace(s)} /></span></td>
          <td><strong>{s.name}</strong><span className="row-meta">Started {date(s.start)}</span></td>
          <td>{words(s.stage)}</td>
          <td>{sessionStatus(s)}<span className="row-meta">{date(s.end || s.lastEventAt)}</span></td>
          <td>{date(s.auditCommittedAt)}{s.retained ? <span className="row-meta freshness-warning">Previous audit retained</span> : null}</td>
        </tr>
      ) : (
        <tr key={index}>
          <td><strong>{s.name}</strong></td>
          <td>{date(s.start)}</td>
          <td>{date(s.end)}</td>
          <td>{sessionStatus(s)}{onOpenEvidence ? <EvidenceButton ids={s.evidence} text="Evidence" onOpen={onOpenEvidence} /> : null}</td>
        </tr>
      ))}
    </Table>
  );
}

/**
 * Was `Object.fromEntries(new FormData(form))` in bindForms(): the submitted
 * fields as route() values. File entries never occur in these forms.
 */
export function formValues(form: HTMLFormElement): HrefValues {
  const values: HrefValues = {};
  for (const [key, value] of new FormData(form)) if (typeof value === "string") values[key] = value;
  return values;
}

/** The catch block of render(): its heading and the Try again button. */
export function UnavailableView({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <>
      <PageHeading title="This view is unavailable" description={message} />
      <button className="primary" onClick={onRetry}>Try again</button>
    </>
  );
}
