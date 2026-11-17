// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
// Ported from portfolio/web/command-center-controls.js. That module built three
// bare elements (nav.cc-view-switch, div.cc-global-search, div.cc-theme-switch),
// filled each one by assigning a built-up HTML string into it, spliced them
// into the live header with after()/insertBefore(), and then kept them in step
// by hand — reparsing the results markup on every keystroke and toggling
// aria-expanded, aria-activedescendant, aria-checked and tabIndex attribute by
// attribute. Those five markup assignments are what the scan flagged. Here
// each widget is a component, the combobox state (open, hits, selected) is
// useState, and the parent places the three pieces in the header slots the old
// insertion calls targeted.
//
// The esc() helper is gone: JSX interpolation produces text nodes, so escaping
// is React's job and doing it by hand would double-encode.
//
// update(session) and reset() from the old return value are now the `session`
// prop: a null or unauthenticated session is the old reset().
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Session } from "../api";
import { href, useHash } from "../router";

export type Theme = "light" | "dark" | "auto";

const themes: Theme[] = ["light", "dark", "auto"];
const isTheme = (value: string | null): value is Theme => themes.includes(value as Theme);

/** Where the chosen theme is remembered, as in the previous module. */
export const THEME_KEY = "aidlc.portfolio.theme";

const media = typeof matchMedia === "function" ? matchMedia("(prefers-color-scheme: dark)") : null;

const storage = {
  read(key: string): string | null {
    try { return sessionStorage.getItem(key); } catch { return null; }
  },
  write(key: string, value: string): void {
    try { sessionStorage.setItem(key, value); } catch {}
  },
};

/** A hand-off hash is only honoured if it looks like an Engineering route. */
const validReturn = (value: string | null): value is string =>
  !!value?.startsWith("#/") && value.length <= 4096;

const returnKey = (engineeringUrl: string): string | null => {
  try { return `cc.engineering.return:${new URL(engineeringUrl).origin}`; } catch { return null; }
};

const readSavedTheme = (): Theme => {
  try { const saved = localStorage.getItem(THEME_KEY); return isTheme(saved) ? saved : "auto"; } catch { return "auto"; }
};

const readIncomingTheme = (): Theme | null => {
  const incoming = new URL(location.href).searchParams.get("cc_theme");
  return isTheme(incoming) ? incoming : null;
};

const saveTheme = (theme: Theme): void => {
  try { localStorage.setItem(THEME_KEY, theme); } catch {}
};

const ICONS: Record<"engineering" | "portfolio", string> = {
  engineering: "m8 6-5 6 5 6m8-12 5 6-5 6m-3-15-2 18",
  portfolio: "M3 3h6v6H3zm12 0h6v6h-6zM3 15h6v6H3zm12 0h6v6h-6z",
};

/** Replaces the icon() HTML-string helper. */
function Icon({ area }: { area: keyof typeof ICONS }) {
  return <svg viewBox="0 0 24 24" aria-hidden="true"><path d={ICONS[area]} /></svg>;
}

export interface ViewSwitchProps {
  /** Absent while the session carries no Engineering link, as before. */
  engineeringHref?: string;
  /** Where the current view's own entry points; the live hash, when there is one. */
  portfolioHref: string;
  hidden?: boolean;
}

/** The two-app view switcher, previously the `switcher` markup string. */
export function ViewSwitch({ engineeringHref, portfolioHref, hidden }: ViewSwitchProps) {
  return (
    <nav className="cc-view-switch" aria-label="Application view" hidden={hidden}>
      <a
        data-engineering-link=""
        hidden={!engineeringHref}
        href={engineeringHref}
        title={engineeringHref ? "Engineering · live local workspaces" : undefined}
      >
        <Icon area="engineering" />Engineering
      </a>
      {/* Clicking the active view keeps the current page and filters. */}
      <a href={portfolioHref} aria-current="page"><Icon area="portfolio" />Portfolio</a>
    </nav>
  );
}

/** One row of the /api/leadership/intents search payload. */
export interface SearchHit {
  intentId: string;
  title?: string;
  intent?: string;
  workspace?: string;
  repositoryName?: string;
  stage?: string | null;
}

export interface IntentSearchResult { intents: SearchHit[] }

/** The injected fetch wrapper; api() from ../api satisfies this. */
export type IntentSearchApi = (path: string, options?: RequestInit) => Promise<IntentSearchResult>;

export interface GlobalSearchProps {
  api: IntentSearchApi;
  /**
   * Identity of the signed-in principal. An empty string hides the box, and a
   * change to it clears the field and the hits, as update(session) did.
   */
  principalKey: string;
  /** Opening the search closed the header menus; the parent owns those now. */
  onCloseMenus?: () => void;
  onSelect?: (hit: SearchHit) => void;
}

const HIT_LIMIT = 8;
const DEBOUNCE_MS = 150;

const goToIntent = (hit: SearchHit): void => { location.hash = href("intent", { id: hit.intentId }); };

/** The second line of a hit: its workspace, repository and stage, de-duplicated. */
const hitContext = (hit: SearchHit): string =>
  [...new Set([hit.workspace, hit.repositoryName, hit.stage].filter((value): value is string => Boolean(value)))].join(" · ");

/**
 * The global search combobox, previously the `search` markup string plus the
 * two renderHits() writes. Keyboard behaviour, the debounce and the
 * stale-response guards are unchanged.
 */
export function GlobalSearch({ api, principalKey, onCloseMenus, onSelect = goToIntent }: GlobalSearchProps) {
  const enabled = principalKey !== "";
  const [value, setValue] = useState("");
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [selected, setSelected] = useState(0);
  const [message, setMessage] = useState<string | null>(null);
  const [open, setOpen] = useState(false);

  const box = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  // Mirrors of the old closure variables, for the paths that run after the
  // render that scheduled them: the debounce timer and the awaited response.
  const isOpen = useRef(false);
  const queryText = useRef("");
  const requestId = useRef(0);
  const inFlight = useRef<AbortController | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const changeOpen = useCallback((next: boolean) => {
    isOpen.current = next;
    setOpen(next);
  }, []);

  const closeSearch = useCallback(() => {
    changeOpen(false);
    requestId.current++;
    inFlight.current?.abort();
    clearTimeout(timer.current);
  }, [changeOpen]);

  const runQuery = useCallback(async (text: string) => {
    if (!isOpen.current || !enabled) return;
    const version = ++requestId.current;
    inFlight.current?.abort();
    const controller = new AbortController();
    inFlight.current = controller;
    setHits([]);
    setSelected(0);
    setMessage("Searching…");
    try {
      // Uses the same authorization and matching rules as the Intents table.
      const data = await api(`/api/leadership/intents?${new URLSearchParams({ q: text.trim() })}`, { signal: controller.signal });
      if (version !== requestId.current || !isOpen.current) return;
      const found = data.intents.slice(0, HIT_LIMIT);
      setHits(found);
      setMessage(found.length ? null : "No matching intents, stages or workspaces.");
    } catch (error) {
      const name = error instanceof Error ? error.name : "";
      if (version === requestId.current && isOpen.current && name !== "AbortError") {
        setMessage("Search is unavailable. Try again.");
      }
    }
  }, [api, enabled]);

  const openSearch = useCallback(() => {
    if (!enabled) return;
    changeOpen(true);
    onCloseMenus?.();
    clearTimeout(timer.current);
    void runQuery(queryText.current);
  }, [changeOpen, enabled, onCloseMenus, runQuery]);

  const clearField = useCallback(() => {
    queryText.current = "";
    setValue("");
  }, []);

  const go = (index: number) => {
    const hit = hits[index];
    if (!hit || !open) return;
    closeSearch();
    clearField();
    field.current?.blur();
    onSelect(hit);
  };

  // renderHits() scrolled the newly selected option into view. The option
  // elements already exist, so addressing one by index works before React has
  // re-rendered the aria-selected flags.
  const scrollOptionIntoView = (index: number) => {
    list.current?.querySelector<HTMLElement>(`[data-search-hit="${index}"]`)?.scrollIntoView({ block: "nearest" });
  };

  // A new principal gets an empty search, as update(session) did.
  useEffect(() => {
    closeSearch();
    setHits([]);
    setMessage(null);
    clearField();
  }, [principalKey, closeSearch, clearField]);

  useEffect(() => {
    const dismiss = (event: PointerEvent) => {
      if (!box.current?.contains(event.target as Node)) closeSearch();
    };
    document.addEventListener("pointerdown", dismiss);
    return () => document.removeEventListener("pointerdown", dismiss);
  }, [closeSearch]);

  useEffect(() => {
    const shortcut = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k" && enabled && !document.querySelector("dialog[open]")) {
        event.preventDefault();
        field.current?.focus();
        field.current?.select();
        if (!isOpen.current) openSearch();
      }
    };
    document.addEventListener("keydown", shortcut);
    return () => document.removeEventListener("keydown", shortcut);
  }, [enabled, openSearch]);

  useEffect(() => {
    const close = () => closeSearch();
    addEventListener("hashchange", close);
    return () => removeEventListener("hashchange", close);
  }, [closeSearch]);

  // The old module lived for the page's lifetime; a component has to stop its
  // own timer and request when it goes away.
  useEffect(() => () => {
    clearTimeout(timer.current);
    inFlight.current?.abort();
  }, []);

  const shortcutHint = `${navigator.platform?.includes("Mac") ? "⌘" : "Ctrl+"}K`;
  const activeDescendant = open && !message && hits.length ? `cc-hit-${selected}` : undefined;

  return (
    <div className="cc-global-search" hidden={!enabled} ref={box}>
      <span aria-hidden="true">⌕</span>
      <input
        id="cc-search-input"
        ref={field}
        type="search"
        role="combobox"
        aria-label="Search intents, stages and workspaces"
        aria-autocomplete="list"
        aria-controls="cc-search-results"
        aria-expanded={open}
        aria-activedescendant={activeDescendant}
        autoComplete="off"
        maxLength={200}
        placeholder="Search intents, stages, workspaces…"
        value={value}
        onFocus={openSearch}
        onChange={event => {
          const next = event.target.value;
          queryText.current = next;
          setValue(next);
          changeOpen(true);
          requestId.current++;
          inFlight.current?.abort();
          clearTimeout(timer.current);
          setHits([]);
          setMessage("Searching…");
          timer.current = setTimeout(() => { void runQuery(next); }, DEBOUNCE_MS);
        }}
        onKeyDown={event => {
          if (["ArrowDown", "ArrowUp"].includes(event.key)) {
            event.preventDefault();
            if (!open) { openSearch(); return; }
            const next = Math.max(0, Math.min(hits.length - 1, selected + (event.key === "ArrowDown" ? 1 : -1)));
            setSelected(next);
            if (hits.length) scrollOptionIntoView(next);
          } else if (event.key === "Enter") {
            event.preventDefault();
            go(selected);
          } else if (event.key === "Escape") {
            event.preventDefault();
            closeSearch();
            field.current?.blur();
          } else if (event.key === "Tab") {
            closeSearch();
          }
        }}
      />
      <kbd aria-hidden="true">{shortcutHint}</kbd>
      <div id="cc-search-results" className="cc-global-results" role="listbox" aria-label="Matching intents" hidden={!open} ref={list}>
        {message === null ? hits.map((hit, index) => (
          <div
            key={index}
            id={`cc-hit-${index}`}
            className={`cc-global-hit${index === selected ? " sel" : ""}`}
            role="option"
            aria-selected={index === selected}
            data-search-hit={index}
            onMouseDown={event => { event.preventDefault(); go(index); }}
            onMouseMove={() => { if (index !== selected) setSelected(index); }}
          >
            <b>{hit.title || hit.intent}</b><div>{hitContext(hit)}</div>
          </div>
        )) : <div className="cc-search-message" role="status">{message}</div>}
      </div>
    </div>
  );
}

export interface ThemeSwitchProps {
  value: Theme;
  onChange: (next: Theme) => void;
}

const THEME_OPTIONS: Array<[Theme, string, string]> = [
  ["light", "☀", "Light"],
  ["dark", "☾", "Dark"],
  ["auto", "Auto", "Follow OS"],
];

/** The theme radiogroup, previously the `themeSwitch` markup string. */
export function ThemeSwitch({ value, onChange }: ThemeSwitchProps) {
  const group = useRef<HTMLDivElement>(null);
  return (
    <div
      className="cc-theme-switch"
      role="radiogroup"
      aria-label="Theme"
      ref={group}
      onKeyDown={event => {
        if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)) return;
        event.preventDefault();
        const offset = ["ArrowLeft", "ArrowUp"].includes(event.key) ? -1 : 1;
        const next = event.key === "Home" ? themes[0]
          : event.key === "End" ? themes[2]
            : themes[(themes.indexOf(value) + offset + themes.length) % themes.length];
        onChange(next);
        group.current?.querySelector<HTMLButtonElement>(`[data-theme-choice="${next}"]`)?.focus();
      }}
    >
      {THEME_OPTIONS.map(([choice, glyph, title]) => (
        <button
          key={choice}
          type="button"
          role="radio"
          data-theme-choice={choice}
          aria-label={title}
          title={title}
          aria-checked={value === choice}
          className={value === choice ? "on" : ""}
          tabIndex={value === choice ? 0 : -1}
          onClick={() => onChange(choice)}
        >{glyph}</button>
      ))}
    </div>
  );
}

export interface CommandCenterState {
  theme: Theme;
  /** Picks a theme and remembers it, as the click and key handlers did. */
  chooseTheme: (next: Theme) => void;
  /** The Engineering hand-off URL, or undefined while there is no link. */
  engineeringHref?: string;
  portfolioHref: string;
  principalKey: string;
}

/**
 * The shared chrome state: the theme, and the Engineering hand-off that
 * updateLink() used to recompute by hand on every theme change and hashchange.
 * Exported so a parent can place the three widgets in separate header slots and
 * still drive them from one state.
 */
export function useCommandCenterControls(session: Session | null): CommandCenterState {
  const { hash } = useHash();
  const [theme, setTheme] = useState<Theme>(() => readIncomingTheme() ?? readSavedTheme());
  const [systemDark, setSystemDark] = useState(() => media?.matches ?? false);
  const [returnHash, setReturnHash] = useState<string | null>(null);
  const received = useRef<string | null>(null);
  const handled = useRef(false);

  const principalKey = session?.authenticated ? JSON.stringify(session.principal) : "";
  const engineeringUrl = session?.links?.engineering ?? "";

  // Read the hand-off once, then take the parameters out of the address bar.
  useEffect(() => {
    if (handled.current) return;
    handled.current = true;
    const incoming = new URL(location.href);
    const incomingTheme = incoming.searchParams.get("cc_theme");
    const incomingReturn = incoming.searchParams.get("cc_return");
    if (validReturn(incomingReturn)) received.current = incomingReturn;
    if (incoming.searchParams.has("cc_theme") || incoming.searchParams.has("cc_return")) {
      incoming.searchParams.delete("cc_theme");
      incoming.searchParams.delete("cc_return");
      history.replaceState(null, "", incoming);
    }
    // applyTheme(themes.includes(incomingTheme)) persisted a theme that arrived
    // in the URL, so a reload keeps it.
    if (isTheme(incomingTheme)) saveTheme(incomingTheme);
  }, []);

  const chooseTheme = useCallback((next: Theme) => {
    setTheme(next);
    saveTheme(next);
  }, []);

  useEffect(() => {
    const effective = theme === "auto" ? (systemDark ? "dark" : "light") : theme;
    document.documentElement.dataset.theme = effective;
    document.documentElement.style.colorScheme = effective;
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", effective === "dark" ? "#161920" : "#ffffff");
  }, [theme, systemDark]);

  useEffect(() => {
    if (!media) return;
    const sync = () => setSystemDark(media.matches);
    media.addEventListener("change", sync);
    return () => media.removeEventListener("change", sync);
  }, []);

  // Another tab changing the theme still moves this one.
  useEffect(() => {
    const sync = (event: StorageEvent) => {
      if (event.key === THEME_KEY && isTheme(event.newValue)) setTheme(event.newValue);
    };
    addEventListener("storage", sync);
    return () => removeEventListener("storage", sync);
  }, []);

  // updateLink() wrote a received return hash into sessionStorage the first
  // time it saw an Engineering origin and then read it back; this holds
  // whichever of the two is current for that origin.
  useEffect(() => {
    const key = engineeringUrl ? returnKey(engineeringUrl) : null;
    if (!key) return;
    if (received.current) {
      storage.write(key, received.current);
      received.current = null;
    }
    const remembered = storage.read(key);
    setReturnHash(validReturn(remembered) ? remembered : null);
  }, [engineeringUrl]);

  const engineeringHref = useMemo(() => {
    if (!engineeringUrl) return undefined;
    let target: URL;
    // A malformed link used to throw out of updateLink(); in render it would
    // take the whole app down, so the switcher just keeps the link hidden.
    try { target = new URL(engineeringUrl); } catch { return undefined; }
    if (returnHash) target.hash = returnHash;
    target.searchParams.set("cc_theme", theme);
    target.searchParams.set("cc_return", hash || "#view=portfolio");
    return target.href;
  }, [engineeringUrl, returnHash, theme, hash]);

  return { theme, chooseTheme, engineeringHref, portfolioHref: hash || href("portfolio"), principalKey };
}

export interface CommandCenterControlsProps {
  api: IntentSearchApi;
  /** null or unauthenticated is the old reset(). */
  session: Session | null;
  onCloseMenus?: () => void;
  onSelect?: (hit: SearchHit) => void;
}

/**
 * The three chrome widgets together, in the order the old module spliced them
 * into the header: the switcher after .brand, the search before the tools, and
 * the theme switch inside them. A parent that needs them in separate slots can
 * render the pieces itself and share useCommandCenterControls().
 */
export function CommandCenterControls({ api, session, onCloseMenus, onSelect }: CommandCenterControlsProps) {
  const { theme, chooseTheme, engineeringHref, portfolioHref, principalKey } = useCommandCenterControls(session);
  return (
    <>
      <ViewSwitch engineeringHref={engineeringHref} portfolioHref={portfolioHref} hidden={!principalKey} />
      <GlobalSearch api={api} principalKey={principalKey} onCloseMenus={onCloseMenus} onSelect={onSelect} />
      <ThemeSwitch value={theme} onChange={chooseTheme} />
    </>
  );
}
