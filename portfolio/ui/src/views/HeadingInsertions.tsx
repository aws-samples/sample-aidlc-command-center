// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
// renderContext() in portfolio/web/workspace-navigation.js reached into the
// rendered page: it inserted the workspace section tabs after
// `#content .page-heading` and prepended "＋ Link initiative" into its
// `.heading-actions`. The views App ports itself render both in place, but the
// already-ported initiatives list, workspace detail and native space views do
// not, and they are not edited here. For those three this component places
// the same two components at the same two spots through portals.
//
// Each portal needs a host element, so the tabs sit inside a
// `display: contents` div and the button inside a `display: contents` span;
// neither has a class, id or box, so no stylesheet or script sees a
// difference. The hosts are re-placed whenever the page re-renders its
// heading, which is also how a page that renders its heading after its data
// loads gets them. No markup is parsed: the hosts are created with
// createElement and filled by React.
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { LinkInitiativeButton, WorkspaceSectionTabs } from "./WorkspaceNavigation";

function host<K extends "div" | "span">(tag: K): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  element.style.display = "contents";
  return element;
}

export function HeadingInsertions({ onLink, linkButton }: {
  onLink: (workspaceId: string) => void;
  /**
   * False where the page already carries its own "＋ Link initiative": the
   * old code skipped the button when the heading had a [data-link-initiative].
   */
  linkButton: boolean;
}) {
  const [hosts, setHosts] = useState<{ tabs: HTMLDivElement; actions: HTMLSpanElement } | null>(null);

  useEffect(() => {
    const content = document.getElementById("content");
    if (!content) return;
    const tabs = host("div"), actions = host("span");
    const place = () => {
      const heading = content.querySelector(".page-heading");
      if (!heading) { tabs.remove(); actions.remove(); return; }
      if (heading.nextSibling !== tabs) heading.after(tabs);
      const slot = heading.querySelector(".heading-actions");
      if (slot && slot.firstChild !== actions) slot.prepend(actions);
    };
    place();
    const observer = new MutationObserver(place);
    observer.observe(content, { childList: true, subtree: true });
    setHosts({ tabs, actions });
    return () => { observer.disconnect(); tabs.remove(); actions.remove(); };
  }, []);

  if (!hosts) return null;
  return (
    <>
      {createPortal(<WorkspaceSectionTabs />, hosts.tabs)}
      {linkButton ? createPortal(<LinkInitiativeButton onLink={onLink} />, hosts.actions) : null}
    </>
  );
}
