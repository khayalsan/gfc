import { invoke } from "@tauri-apps/api/core";
import {
  decode,
  forStorage,
  fromLegacy,
  limit,
  type Document,
} from "./documents";
import { readProfile, storageKey } from "./profiles";

export type Entry = { id: string; revision: string; doc: Document };
export type Contents = { data: string; revision: string };
export function filename(name: string): string {
  const slug =
    name
      .normalize("NFKC")
      .replace(/[^\p{L}\p{N} _-]+/gu, "-")
      .trim()
      .slice(0, 64) || "profile";
  return "GFC-" + slug + ".gfc";
}
export async function entries() {
  const ids = await invoke<string[]>("list_profiles");
  const list: Entry[] = [],
    warnings: string[] = [];
  for (const id of ids) {
    try {
      const { data, revision } = await invoke<Contents>(
        "read_library_profile",
        { id },
      );
      list.push({ id, revision, doc: decode(data) });
    } catch (e) {
      warnings.push(id + ": " + String(e));
    }
  }
  return { list, warnings };
}
export async function writeDocument(
  id: string,
  doc: Document,
  expected: string | null = null,
) {
  return invoke<string>("save_library_profile", {
    id,
    data: JSON.stringify(doc, null, 2) + "\n",
    expected,
  });
}
async function migrate() {
  const previous = new Map<string, Document>(),
    warnings: string[] = [];
  try {
    const source = localStorage.getItem(storageKey);
    if (!source) return { previous, warnings };
    const items: unknown = JSON.parse(source);
    if (!Array.isArray(items)) throw Error("Invalid previous library.");
    for (const [index, item] of items.entries()) {
      try {
        const bytes = new TextEncoder().encode(JSON.stringify(item));
        if (bytes.length > limit)
          throw Error("Previous profile exceeds 256 KiB.");
        const old = fromLegacy(readProfile(item));
        const digest = await crypto.subtle.digest("SHA-256", bytes);
        const id =
          "Legacy-" +
          Array.from(new Uint8Array(digest), (b) =>
            b.toString(16).padStart(2, "0"),
          ).join("") +
          ".gfc";
        const marker = "gfc.migrated." + id;
        if (localStorage.getItem(marker) === "verified") {
          previous.set(id, old);
          continue;
        }
        const safe = forStorage(old, "local");
        let data = JSON.stringify(safe, null, 2) + "\n";
        // A previous launch may have committed the file but not yet recorded verification.
        try {
          await writeDocument(id, safe);
        } catch (e) {
          const existing = await invoke<Contents>("read_library_profile", {
            id,
          }).catch(() => null);
          if (existing?.data !== data) {
            // An earlier app may have written its v2 migration copy just before it exited.
            // Accept only the exact bytes that version would have produced for this item.
            const prior = {
              ...safe,
              version: 2,
              mode: "controls",
              review: undefined,
            };
            const withConfig = JSON.stringify(prior, null, 2) + "\n";
            const withoutConfig =
              JSON.stringify(
                prior,
                (key, value) =>
                  key === "config" && typeof value === "boolean"
                    ? undefined
                    : value,
                2,
              ) + "\n";
            if (
              !existing ||
              ![withConfig, withoutConfig].includes(existing.data)
            )
              throw e;
            data = existing.data;
          }
        }
        const check = await invoke<Contents>("read_library_profile", { id });
        if (check.data !== data) throw Error("Migration read-back failed.");
        localStorage.setItem(marker, "verified");
        previous.set(id, old);
      } catch (e) {
        warnings.push("Previous profile " + (index + 1) + ": " + String(e));
      }
    }
  } catch (e) {
    warnings.push(String(e));
  }
  return { previous, warnings };
}
let startup: ReturnType<typeof migrate> | undefined;
export function migration() {
  return (startup ??= migrate());
}
