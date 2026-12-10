"use client";

import { useEffect, useRef, type ReactNode } from "react";

// The page's one large window (G-6, G-7): a native modal dialog, so the page behind is inert and Esc
// closes it. Focus starts on the heading (labelledBy, which callers give tabIndex -1), never on a
// button, so a stray Enter can't create documents or record an application. Mounted only while
// open. On close, focus goes back to where it was. A real browser lays a modal dialog out at 0×0
// inside a closed <details> while still making the page inert, so callers keep its section open.
export function BigWindow({
  labelledBy,
  onClose,
  children,
  dataAttribute
}: {
  labelledBy: string;
  onClose: () => void;
  children: ReactNode;
  // A data-* name for tests and styling hooks, e.g. "data-result-window".
  dataAttribute?: `data-${string}`;
}) {
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    const previous = element.ownerDocument.activeElement as HTMLElement | null;
    if (!element.open) {
      if (typeof element.showModal === "function") element.showModal();
      else element.setAttribute("open", "");
    }
    element.ownerDocument.getElementById(labelledBy)?.focus();
    return () => {
      if (typeof element.close === "function" && element.open) element.close();
      if (previous && previous.isConnected && typeof previous.focus === "function") previous.focus();
    };
    // The heading id comes from useId, so this runs once per mount.
  }, [labelledBy]);

  return (
    <dialog
      ref={dialog}
      className="big-window"
      aria-labelledby={labelledBy}
      aria-modal="true"
      {...(dataAttribute ? { [dataAttribute]: "" } : {})}
      onCancel={(event) => {
        // Esc: the page decides (it unmounts the window), so the dialog never closes on its own.
        event.preventDefault();
        onClose();
      }}
    >
      <div className="job-card big-window-body">{children}</div>
    </dialog>
  );
}
