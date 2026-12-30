"use client";

import React, { createContext, useContext, useEffect, useInsertionEffect, useMemo, useState } from "react";
import { MantineProvider, createTheme } from "@mantine/core";
import type { MantineColorSchemeManager } from "@mantine/core";
import css from "virtual:filefeed-styles";

type ColorScheme = "light" | "dark";

const ActiveScheme = createContext<ColorScheme | null>(null);

function useInjectedStyles() {
  useInsertionEffect(() => {
    if (document.querySelector("style[data-filefeed-styles]")) return;
    const el = document.createElement("style");
    el.setAttribute("data-filefeed-styles", "");
    el.textContent = css;
    // First in <head>, so a stylesheet of the host page can override the tokens.
    document.head.insertBefore(el, document.head.firstChild);
  }, []);
}

/** Keeps the color scheme out of the host page's localStorage. */
const isolatedSchemeManager: MantineColorSchemeManager = {
  get: (fallback) => fallback,
  set: () => {},
  subscribe: () => {},
  unsubscribe: () => {},
  clear: () => {},
};

/**
 * Mantine, confined to one element. Variables, the color scheme attribute and
 * portals (dropdowns, tooltips, dialogs) all stay inside .filefeed-root, so a
 * host that uses Mantine itself, in any version, is not affected.
 */
export function Providers({
  children,
  colorScheme = "light",
  popups = "body",
}: {
  children: React.ReactNode;
  colorScheme?: ColorScheme;
  /**
   * Where dropdowns are attached. "body" keeps them from being cut off by a
   * host container with hidden overflow. "inside" keeps them within the modal,
   * which screen readers and focus handling need.
   */
  popups?: "body" | "inside";
}) {
  const active = useContext(ActiveScheme);
  useInjectedStyles();
  if (active !== null) return <>{children}</>;
  return (
    <IsolatedMantine colorScheme={colorScheme} popups={popups}>
      {children}
    </IsolatedMantine>
  );
}

function IsolatedMantine({
  children,
  colorScheme,
  popups,
}: {
  children: React.ReactNode;
  colorScheme: ColorScheme;
  popups: "body" | "inside";
}) {
  const [root, setRoot] = useState<HTMLDivElement | null>(null);
  const [portalTarget, setPortalTarget] = useState<HTMLDivElement | null>(null);

  useEffect(() => {
    if (popups !== "body") return;
    const el = document.createElement("div");
    el.className = "filefeed-root";
    el.setAttribute("data-filefeed-popups", "");
    el.setAttribute("data-mantine-color-scheme", colorScheme);
    document.body.appendChild(el);
    setPortalTarget(el);
    return () => el.remove();
  }, [popups, colorScheme]);

  const theme = useMemo(
    () =>
      createTheme({
        fontFamily: "inherit",
        components: { Portal: { defaultProps: portalTarget ? { target: portalTarget } : {} } },
      }),
    [portalTarget]
  );

  return (
    <ActiveScheme.Provider value={colorScheme}>
      <div ref={setRoot} className="filefeed-root" data-mantine-color-scheme={colorScheme}>
        <MantineProvider
          theme={theme}
          forceColorScheme={colorScheme}
          colorSchemeManager={isolatedSchemeManager}
          cssVariablesSelector=".filefeed-root"
          deduplicateCssVariables={false}
          getRootElement={() => root ?? undefined}
          withGlobalClasses={false}
        >
          {children}
        </MantineProvider>
        {popups === "inside" && <div ref={setPortalTarget} data-filefeed-popups="" />}
      </div>
    </ActiveScheme.Provider>
  );
}
