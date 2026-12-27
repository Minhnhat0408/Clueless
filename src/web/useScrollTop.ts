import { useEffect } from "react";
import { useNavigationType } from "react-router";

/** A new page starts at the top. `keepOnBack`: Back leaves the reader where they were. */
export function useScrollTop(keepOnBack = false) {
  const back = useNavigationType() === "POP";
  useEffect(() => {
    if (!(keepOnBack && back)) window.scrollTo({ top: 0 });
    // on arrival only
  }, []);
}
