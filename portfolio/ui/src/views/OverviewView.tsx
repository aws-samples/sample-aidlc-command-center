// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
// Portfolio home, ported from overview() in portfolio/web/repository-app.js.
// The body is PortfolioViews; this file owns what overview() itself did: build
// the /api/leadership query from the selection, read every page of it (four
// at a time) so the visual groupings see the whole portfolio, keep the result
// for five seconds in the shared portfolio cache, and draw the heading with
// the export link and the connect button.
//
// attentionCard() and coverageCard(), which repository-app.js also defined,
// are not ported: nothing called them.
import { api } from "../api";
import { PageHeading } from "../chrome/Primitives";
import { usePortfolioApp, useViewData, Loading } from "./AppContext";
import { PortfolioViews, portfolioHref, portfolioState, type PortfolioChanges, type PortfolioSource } from "./PortfolioViews";
import { ConnectButton, DatasetNote } from "./RepositoryShared";

/** GET /api/leadership with the paging fields overview() read. */
export interface OverviewPayload extends PortfolioSource {
  limit: number;
  summary: PortfolioSource["summary"] & { matchingIntents: number };
}

/** The /api/leadership query overview() built from the selection. */
export function overviewQuery(params: URLSearchParams): URLSearchParams {
  const selection = portfolioState(params), query = new URLSearchParams();
  if (selection.repository) query.set("repository", selection.repository);
  if (selection.initiative) query.set("initiative", selection.initiative);
  if (selection.space) query.set("space", selection.space);
  if (selection.workspace) query.set("workspace", selection.workspace);
  if (selection.tokenPeriod !== "all") {
    query.set("tokenPeriod", selection.tokenPeriod);
    if (selection.tokenPeriod === "custom") { query.set("tokenFrom", selection.tokenFrom); query.set("tokenTo", selection.tokenTo); }
  }
  return query;
}

/** The token panel's update() pushed history without a hashchange; the filters route()d. */
const tokenOnly = (changes: PortfolioChanges): boolean =>
  Object.keys(changes).length > 0 && Object.keys(changes).every(key => key.startsWith("token"));

export function OverviewContent({ data }: { data: OverviewPayload }) {
  const { params, openModal, closeModal, reloadView } = usePortfolioApp();
  const selection = portfolioState(params);
  const exportQuery = overviewQuery(params);
  if (selection.q) exportQuery.set("q", selection.q);
  if (selection.focus === "attention") exportQuery.set("attention", "true");

  const onUpdate = (changes: PortfolioChanges) => {
    const next = portfolioHref(params, changes);
    if (tokenOnly(changes)) {
      // history.pushState() then render(): no hashchange, so no scroll to top.
      history.pushState(null, "", next);
      dispatchEvent(new PopStateEvent("popstate"));
    } else if (location.hash === next) {
      reloadView();
    } else {
      location.hash = next;
    }
  };

  return (
    <>
      <PageHeading
        title="Portfolio home"
        description="Delivery progress across your workspaces."
        actions={<><a className="secondary" href={`/api/leadership/export.csv?${exportQuery}`}>↓ Export portfolio</a><ConnectButton /></>}
      />
      <DatasetNote data={data} />
      <PortfolioViews source={data} params={params} onUpdate={onUpdate} onOpenModal={openModal} onCloseModal={closeModal} />
    </>
  );
}

export function OverviewView() {
  const { session, params, portfolioCache } = usePortfolioApp();
  const query = overviewQuery(params);

  const data = useViewData<OverviewPayload>("portfolio", params.toString(), async () => {
    const key = JSON.stringify([session.principal, query.toString()]);
    const cached = portfolioCache.current;
    if (cached?.key === key && Date.now() - cached.at < 5000) return cached.data as OverviewPayload;
    const first = await api<OverviewPayload>("/api/leadership?" + query);
    // Visual groupings include every page of the selected portfolio.
    const pages = Math.ceil(first.summary.matchingIntents / first.limit);
    for (let page = 2; page <= pages; page += 4) {
      const batch = await Promise.all(Array.from({ length: Math.min(4, pages - page + 1) }, (_, offset) => {
        const pageQuery = new URLSearchParams(query); pageQuery.set("page", String(page + offset));
        return api<OverviewPayload>("/api/leadership?" + pageQuery);
      }));
      first.intents.push(...batch.flatMap(received => received.intents));
    }
    first.intents = [...new Map(first.intents.map(i => [i.intentId || i.id, i])).values()];
    portfolioCache.current = { key, at: Date.now(), data: first };
    return first;
  });

  return data ? <OverviewContent data={data} /> : <Loading />;
}
