import { readForm, type Form } from "./fieldEdits.ts";
export type Profile = {
  version: 1;
  name: string;
  program: string;
  commands: string[];
  args: string[];
  form?: Form;
};
export const storageKey = "gfc.profiles.v1";

function words(value: unknown, limit: number): value is string[] {
  return (
    Array.isArray(value) &&
    value.length <= limit &&
    value.every((s) => typeof s === "string" && !s.includes("\0"))
  );
}

export function readProfile(value: unknown): Profile {
  if (!value || typeof value !== "object")
    throw Error("Expected a GFC profile.");
  const p = value as Partial<Profile>;
  if (
    p.version !== 1 ||
    typeof p.name !== "string" ||
    !p.name.trim() ||
    p.name.length > 80 ||
    typeof p.program !== "string" ||
    !p.program.trim() ||
    p.program.length > 4096 ||
    p.program.includes("\0") ||
    !words(p.commands, 8) ||
    !p.commands.every((s) => /^[a-zA-Z0-9_:][\w:.-]{0,127}$/.test(s)) ||
    !words(p.args, 256) ||
    new TextEncoder().encode(p.args.join("")).length > 65536
  ) {
    throw Error(
      "Invalid GFC profile. Check its version, name and argument list.",
    );
  }
  return {
    version: 1,
    name: p.name.trim(),
    program: p.program,
    commands: p.commands,
    args: p.args,
    ...(p.form === undefined ? {} : { form: readForm(p.form) }),
  };
}

export function loadProfiles(): Profile[] {
  const input = localStorage.getItem(storageKey);
  if (!input) return [];
  const data: unknown = JSON.parse(input);
  if (!Array.isArray(data))
    throw Error("Could not read the local profile library.");
  return data.map(readProfile);
}
