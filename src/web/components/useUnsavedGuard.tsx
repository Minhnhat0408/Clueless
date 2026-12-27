import { useRef } from "react";
import { useBlocker } from "react-router";
import { ConfirmSheet, type Confirm } from "./ConfirmSheet";

/** Unsaved edits are not thrown away by a link or Back: ask first. Render what it returns. */
export function useUnsavedGuard(dirty: boolean, text: string) {
  const blocker = useBlocker(({ currentLocation, nextLocation }) => dirty && currentLocation.pathname !== nextLocation.pathname);
  const proceeding = useRef(false);
  const confirm: Confirm | null =
    blocker.state === "blocked"
      ? {
          title: "Leave without saving?",
          text,
          action: "Discard changes",
          cancel: "Stay here",
          run: async () => {
            proceeding.current = true;
            blocker.proceed();
          },
        }
      : null;
  return (
    <ConfirmSheet
      confirm={confirm}
      onClose={() => {
        if (!proceeding.current && blocker.state === "blocked") blocker.reset();
      }}
    />
  );
}
