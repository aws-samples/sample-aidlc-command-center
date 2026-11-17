// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
// Replaces modal(title, description, body, footer) from the previous
// portfolio/web/repository-app.js, where `body` and `footer` were HTML strings
// assigned to #modal-content.innerHTML. Both are children now, so callers pass
// elements and nothing is parsed as markup.
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";

export type ModalRequest = {
  title: ReactNode;
  description?: ReactNode;
  body: ReactNode;
  footer?: ReactNode;
  /** Extra class on the <dialog>, e.g. "attention-dialog" or "learning-dialog". */
  variant?: string;
};

export function Modal({ request, onClose }: { request: ModalRequest | null; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (!request) {
      if (dialog.open) dialog.close();
      return;
    }
    if (dialog.open) return;
    dialog.showModal();
    // showModal() runs the native focusing steps, which pick the first
    // focusable descendant and so can land on the close button before
    // React's autoFocus is honoured. Place focus deliberately instead:
    // an explicitly marked control first, then the first real field, and
    // only then leave the browser's choice alone.
    const preferred = dialog.querySelector<HTMLElement>("[autofocus], [data-modal-autofocus]")
      ?? dialog.querySelector<HTMLElement>(".modal-body :is(input, select, textarea):not([disabled])");
    preferred?.focus();
  }, [request]);

  // The native dialog closes itself on Escape and on backdrop dismissal, so
  // mirror that back into state instead of letting the two drift apart.
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    const handle = () => onClose();
    dialog.addEventListener("close", handle);
    dialog.addEventListener("cancel", handle);
    return () => {
      dialog.removeEventListener("close", handle);
      dialog.removeEventListener("cancel", handle);
    };
  }, [onClose]);

  return (
    <dialog id="modal" ref={ref} aria-labelledby="modal-title" className={request?.variant ?? ""}>
      <div id="modal-content">
        {request ? (
          <>
            <div className="modal-head">
              <div>
                <h2 id="modal-title">{request.title}</h2>
                {request.description === undefined ? null : <p>{request.description}</p>}
              </div>
              <button type="button" onClick={onClose} aria-label="Close dialog">×</button>
            </div>
            <div className="modal-body">{request.body}</div>
            {request.footer === undefined ? null : <div className="modal-footer">{request.footer}</div>}
          </>
        ) : null}
      </div>
    </dialog>
  );
}

/** Owns the one dialog the app shows at a time, as the old module-level modal() did. */
export function useModal() {
  const [request, setRequest] = useState<ModalRequest | null>(null);
  const close = useCallback(() => setRequest(null), []);
  return { request, open: setRequest, close };
}
