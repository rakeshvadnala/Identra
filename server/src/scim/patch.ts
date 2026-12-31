// SCIM 2.0 PATCH (RFC 7644 §3.5.2) applied to a plain resource object.
// The caller then saves the patched resource with PUT semantics.
import { type Filter, ScimError, matches, parseFilter } from "./filter.js";

type Obj = Record<string, unknown>;
export interface PatchOp {
  op: string;
  path?: string;
  value?: unknown;
}

const noTarget = (detail: string) => new ScimError(400, detail, "noTarget");
const keyOf = (o: Obj, name: string) => Object.keys(o).find((k) => k.toLowerCase() === name.toLowerCase()) ?? name;

/** Splits `urn:...:attr[filter].sub` into the object holding attr, the attr name, its filter and sub-attribute. */
function locate(resource: Obj, path: string): { holder: Obj; attr: string; filter?: Filter; sub?: string } {
  let holder = resource;
  let rest = path;
  const urn = Object.keys(resource).find((k) => k.startsWith("urn:") && path.toLowerCase().startsWith(`${k.toLowerCase()}:`));
  if (urn) {
    holder = (resource[urn] ??= {}) as Obj;
    rest = path.slice(urn.length + 1);
  } else if (path.startsWith("urn:")) {
    const at = path.lastIndexOf(":");
    holder = (resource[path.slice(0, at)] ??= {}) as Obj;
    rest = path.slice(at + 1);
  }
  const m = /^([^.[]+)(?:\[(.+)\])?(?:\.(.+))?$/.exec(rest);
  if (!m) throw new ScimError(400, `Invalid path ${path}`, "invalidPath");
  const [, attr, filter, sub] = m;
  if (sub && !filter) {
    // name.givenName: descend into the complex attribute
    const child = (holder[keyOf(holder, attr!)] ??= {}) as Obj;
    return { holder: child, attr: sub };
  }
  return { holder, attr: keyOf(holder, attr!), ...(filter && { filter: parseFilter(filter) }), ...(sub && { sub }) };
}

const sameValue = (a: unknown, b: unknown) =>
  a && b && typeof a === "object" && typeof b === "object" && "value" in a && "value" in b
    ? String((a as Obj).value) === String((b as Obj).value)
    : JSON.stringify(a) === JSON.stringify(b);

function setValue(holder: Obj, attr: string, value: unknown, add: boolean) {
  const current = holder[attr];
  if (add && Array.isArray(current)) {
    const incoming = Array.isArray(value) ? value : [value];
    holder[attr] = [...current, ...incoming.filter((v) => !current.some((c) => sameValue(c, v)))];
  } else if (add && current && typeof current === "object" && value && typeof value === "object" && !Array.isArray(value)) {
    Object.assign(current, value);
  } else {
    holder[attr] = value;
  }
}

export function applyPatch(resource: Obj, body: unknown): void {
  const ops = (body as { Operations?: unknown })?.Operations;
  if (!Array.isArray(ops) || ops.length === 0) throw new ScimError(400, "Operations must be a non-empty array", "invalidSyntax");

  for (const raw of ops as PatchOp[]) {
    const kind = String(raw?.op ?? "").toLowerCase();
    if (!["add", "replace", "remove"].includes(kind)) throw new ScimError(400, `Unknown op ${raw?.op}`, "invalidSyntax");

    if (!raw.path) {
      if (kind === "remove") throw noTarget("remove needs a path");
      if (!raw.value || typeof raw.value !== "object") throw new ScimError(400, "value must be an object when path is omitted", "invalidValue");
      for (const [k, v] of Object.entries(raw.value as Obj)) {
        const { holder, attr } = locate(resource, k);
        setValue(holder, attr, v, kind === "add");
      }
      continue;
    }

    const { holder, attr, filter, sub } = locate(resource, raw.path);
    if (filter) {
      const list = holder[attr];
      if (!Array.isArray(list)) throw noTarget(`${raw.path} matches nothing`);
      const hit = (v: unknown) => v && typeof v === "object" && matches(filter, v as Obj);
      if (kind === "remove" && !sub) holder[attr] = list.filter((v) => !hit(v));
      else if (kind === "remove") for (const v of list.filter(hit)) delete (v as Obj)[keyOf(v as Obj, sub!)];
      else if (sub) for (const v of list.filter(hit)) (v as Obj)[keyOf(v as Obj, sub)] = raw.value;
      else for (const v of list.filter(hit)) Object.assign(v as Obj, raw.value);
    } else if (kind === "remove") {
      // Some clients remove multi-valued members by listing them in value.
      if (Array.isArray(holder[attr]) && Array.isArray(raw.value)) {
        holder[attr] = (holder[attr] as unknown[]).filter((c) => !(raw.value as unknown[]).some((v) => sameValue(c, v)));
      } else delete holder[attr];
    } else {
      setValue(holder, attr, raw.value, kind === "add");
    }
  }
}
