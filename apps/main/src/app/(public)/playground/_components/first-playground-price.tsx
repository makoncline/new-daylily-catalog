"use client";

import { createContext, useMemo, useState, type ReactNode } from "react";

type PriceObservation = {
  seenId: string | null;
  watch: (button: HTMLButtonElement, id: string) => void | (() => void);
};

export const FirstPrice = createContext<PriceObservation | null>(null);

export function FirstPlaygroundPrice({
  fresh,
  children,
}: {
  fresh: ReadonlySet<string> | null;
  children: ReactNode;
}) {
  const [seenId, setSeenId] = useState<string | null>(null);
  const seen = seenId && fresh?.has(seenId) ? seenId : null;

  const observation = useMemo<PriceObservation>(() => {
    const targets = new Map<Element, string>();
    let observer: IntersectionObserver | undefined;
    function watch(button: HTMLButtonElement, id: string) {
      if (
        seen ||
        !fresh?.has(id) ||
        typeof IntersectionObserver === "undefined"
      )
        return;
      observer ??= new IntersectionObserver(
        (entries) => {
          if (document.hidden) return;
          for (const entry of entries) {
            const listing = targets.get(entry.target);
            if (
              listing &&
              entry.target.isConnected &&
              entry.isIntersecting &&
              entry.intersectionRatio >= 0.5
            ) {
              observer?.disconnect();
              targets.clear();
              setSeenId(listing);
              break;
            }
          }
        },
        { threshold: 0.5 },
      );
      targets.set(button, id);
      observer.observe(button);
      return () => {
        targets.delete(button);
        observer?.unobserve(button);
      };
    }
    return { seenId: seen, watch };
  }, [fresh, seen]);

  return (
    <FirstPrice.Provider value={observation}>{children}</FirstPrice.Provider>
  );
}
