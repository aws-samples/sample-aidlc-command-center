// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
// Ported from portfolio/web/workspace-navigation.js: the workspace sidebar,
// the section tabs, and the wrapper that placed every workspace-area page
// inside them.
//
// That module's single innerHTML assignment built the section tabs as a
// string and parsed it into a detached <nav>, and wrap() concatenated the
// page's own HTML string into a bigger one. Both are gone. The tabs are a
// component, and wrap(html, …) is this component's `children`, so no markup is
// parsed anywhere and a workspace name, repository name or directory can no
// longer carry tags into the page. esc() is deliberately not reimplemented:
// JSX interpolation produces text nodes, so escaping is React's job and doing
// it by hand would double-encode (&amp;lt; where the reader should see <).
// format.ts supplies num(); this module never used any of the three words()
// variants, so none is imported.
//
// Class names, ids, element order and the aria-label/aria-current attributes
// are byte-identical, so portfolio/web/workspace-navigation.css keeps applying
// and the selectors in portfolio/scripts/verify-workspace-navigation.mjs and
// scripts/capture-readme.mjs keep resolving: the "Workspace navigation"
// complementary, the "Workspace sections" navigation, the <summary> the mobile
// check clicks, and data-workspace-nav, which both scripts click and assert
// aria-current on. data-workspace-name is gone — it existed only so the search
// input's listener could read the filter text back off the DOM, which is
// component state here, and nothing outside this module ever selected on it.
// data-link-initiative is gone for the same reason: it was the delegation key
// initiatives-view.js read in its document-level click listener, and the
// button carries an onClick now. Its accessible name ("＋ Link initiative"),
// which is what the browser checks select on, is unchanged.
//
// The factory's load()/reset() pair — a five-second cache, a shared pending
// promise and an epoch counter that discarded a response arriving after a
// reset — is one effect keyed on the principal: a changed principal refetches,
// and App's refresh remounts the tree, which is what reset() was called for.
// renderContext() reached across the DOM to insert its <nav> after
// `#content .page-heading` and to prepend a button into `.heading-actions`;
// a component cannot do that, so WorkspaceNavigation publishes the loaded data
// through a context and the page inside the area renders WorkspaceSectionTabs
// after its own PageHeading and LinkInitiativeButton among its own heading
// actions. That placement also replaces the old "is there already a
// [data-link-initiative] here?" guard against a second button.
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { api, type Principal } from "../api";
import { inWorkspaceArea } from "../chrome/Shell";
import { num } from "../format";
import { href } from "../router";
import type { WorkspaceCounts, WorkspaceScoped, WorkspaceSummary } from "./WorkspacesView";

/**
 * One row of GET /api/leadership/workspaces as the sidebar reads it: the
 * list view's WorkspaceSummary plus the two fields only this module uses
 * (`spaces`, for resolving a native space back to its workspace, and
 * `summary.sessions`, for the Sessions tab). `repositoryName` is narrowed to a
 * string because the payload always reports one and both the title and the
 * search text concatenate it.
 */
export interface NavWorkspace extends WorkspaceSummary {
  repositoryName: string;
  spaces: Array<{ id: string }>;
  summary: WorkspaceCounts & { sessions: number };
}

/** One row of GET /api/leadership/initiatives, as the tab count reads it. */
export interface NavInitiative {
  id: string;
  workspaces?: Array<{ id: string }>;
}

/** What load() resolved to: both payloads folded into one value. */
export interface WorkspaceNavigationData {
  workspaces: NavWorkspace[];
  initiatives: NavInitiative[];
  canManage: boolean;
}

interface WorkspaceRootsPayload { workspaces: NavWorkspace[] }
interface InitiativeListPayload { initiatives: NavInitiative[]; canManage: boolean }

/** The views renderContext() showed the section tabs on. */
const SECTION_VIEWS = ["intents", "initiatives", "sessions", "workspace", "space"];
/** The views that keep their own section when a sidebar workspace is picked. */
const SECTION_LINK_VIEWS = ["intents", "initiatives", "sessions"];
const COMPACT = "(max-width: 800px)";

/** The workspace the current view is scoped to, or null when none is. */
export function workspaceFor(
  view: string,
  query: URLSearchParams,
  data: WorkspaceNavigationData | null,
  intent?: WorkspaceScoped | null,
): NavWorkspace | null {
  if (!data || view === "initiative" || view === "workspaces") return null;
  let id: string | null | undefined = view === "workspace" ? query.get("id") : query.get("workspace");
  if (view === "intent") id = intent?.workspaceContext?.id || intent?.space?.workspace?.id || id;
  if (view === "space" || (!id && query.get("space"))) {
    const space = view === "space" ? query.get("id") : query.get("space");
    id = data.workspaces.find(workspace => workspace.spaces.some(child => child.id === space))?.id;
  }
  return data.workspaces.find(workspace => workspace.id === id) ?? null;
}

/**
 * Was a module-level matchMedia listener that queried `.workspace-nav-details`
 * out of the document and assigned `details.open` itself. The media state is
 * the component's now, and nothing outside the tree is touched.
 */
export function useCompactWorkspaceNav(): boolean {
  const [compact, setCompact] = useState(() => typeof matchMedia === "function" && matchMedia(COMPACT).matches);
  useEffect(() => {
    if (typeof matchMedia !== "function") return;
    const media = matchMedia(COMPACT);
    const sync = () => setCompact(media.matches);
    sync();
    media.addEventListener("change", sync);
    return () => media.removeEventListener("change", sync);
  }, []);
  return compact;
}

export interface WorkspaceNavigationContextValue {
  view: string;
  query: URLSearchParams;
  /** Null until both payloads arrive, and on a view outside the workspace area. */
  data: WorkspaceNavigationData | null;
  /**
   * The load failure, if any. load() rejected into render()'s try/catch, which
   * blanked the page; App owns that decision now, so it is reported, not
   * swallowed, and the page still renders without its sidebar.
   */
  error: string | null;
  workspace: NavWorkspace | null;
}

const WorkspaceNavigationContext = createContext<WorkspaceNavigationContextValue | null>(null);

/** The loaded navigation data, for a page rendered inside the workspace area. */
export const useWorkspaceNavigation = (): WorkspaceNavigationContextValue | null =>
  useContext(WorkspaceNavigationContext);

/** One of the three global destinations at the top of the sidebar. */
function GlobalLink({ view, label, count, active }: {
  view: string; label: string; count: number; active: boolean;
}) {
  return (
    <a href={href(view)} aria-current={active ? "page" : undefined}>
      <span>{label}</span><small>{num(count)}</small>
    </a>
  );
}

function Sidebar({ view, data, current }: {
  view: string; data: WorkspaceNavigationData; current: NavWorkspace | null;
}) {
  const compact = useCompactWorkspaceNav();
  const [open, setOpen] = useState(!compact);
  // Null until the first input event, so "No matching workspaces." stays
  // hidden on the first paint exactly as the markup's `hidden` attribute did:
  // the old listener only ever recomputed that flag from an input event.
  const [search, setSearch] = useState<string | null>(null);
  useEffect(() => { setOpen(!compact); }, [compact]);

  const term = (search ?? "").trim().toLowerCase();
  // The text data-workspace-name used to carry, computed here instead.
  const rows = data.workspaces.map(workspace => ({
    workspace,
    name: (workspace.name + " " + workspace.repositoryName).toLowerCase(),
  }));
  const matching = rows.filter(row => row.name.includes(term)).length;
  const globalActive = current ? "" : view === "workspaces" ? "workspaces"
    : ["initiative", "initiatives"].includes(view) ? "initiatives" : "intents";
  const section = SECTION_LINK_VIEWS.includes(view) ? view : "intents";

  return (
    <aside className="workspace-sidebar" aria-label="Workspace navigation">
      <details className="workspace-nav-details" open={open} onToggle={event => setOpen(event.currentTarget.open)}>
        <summary>Browse workspaces <span aria-hidden="true">⌄</span></summary>
        <nav aria-label="All portfolio work">
          <GlobalLink view="workspaces" label="All workspaces" count={data.workspaces.length} active={globalActive === "workspaces"} />
          <GlobalLink
            view="intents"
            label="All intents"
            count={data.workspaces.reduce((total, workspace) => total + workspace.summary.reportingIntents, 0)}
            active={globalActive === "intents"}
          />
          <GlobalLink view="initiatives" label="All initiatives" count={data.initiatives.length} active={globalActive === "initiatives"} />
        </nav>
        <div className="workspace-sidebar-label">WORKSPACES</div>
        <label className="sr-only" htmlFor="workspace-nav-search">Find a workspace in the sidebar</label>
        <input
          id="workspace-nav-search"
          type="search"
          placeholder="Find a workspace…"
          autoComplete="off"
          value={search ?? ""}
          onChange={event => setSearch(event.target.value)}
        />
        <nav className="workspace-root-links" aria-label="Individual workspaces">
          {rows.length ? rows.map(({ workspace, name }) => (
            <a
              key={workspace.id}
              href={href(section, { workspace: workspace.id })}
              data-workspace-nav={workspace.id}
              hidden={!name.includes(term)}
              aria-current={current?.id === workspace.id ? "page" : undefined}
              title={workspace.repositoryName + " · " + (workspace.directory === "." ? "Repository root" : workspace.directory)}
            >
              <span>
                {workspace.name}
                {workspace.name !== workspace.repositoryName ? <small>{workspace.repositoryName}</small> : null}
              </span>
              <small>{num(workspace.summary.intents)}<span className="sr-only">{" intents"}</span></small>
            </a>
          )) : <p className="workspace-sidebar-empty">Connect a repository to discover its workspaces.</p>}
        </nav>
        <p className="workspace-sidebar-empty workspace-search-empty" hidden={search === null || matching > 0}>No matching workspaces.</p>
      </details>
    </aside>
  );
}

export interface WorkspaceNavigationProps {
  view: string;
  query: URLSearchParams;
  /** The signed-in principal. A different one refetches, as principalKey did. */
  principal?: Principal | null;
  /** The open checkpoint on the intent view, as render() passed it to wrap(). */
  intent?: WorkspaceScoped | null;
  /** The page content, which wrap() received as an HTML string. */
  children: ReactNode;
}

/**
 * The workspace area: the persistent sidebar beside the page content. Replaces
 * wrap(), which returned the page's HTML string unchanged when no navigation
 * data had loaded; this renders `children` unwrapped in the same case, so a
 * view outside the workspace area keeps its own layout.
 */
export function WorkspaceNavigation({ view, query, principal = null, intent = null, children }: WorkspaceNavigationProps) {
  const [data, setData] = useState<WorkspaceNavigationData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const area = inWorkspaceArea(view);
  const principalKey = JSON.stringify(principal);
  const search = query.toString();

  useEffect(() => {
    if (!area) {
      setData(null);
      setError(null);
      return;
    }
    let live = true;
    Promise.all([
      api<WorkspaceRootsPayload>("/api/leadership/workspaces"),
      api<InitiativeListPayload>("/api/leadership/initiatives"),
    ]).then(
      ([roots, groups]) => {
        if (!live) return;
        setData({ workspaces: roots.workspaces, initiatives: groups.initiatives, canManage: groups.canManage });
        setError(null);
      },
      (failure: unknown) => {
        if (!live) return;
        setData(null);
        setError(failure instanceof Error ? failure.message : "Workspace navigation is unavailable.");
      },
    );
    return () => { live = false; };
  }, [area, principalKey]);

  // `search` stands in for `query`, which App rebuilds on every render: equal
  // search strings describe equivalent params, so reusing the object captured
  // alongside one is safe, and a changed hash rebuilds the value.
  const value = useMemo<WorkspaceNavigationContextValue>(
    () => ({ view, query, data, error, workspace: workspaceFor(view, query, data, intent) }),
    [view, search, data, error, intent],
  );

  return (
    <WorkspaceNavigationContext.Provider value={value}>
      {data ? (
        <div className="workspace-area">
          <Sidebar view={view} data={data} current={value.workspace} />
          <div className="workspace-main">{children}</div>
        </div>
      ) : children}
    </WorkspaceNavigationContext.Provider>
  );
}

/**
 * The section tabs for the workspace in scope, which renderContext() built as
 * an HTML string and assigned to a detached nav's innerHTML. Render it
 * directly after the page's PageHeading, where that function inserted it.
 * Renders nothing on a view without tabs or with no workspace in scope, as the
 * two early returns in renderContext() did.
 */
export function WorkspaceSectionTabs() {
  const context = useWorkspaceNavigation();
  if (!context?.data) return null;
  const { view, data, workspace } = context;
  if (!workspace || !SECTION_VIEWS.includes(view)) return null;
  const linked = data.initiatives.filter(group => group.workspaces?.some(w => w.id === workspace.id)).length;
  const tabs: Array<[string, string, number]> = [
    ["intents", "Intents", workspace.summary.reportingIntents],
    ["initiatives", "Linked initiatives", linked],
    ["sessions", "Sessions", workspace.summary.sessions],
  ];
  return (
    <nav className="workspace-section-tabs" aria-label="Workspace sections">
      {tabs.map(([key, label, count]) => (
        <a key={key} href={href(key, { workspace: workspace.id })} aria-current={view === key ? "page" : undefined}>
          {label}<span>{num(count)}</span>
        </a>
      ))}
      <a
        className="workspace-details-link"
        href={href("workspace", { id: workspace.id })}
        aria-current={["workspace", "space"].includes(view) ? "page" : undefined}
      >
        Workspace details ↗
      </a>
    </nav>
  );
}

/**
 * The manage action renderContext() prepended into `.heading-actions`. Render
 * it among the page's own heading actions; it reports the workspace through
 * onLink instead of parking its id in data-link-initiative for a document
 * click listener to read back.
 */
export function LinkInitiativeButton({ onLink }: { onLink: (workspaceId: string) => void }) {
  const context = useWorkspaceNavigation();
  const workspace = context?.workspace;
  if (!context?.data?.canManage || !workspace || !SECTION_VIEWS.includes(context.view)) return null;
  return <button className="secondary" onClick={() => onLink(workspace.id)}>＋ Link initiative</button>;
}
