import React, { createContext, useCallback, useEffect, useMemo, useState } from "react";

type Ctx = {
  open: boolean;
  openPortal: () => void;
  closePortal: () => void;
  portalContainer: HTMLDivElement | null;
};

export const FilefeedContext = createContext<Ctx | null>(null);

/**
 * Lets a button anywhere below it open the FilefeedSheet next to it. Use one
 * provider per sheet: `openPortal` opens every sheet inside the same provider.
 */
export function FilefeedProvider(props: { children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const [portalContainer, setPortalContainer] = useState<HTMLDivElement | null>(null);

  useEffect(() => {
    const el = document.createElement("div");
    el.setAttribute("data-filefeed-portal", "true");
    document.body.appendChild(el);
    setPortalContainer(el);
    return () => {
      if (el.parentNode) el.parentNode.removeChild(el);
      setPortalContainer(null);
    };
  }, []);

  const openPortal = useCallback(() => {
    setOpen(true);
  }, []);

  const closePortal = useCallback(() => {
    setOpen(false);
  }, []);

  const value = useMemo<Ctx>(() => ({
    open,
    openPortal,
    closePortal,
    portalContainer,
  }), [open, openPortal, closePortal, portalContainer]);

  return (
    <FilefeedContext.Provider value={value}>
      {props.children}
    </FilefeedContext.Provider>
  );
}
