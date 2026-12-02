/** The codex (blueprint A8, M4 D3): every body you have scanned in a Voyage, by system, the newest first, each with what
 *  its scan card showed (temperature, composition, radius, the data it was worth), and the pilot's name for it when it
 *  has one. Pure: it reads the Voyage and the systems and changes nothing. The screens are in gameScreens.ts.
 *
 *  A scan is recorded as a bare key (scan.ts bodyKey, moonKey) in the galaxy's list for its system; the codex finds the
 *  body again by making the system's bodies (cheap, no land) and matching keys. A key no body of the system matches (a
 *  site's, from D4 on) is left out for now. */
import { FRAGMENTS, type Galaxy } from '../src/sim/galaxy';
import { resolvedKey, siteKey, siteName, siteValue } from './sites';
import { HOME_SYSTEM, type BodyKind, type LocalSystem, makeSystem } from './system';
import { bodiesIn, bodyKey, bodyValue, factsOf, moonKey, surveyOf } from './scan';
import { SCALE } from './scale';
import { SIGNAL_SLOTS, SignalKind, describeSignal, isSignalKey } from './surfaceSignals';
import { nameId } from './naming';
import type { Voyage } from './voyage';

export interface CodexEntry {
  /** Unique: `<system>:<scan key>` (the name's id too). */
  readonly id: string;
  readonly system: number; readonly key: number;
  readonly moon: boolean;
  /** The body's index in its system. */
  readonly index: number;
  /** The catalogue name, with the pilot tag. */
  readonly catalogue: string;
  /** The name the pilot gave it, or ''. */
  readonly given: string;
  /** What to call it: the given name, else the catalogue's. */
  readonly title: string;
  /** The body as the map names it (`HELIX I TERRAN`, a moon `HELIX I MOON`). */
  readonly body: string;
  readonly kind: BodyKind | 'moon';
  readonly value: number;
  readonly temp: number; readonly comp: string; readonly km: number;
}

/** A site scanned or reached (sites.ts). */
export interface CodexSite {
  /** Unique: `<system>:<site index>`. */
  readonly id: string;
  readonly system: number; readonly systemName: string; readonly index: number; readonly kind: number;
  /** POI_NAME, and the catalogue name of its scan ('' when only reached). */
  readonly name: string; readonly catalogue: string;
  readonly scanned: boolean; readonly resolved: boolean;
  readonly value: number;
}

export interface CodexGroup {
  readonly system: number; readonly name: string;
  /** Bodies and sites scanned, in all, and the share (0..1). */
  readonly scanned: number; readonly bodies: number; readonly survey: number;
  /** Newest first. */
  readonly entries: readonly CodexEntry[];
}

/** What was found on the ground of one world (surfaceSignals.ts): kept apart from the survey, which the 2D formula keeps to
 *  bodies and sites. */
export interface CodexWorldFinds {
  /** Unique: `<system>:<body index>`. */
  readonly id: string;
  readonly system: number; readonly systemName: string; readonly body: number; readonly bodyName: string;
  readonly finds: readonly { readonly name: string; readonly line: string; readonly log: string; readonly reward: string }[];
}

export interface Codex {
  /** The systems with discoveries, the one scanned in last first. */
  readonly groups: readonly CodexGroup[];
  /** Discoveries in all, how many are named, and the survey of every visited system together (0..1). */
  readonly total: number; readonly named: number; readonly survey: number;
  /** The sites scanned or reached, the systems in the groups' order; the lane fragments found (their text, in the
   *  order found) and the ship logs. */
  readonly sites?: readonly CodexSite[];
  readonly frags?: readonly string[];
  readonly logs?: readonly string[];
  /** The surface finds by world, the system scanned in last first. */
  readonly finds?: readonly CodexWorldFinds[];
}

/** A way to the system's local bodies, made once per system by the caller (a page keeps them, the last 16). */
export type SystemOf = (id: number) => LocalSystem;

/** The usual way: HELIX the fixed one, the rest by the galaxy's own. */
export function systemFrom(g: Galaxy): SystemOf {
  const made = new Map<number, LocalSystem>();
  return id => {
    let s = made.get(id);
    if (!s) { if (made.size >= 16) made.clear(); s = id === HOME_SYSTEM ? makeSystem() : makeSystem(g.systems[id], g.seed); made.set(id, s); }
    return s;
  };
}

/** The entry of one scan key in a system, or null when no body of it has that key. */
export function entryOf(v: Voyage, sys: LocalSystem, key: number): CodexEntry | null {
  const g = v.galaxy, bodies = sys.bodies;
  for (let i = 0; i < bodies.length; i++) {
    const b = bodies[i], r2 = Math.round(b.radius / SCALE.radiusK);
    let moon = false;
    if (bodyKey(b.seed, r2) === key) moon = false;
    else if (b.moon && moonKey(b.seed) === key) moon = true;
    else continue;
    const kind: BodyKind | 'moon' = moon ? 'moon' : b.kind;
    const radius2d = moon ? Math.round((sys.world(i).moon?.body.radius ?? 0) / SCALE.radiusK) : r2;
    const f = factsOf(kind, key, radius2d), given = v.names.get(nameId(sys.id, key)) ?? '', catalogue = g.discoveryName(sys.id, key);
    return {
      id: nameId(sys.id, key), system: sys.id, key, moon, index: i, catalogue, given, title: given || catalogue,
      body: moon ? `${b.name} MOON` : `${b.name} ${b.label}`, kind, value: bodyValue(radius2d, kind === 'gas'),
      temp: f.temp, comp: f.comp, km: f.km,
    };
  }
  return null;
}

/** The codex of a Voyage as it stands. */
export function codexOf(v: Voyage, systemOf: SystemOf = systemFrom(v.galaxy)): Codex {
  const g = v.galaxy, groups: CodexGroup[] = [], sites: CodexSite[] = [];
  let total = 0, named = 0;
  for (let n = v.recent.length - 1; n >= 0; n--) {
    const id = v.recent[n], sys = systemOf(id), keys = g.st.scanned[id] ?? [], entries: CodexEntry[] = [];
    for (let k = keys.length - 1; k >= 0; k--) {
      const e = entryOf(v, sys, keys[k]);
      if (e) { entries.push(e); if (e.given) named++; }
    }
    let found = 0;
    sys.pois.forEach((p, i) => {
      const scanned = keys.includes(siteKey(i)), resolved = keys.includes(resolvedKey(i));
      if (!scanned && !resolved) return;
      if (scanned) found++;
      sites.push({ id: `${id}:${i}`, system: id, systemName: sys.name, index: i, kind: p.kind, name: siteName(p.kind),
        catalogue: scanned ? g.discoveryName(id, siteKey(i)) : '', scanned, resolved, value: siteValue(p.kind) });
    });
    if (!entries.length && !found) continue;
    const bodies = bodiesIn(sys);
    total += entries.length + found;
    groups.push({ system: id, name: sys.name, scanned: entries.length + found, bodies: bodies + sys.pois.length, survey: surveyOf(g, id, bodies), entries });
  }
  const finds: CodexWorldFinds[] = [];
  for (let n = v.recent.length - 1; n >= 0; n--) {
    const id = v.recent[n], keys = g.st.scanned[id] ?? [], byBody = new Map<number, number[]>();
    for (const k of keys) {
      if (!isSignalKey(k)) continue;
      const code = -4000 - k, b = Math.floor(code / SIGNAL_SLOTS);
      let a = byBody.get(b); if (!a) byBody.set(b, a = []);
      a.push(code % SIGNAL_SLOTS);
    }
    if (!byBody.size) continue;
    const sys = systemOf(id);
    for (const [b, ns] of [...byBody].sort((x, y) => x[0] - y[0])) {
      const body = sys.bodies[b];
      if (!body) continue;
      finds.push({
        id: `${id}:${b}`, system: id, systemName: sys.name, body: b, bodyName: `${body.name} ${body.label}`,
        finds: ns.sort((x, y) => x - y).map(i => {
          const d = describeSignal(g.seed, id, b, i);
          return { name: d.name, line: d.line, log: d.log, reward: d.kind === SignalKind.Wreck ? `+${d.scrap} SCRAP` : `+${d.data} DATA` };
        }),
      });
    }
  }
  let have = 0, all = 0;
  for (const id of g.st.visited) {
    const sys = systemOf(id), n = bodiesIn(sys), m = n + sys.pois.length;
    all += m; have += Math.round(surveyOf(g, id, n) * m);
  }
  return { groups, total, named, survey: all ? have / all : 0, sites, frags: g.st.frags.map(f => FRAGMENTS[f] ?? ''), logs: [...g.st.logs], finds };
}

/** The entry with this id, or null. */
export function findEntry(c: Codex, id: string): CodexEntry | null {
  for (const gr of c.groups) for (const e of gr.entries) if (e.id === id) return e;
  return null;
}

/** The pilot's names for the bodies of `sys` in order, '' where there is none: what the radar and the system map call
 *  them. A moon's name is not among them (no marker reads it). */
export function givenNames(v: Voyage, sys: LocalSystem): string[] {
  return sys.bodies.map(b => v.names.get(nameId(sys.id, bodyKey(b.seed, Math.round(b.radius / SCALE.radiusK)))) ?? '');
}

/** The site with this id, or null. */
export function findSite(c: Codex, id: string): CodexSite | null { return c.sites?.find(s => s.id === id) ?? null; }

/** One row of the codex's sites: its name and system, and what was done there. */
export function siteLabel(s: CodexSite): string {
  return `${s.name}  ${s.systemName}  ${s.resolved ? 'REACHED' : 'SCANNED'}`;
}

/** The lines of one site, top to bottom. */
export function siteLines(s: CodexSite): string[] {
  return [s.name, ...(s.catalogue ? [`CATALOGUE ${s.catalogue}`] : []), `SYSTEM ${s.systemName}`,
    s.resolved ? 'REACHED' : 'SCANNED, NOT YET REACHED', `DATA ${s.scanned ? s.value : 0}`];
}

/** One row of the codex's surface finds: the world and how many were found there. */
export function worldFindsLabel(w: CodexWorldFinds): string { return `${w.bodyName}  ${w.systemName}  ${w.finds.length} FOUND`; }

/** The lines of one world's finds, top to bottom (each find's name and reward, its line, the log if any). */
export function worldFindsLines(w: CodexWorldFinds): string[] {
  const out = [`SURFACE FINDS  ${w.bodyName}`, `SYSTEM ${w.systemName}`, `FOUND ${w.finds.length}`];
  for (const f of w.finds) { out.push('', `${f.name}  ${f.reward}`, f.line); if (f.log) out.push(f.log); }
  return out;
}

export function findWorld(c: Codex, id: string): CodexWorldFinds | null { return c.finds?.find(w => w.id === id) ?? null; }

/** One row of the codex list: the title, then the body. */
export function entryLabel(e: CodexEntry): string { return `${e.title}  ${e.body}`; }

/** The detail lines of one entry (the scan card's data), top to bottom. */
export function entryLines(e: CodexEntry, survey: number): string[] {
  const out = [e.title];
  if (e.given) out.push(`CATALOGUE ${e.catalogue}`);
  out.push(e.body, `TEMPERATURE ${e.temp} K`, `RADIUS ${e.km.toLocaleString('en-US')} KM`, `COMPOSITION ${e.comp}`,
    `DATA ${e.value}   SURVEY ${Math.round(survey * 100)}%`);
  return out;
}
