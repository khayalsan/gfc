import { useCallback, useEffect, useRef, useState } from "react";
import { isTauri, invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { entries, migration, type Entry, type Contents } from "./library";
import { decode, type Document } from "./documents";

export function useProfileLibrary() {
  const [profiles, setProfiles] = useState<Entry[]>([]);
  const [previous, setPrevious] = useState(new Map<string, Document>());
  const [warnings, setWarnings] = useState<string[]>([]);
  const request = useRef(0);
  const refresh = useCallback(async () => {
    if (!isTauri()) return;
    const cycle = ++request.current;
    try {
      const old = await migration();
      const files = await entries();
      if (cycle === request.current) {
        setProfiles(files.list);
        setWarnings([...old.warnings, ...files.warnings]);
        setPrevious(old.previous);
      }
    } catch (e) {
      if (cycle === request.current) setWarnings([String(e)]);
    }
  }, []);
  useEffect(() => {
    void refresh();
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [refresh]);
  return { profiles, previous, warnings, refresh };
}

export function useDocumentOpens(
  busy: boolean,
  open: (doc: Document) => void,
  report: (error: string) => void,
) {
  const [queue, setQueue] = useState<Document[]>([]);
  const handler = useRef({ open, report });
  handler.current = { open, report };
  useEffect(() => {
    if (!isTauri()) return;
    let disposed = false,
      reading = false,
      pending = false;
    async function drain() {
      pending = true;
      if (reading) return;
      reading = true;
      try {
        while (pending && !disposed) {
          pending = false;
          for (;;) {
            let item;
            try {
              item = await invoke<{ ok: Contents } | { error: string } | null>(
                "next_document",
              );
            } catch (e) {
              handler.current.report(String(e));
              break;
            }
            if (!item) break;
            if ("error" in item) {
              handler.current.report(item.error);
              continue;
            }
            try {
              const doc = decode(item.ok.data);
              setQueue((current) => [...current, doc]);
            } catch (e) {
              handler.current.report(String(e));
            }
          }
        }
      } finally {
        reading = false;
      }
    }
    const subscription = listen("profile-open", drain);
    void subscription
      .then(() => {
        if (!disposed) void drain();
      })
      .catch((e) => handler.current.report(String(e)));
    return () => {
      disposed = true;
      void subscription.then((off) => off()).catch(() => {});
    };
  }, []);
  useEffect(() => {
    if (!busy && queue.length) {
      handler.current.open(queue[0]);
      setQueue((old) => old.slice(1));
    }
  }, [busy, queue]);
}
