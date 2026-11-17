// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
// What the six views that lived inline in portfolio/web/repository-app.js
// (overview, intentsView, sessionsView, intentView, repositoriesView,
// guideView) read from that module's closure: the session, the current
// params, route(), toast(), modal(), render(), the portfolio cache, and the
// attention and initiative handlers that the document-level click listener
// used to dispatch to. App provides it; the views consume it.
//
// useViewData() is the per-view half of render(): it fetches, keeps the
// previous content on screen until the new content is ready (render() only
// replaced #content once the view's promise resolved), and drops a response
// that arrives after a newer request started, which is the `seq !== generation`
// guard.
import { createContext, useContext, useEffect, useRef, useState } from "react";
import type { Session } from "../api";
import type { ModalRequest } from "../chrome/Modal";
import type { HrefValues } from "../router";
import type { AttentionOpen } from "./AttentionView";
import type { InitiativeDialogs } from "./InitiativesView";
import type { NavigationPreviewState } from "./NavigationPreview";
import type { WorkspaceScoped } from "./WorkspacesView";

/** The overview's five-second payload cache, which repository-app.js kept as portfolioCache. */
export interface PortfolioCacheEntry { key: string; at: number; data: unknown }

export interface PortfolioApp {
  /** Always authenticated: the views only render inside a signed-in session. */
  session: Session;
  /** The resolved view name, after aliases. */
  view: string;
  /** The current (canonical) hash params. */
  params: URLSearchParams;
  /** Was route(). */
  navigate: (view: string, values?: HrefValues) => void;
  toast: (message: string) => void;
  openModal: (request: ModalRequest) => void;
  closeModal: () => void;
  /** Bumped wherever repository-app.js called render() without a navigation. */
  reload: number;
  /** render(): refetch the current view in place. */
  reloadView: () => void;
  /** The `data-action="refresh"` handler: drop the caches, then render(). */
  refresh: () => void;
  /** A view finished rendering; App runs render()'s post-render steps. */
  rendered: (view: string) => void;
  /** A view's request failed; App runs render()'s catch block. */
  failed: (error: unknown) => void;
  preview: NavigationPreviewState;
  openAttention: AttentionOpen;
  dialogs: InitiativeDialogs;
  /** Was localForm(). */
  openLocalForm: () => void;
  portfolioCache: { current: PortfolioCacheEntry | null };
  /** Was the module-level `detail`, which the workspace sidebar resolves intents through. */
  setDetail: (intent: WorkspaceScoped | null) => void;
}

const AppContext = createContext<PortfolioApp | null>(null);
export const PortfolioAppProvider = AppContext.Provider;

export function usePortfolioApp(): PortfolioApp {
  const app = useContext(AppContext);
  if (!app) throw new Error("usePortfolioApp() needs a PortfolioAppProvider.");
  return app;
}

/** Was isAdmin(). */
export const isAdmin = (session: Session): boolean => session.principal?.role === "admin";
/** Was isWorkspaceAdmin(). */
export const isWorkspaceAdmin = (session: Session): boolean => isAdmin(session) && session.principal.projects.includes("*");
/** Was canManageInitiatives(). */
export const canManageInitiatives = (session: Session): boolean => ["admin", "reviewer"].includes(session.principal?.role);

/**
 * Loads one view's payload. `key` identifies the request (the view plus the
 * params it reads); the load re-runs when it, the app's reload counter or the
 * initiative revision changes. Returns null only until the first payload, so
 * a refresh or a filter change leaves the old content in place while it reads.
 */
export function useViewData<T>(view: string, key: string, load: () => Promise<T>): T | null {
  const app = usePortfolioApp();
  const [state, setState] = useState<{ data: T; stamp: number } | null>(null);
  const loader = useRef(load);
  loader.current = load;
  const { failed, rendered, reload, dialogs } = app;

  useEffect(() => {
    let live = true;
    loader.current().then(
      data => { if (live) setState({ data, stamp: Date.now() }); },
      (error: unknown) => { if (live) failed(error); },
    );
    return () => { live = false; };
  }, [key, reload, dialogs.revision, failed]);

  // render()'s steps after `#content` was replaced: focus restoration, the
  // remembered layout, lastRefresh. They run once the new content is committed.
  const stamp = state?.stamp;
  useEffect(() => { if (stamp !== undefined) rendered(view); }, [stamp, view, rendered]);

  return state ? state.data : null;
}

/** The first paint before any view has loaded, as the static index.html had it. */
export function Loading() {
  return <div className="loading">Loading your workspace…</div>;
}
