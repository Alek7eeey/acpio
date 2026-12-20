import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { AppDialog } from "./AppDialog";
import modal from "./Modal.module.css";
import { useT } from "../lib/i18n";
import {
  installNavGuard,
  releaseNavGuard,
  stayOnPage,
  type PendingNav,
} from "../lib/navGuard";

/**
 * Asks before unsaved edits are lost: another page, the chat or the browser's
 * Back button go through `navGuard`, while F5 and closing the tab raise the
 * browser's own `beforeunload` dialog.
 */
export function UnsavedChangesGuard({
  active,
  onDiscard,
}: {
  active: boolean;
  /** Drop the edits — the page is being left without a save. */
  onDiscard: () => void;
}) {
  const t = useT();
  const navigate = useNavigate();
  const [pending, setPending] = useState<PendingNav | null>(null);
  const discardRef = useRef(onDiscard);
  discardRef.current = onDiscard;

  useEffect(() => {
    if (!active) return;
    const release = installNavGuard(setPending);
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => {
      window.removeEventListener("beforeunload", onBeforeUnload);
      setPending(null);
      release();
    };
  }, [active]);

  if (!pending) return null;

  const stay = () => {
    setPending(null);
    stayOnPage(pending);
  };

  const leave = () => {
    const nav = pending;
    setPending(null);
    // Unhook first: the navigation below is the one just confirmed and must
    // not be caught by the guard again. The duplicate history entry is the one
    // standing here, so the new page replaces it.
    releaseNavGuard();
    discardRef.current();
    if (nav.kind === "url") navigate(nav.url, { replace: true });
    else window.history.back();
  };

  return (
    <AppDialog
      title={t("settings.unsavedTitle")}
      description={t("settings.unsavedHint")}
      onClose={stay}
      actions={
        <>
          <button type="button" className={modal.ghost} onClick={stay}>
            {t("settings.unsavedStay")}
          </button>
          <button type="button" className={modal.primary} onClick={leave}>
            {t("settings.unsavedLeave")}
          </button>
        </>
      }
    />
  );
}
