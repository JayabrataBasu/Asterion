/** The codex (blueprint A8, M4 D3): every body you have scanned in a Voyage, by system, the newest first, each with what
 *  its scan card showed (temperature, composition, radius, the data it was worth), and the pilot's name for it when it
 *  has one. Pure: it reads the Voyage and the systems and changes nothing. The screens are in gameScreens.ts.
 *
 *  A scan is recorded as a bare key (scan.ts bodyKey, moonKey) in the galaxy's list for its system; the codex finds the
 *  body again by making the system's bodies (cheap, no land) and matching keys. A key no body of the system matches (a
 *  site's, from D4 on) is left out for now. */
import type { Galaxy } from '../src/sim/galaxy';
import { HOME_SYSTEM, type BodyKind, type LocalSystem, makeSystem } from './system';
import { bodiesIn, bodyKey, bodyValue, factsOf, moonKey, surveyOf } from './scan';
import { SCALE } from './scale';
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

export interface CodexGroup {
  readonly system: number; readonly name: string;
  /** Bodies scanned, bodies in all and the share (0..1). */
  readonly scanned: number; readonly bodies: number; readonly survey: number;
  /** Newest first. */
  readonly entries: readonly CodexEntry[];
}

export interface Codex {
  /** The systems with discoveries, the one scanned in last first. */
  readonly groups: readonly CodexGroup[];
  /** Discoveries in all, how many are named, and the survey of every visited system together (0..1). */
  readonly total: number; readonly named: number; readonly survey: number;
}

/** A way to the system's local bodies, made once per system by the caller (a page keeps them). */
export type SystemOf = (id: number) => LocalSystem;

/** The usual way: HELIX the fixed one, the rest by the galaxy's own. */
export function systemFrom(g: Galaxy): SystemOf {
  const made = new Map<number, LocalSystem>();
  return id => {
    let s = made.get(id);
    if (!s) { s = id === HOME_SYSTEM ? makeSystem() : makeSystem(g.systems[id], g.seed); made.set(id, s); }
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
  const g = v.galaxy, groups: CodexGroup[] = [];
  let total = 0, named = 0;
  for (let n = v.recent.length - 1; n >= 0; n--) {
    const id = v.recent[n], sys = systemOf(id), keys = g.st.scanned[id] ?? [], entries: CodexEntry[] = [];
    for (let k = keys.length - 1; k >= 0; k--) {
      const e = entryOf(v, sys, keys[k]);
      if (e) { entries.push(e); if (e.given) named++; }
    }
    if (!entries.length) continue;
    const bodies = bodiesIn(sys);
    total += entries.length;
    groups.push({ system: id, name: sys.name, scanned: entries.length, bodies, survey: surveyOf(g, id, bodies), entries });
  }
  let have = 0, all = 0;
  for (const id of g.st.visited) {
    const sys = systemOf(id), n = bodiesIn(sys);
    all += n; have += Math.round(surveyOf(g, id, n) * n);
  }
  return { groups, total, named, survey: all ? have / all : 0 };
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
