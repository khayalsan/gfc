export type Field = {
  key: string;
  name: string;
  description: string;
  kind: "flag" | "value" | "position";
  hint: string;
  choices: string[];
  attached: boolean;
  file?: boolean;
  config?: boolean;
  optional?: boolean;
  secret?: boolean;
};

export type Schema = { fields: Field[]; commands: string[] };
export type Values = Record<string, string>;

function choices(text: string): string[] {
  const match =
    text.match(/\{([^{}\s]+,[^{}]+)\}/) ??
    text.match(/\[([\w.-]+(?:\|[\w.-]+)+)\]/) ??
    text.match(/\[possible values?:\s*([^\]]+)\]/i);
  return match
    ? match[1]
        .split(/[,|]/)
        .map((s) => s.trim())
        .filter(Boolean)
    : [];
}

function option(signature: string, description: string): Field | undefined {
  // Prefer the long spelling when a help row advertises aliases.
  const aliases = [...signature.matchAll(/(?:^|,\s*|\s+)(--?[\w?][\w.-]*)/g)];
  const primary =
    aliases.find((match) => match[1].startsWith("--")) ?? aliases[0];
  if (!primary) return;
  const key = primary[1];
  const tail = signature.slice(primary.index! + primary[0].length);
  const argument = tail.match(
    /^(\[?=|\s+)(<[^>]+>|\{[^}]+\}|\[[^\]]+\]|[^,\s\]]+)/,
  );
  const value = argument?.[2].startsWith("-") ? undefined : argument;
  const hint = value?.[2].replace(/^[<[]|[>\]]$/g, "") ?? "";
  return {
    key,
    name: key,
    kind: value ? "value" : "flag",
    hint,
    description,
    choices: choices(signature + " " + description),
    attached: Boolean(value?.[1].includes("=")),
    file: Boolean(value && isPath(key, hint)),
  };
}

export function configField(f: Field): boolean {
  return (
    !!f.file &&
    !f.secret &&
    (f.config ??
      [f.name, f.hint].some((s) =>
        /^(?:--?)?(?:config|configuration)(?:[-_]?(?:file|path))?$/i.test(s),
      ))
  );
}
function isPath(name: string, hint: string): boolean {
  return /(?:^|[-_ ])(?:config|file|path|filename|input|source)(?:$|[-_ ])/i.test(
    name + " " + hint,
  );
}

function position(name: string, description: string): Field {
  return {
    key: "pos:" + name,
    name,
    description,
    kind: "position",
    hint: name,
    choices: choices(name + " " + description),
    attached: false,
    file: isPath(name, ""),
  };
}

export function parseHelp(raw: string): Schema {
  const lines = raw.replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, "").split(/\r?\n/);
  const fields = new Map<string, Field>();
  const commands = new Set<string>();
  const documented = new Set<string>();
  const spellings = new Map<string, string>();
  let section = "",
    usage = "",
    previous: Field | undefined;
  for (const line of lines) {
    const trimmed = line.trim();
    if (!usage && /^usage:\s*\S/i.test(trimmed))
      usage = trimmed.replace(/^usage:\s*/i, "");
    if (
      /^[\w -]+:\s*$/.test(trimmed) ||
      /^these are common git commands/i.test(trimmed)
    ) {
      section = trimmed.toLowerCase();
      previous = undefined;
      continue;
    }
    if (!trimmed) {
      previous = undefined;
      continue;
    }
    const [signature, ...rest] = trimmed
      .replace(/,\s+(?=-{1,2}\w)/g, ", ")
      .split(/\s{2,}|\t+/);
    const description = rest.join(" ");
    if (signature.startsWith("-") && fields.size < 512) {
      for (const alias of signature.matchAll(
        /(?:^|,\s*|\s+)(--?[\w?][\w.-]*)/g,
      ))
        documented.add(alias[1]);
      const parsed = option(signature, description);
      if (parsed && !fields.has(parsed.key)) {
        fields.set(parsed.key, parsed);
        for (const a of signature.matchAll(/(?:^|,\s*|\s+)(--?[\w?][\w.-]*)/g))
          spellings.set(a[1], parsed.key);
        previous = parsed;
      }
      continue;
    }
    if (
      /commands|subcommands/.test(section) &&
      /^\s+[a-z][\w:.-]*\s{2,}\S/.test(line) &&
      commands.size < 256
    ) {
      commands.add(signature);
      continue;
    }
    if (
      /^(positional arguments|arguments):/.test(section) &&
      /^\s{1,4}\S/.test(line) &&
      fields.size < 512
    ) {
      if (/^\{[\w,.-]+\}$/.test(signature)) {
        // argparse lists each subparser immediately below its choice group.
        const names = signature.slice(1, -1).split(",");
        const subparsers = names.some((name) =>
          lines.some((row) => row.trimStart().startsWith(name + "  ")),
        );
        if (subparsers) {
          names.forEach((name) => commands.add(name));
          section = "commands";
          continue;
        }
      }
      const name = signature.replace(/^[<[\s]+|[>\]\s.]+$/g, "");
      if (/^[\w{][\w{},.-]*$/.test(name)) {
        const field = position(name, description);
        fields.set(field.key, field);
        previous = field;
        continue;
      }
    }
    if (
      previous &&
      /^\s{5,}\S/.test(line) &&
      previous.description.length < 1200
    ) {
      previous.description = (previous.description + " " + trimmed).trim();
      if (!previous.choices.length) previous.choices = choices(trimmed);
    } else {
      previous = undefined;
    }
  }
  // Some tools document options only in the synopsis. Favor detailed option rows.
  const operands = usage.replace(
    /\[(--?[\w.-]+)(?:([= ]+)(<[^>]+>|\{[^}]+\}|[A-Z][A-Z0-9_-]*))?\]/g,
    (_all, name: string, separator?: string, hint?: string) => {
      const parsed = option(name + (separator ?? "") + (hint ?? ""), "");
      if (
        parsed &&
        fields.size < 512 &&
        !fields.has(parsed.key) &&
        !documented.has(name)
      )
        fields.set(parsed.key, parsed);
      return "";
    },
  );
  if (
    !commands.size &&
    ![...fields.values()].some((f) => f.kind === "position")
  ) {
    // The synopsis can identify operands on tools without an Arguments section.
    for (const token of operands.split(/\s+/).slice(1)) {
      const part = token.match(
        /^(?:<([\w-]+)>|\[([\w-]+)\]|([A-Z][A-Z0-9_-]*))(?:\.{3})?$/,
      );
      const name = part && (part[1] || part[2] || part[3]);
      if (name && !/^(options?|flags?|commands?|subcommands?)$/i.test(name)) {
        const field = position(name, "");
        fields.set(field.key, field);
      }
    }
  }
  // A bracket around an option or operand in the synopsis supplies positive evidence.
  for (const match of usage.matchAll(/\[([^\[\]]+)\]/g)) {
    const token = match[1].split(/[=\s]/)[0];
    const key = token.startsWith("-")
      ? (spellings.get(token) ?? token)
      : "pos:" + token.replace(/\.{3}$/, "");
    const field = fields.get(key);
    if (field) field.optional = true;
  }
  return { fields: [...fields.values()], commands: [...commands] };
}

export function buildArgs(fields: Field[], values: Values): string[] {
  const options: string[] = [],
    operands: string[] = [];
  for (const field of fields) {
    const value = values[field.key];
    if (!value) continue;
    if (field.kind === "position") operands.push(value);
    else if (field.kind === "flag") options.push(field.name);
    else if (field.attached) options.push(field.name + "=" + value);
    else options.push(field.name, value);
  }
  return [...options, ...operands];
}

export function displayArg(word: string): string {
  return /^[\w@%+=:,./-]+$/.test(word) ? word : JSON.stringify(word);
}
