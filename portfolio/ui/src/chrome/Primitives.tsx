// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
// The shared building blocks, ported from the HTML-string helpers in the
// previous portfolio/web/repository-app.js (badge, stateBadge, heading, card,
// cardTitle, empty, stat, table, pagination, intentLink, shortSha).
//
// The important difference: where those took trusted HTML strings for `body`,
// `extra` and `actions`, these take ReactNode children. A caller can no longer
// hand over a string of markup to be parsed, which is what made the old
// helpers a standing XSS risk. Class names are preserved byte-for-byte so the
// existing stylesheets keep applying.
import type { ReactNode } from "react";
import { href, type HrefValues } from "../router";
import { num, shortSha as short, stateColor, stateLabel } from "../format";

export function Badge({ children, color = "gray" }: { children: ReactNode; color?: string }) {
  return <span className={`tag ${color}`}>{children}</span>;
}

export function StateBadge({ state }: { state: string }) {
  return <Badge color={stateColor(state)}>{stateLabel(state)}</Badge>;
}

export function PageHeading({ title, description, actions, eyebrow = "AIDLC · PORTFOLIO" }: {
  title: ReactNode; description: ReactNode; actions?: ReactNode; eyebrow?: string;
}) {
  return (
    <div className="page-heading">
      <div>
        <p className="eyebrow">{eyebrow}</p>
        <h1>{title}</h1>
        <p className="subtitle">{description}</p>
      </div>
      <div className="heading-actions">{actions}</div>
    </div>
  );
}

/** Card title with the optional count badge the old cardTitle() produced. */
export function CardTitle({ children, count }: { children: ReactNode; count?: number }) {
  return <>{children}{count === undefined ? null : <span className="count">{num(count)}</span>}</>;
}

export function Card({ title, description, extra, children }: {
  title: ReactNode; description?: ReactNode; extra?: ReactNode; children?: ReactNode;
}) {
  return (
    <section className="card">
      <div className="card-head">
        <div><h2>{title}</h2>{description === undefined ? null : <p>{description}</p>}</div>
        {extra}
      </div>
      {children}
    </section>
  );
}

export function Empty({ title, description, children }: {
  title: ReactNode; description: ReactNode; children?: ReactNode;
}) {
  return (
    <div className="empty">
      <div className="empty-icon">◇</div>
      <h2>{title}</h2>
      <p>{description}</p>
      {children}
    </div>
  );
}

export function Stat({ name, value, text, glyph = "◇", color = "" }: {
  name: ReactNode; value: number | string; text: ReactNode; glyph?: ReactNode; color?: string;
}) {
  return (
    <div className={`stat ${color}`}>
      <div className="stat-top"><span>{name}</span><span className="stat-icon">{glyph}</span></div>
      <div className="stat-number">{typeof value === "number" ? num(value) : value}</div>
      <p className="stat-caption">{text}</p>
    </div>
  );
}

export function Table({ headers, children }: { headers: ReactNode[]; children: ReactNode }) {
  return (
    <div className="table-wrap">
      <table>
        <thead><tr>{headers.map((h, i) => <th scope="col" key={i}>{h}</th>)}</tr></thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

export function Pagination({ total, page, limit, view, values = {} }: {
  total: number; page: number; limit: number; view: string; values?: HrefValues;
}) {
  return (
    <div className="table-foot">
      <span>{num(total)} matching {view === "sessions" ? "sessions" : "intents"}</span>
      <div className="pagination">
        {page > 1 ? <a className="secondary" href={href(view, { ...values, page: page - 1 })}>← Previous</a> : null}
        <span>Page {page}</span>
        {page * limit < total ? <a className="secondary" href={href(view, { ...values, page: page + 1 })}>Next →</a> : null}
      </div>
    </div>
  );
}

export function IntentLink({ intent, children, extra = {} }: {
  intent: { intentId?: string; id?: string; title?: string }; children?: ReactNode; extra?: HrefValues;
}) {
  return (
    <a className="row-title" href={href("intent", { id: intent.intentId || intent.id, ...extra })}>
      {children ?? intent.title}
    </a>
  );
}

export function ShortSha({ sha }: { sha: string | undefined }) {
  return <code title={sha}>{short(sha)}</code>;
}
