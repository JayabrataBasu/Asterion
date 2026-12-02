import { describe, expect, it } from 'vitest';
import { FRAGMENTS } from '../src/sim/galaxy';
import { resolveSite, siteKey } from './sites';
import { CodexEntry, codexOf, entryLabel, entryLines, findEntry, findSite, givenNames, siteLabel, siteLines, systemFrom } from './codex';
import { MOON, Scanner, bodiesIn, bodyKey, finishScan, moonKey } from './scan';
import { SCALE } from './scale';
import { makeSystem } from './system';
import { newVoyage, parseVoyage, serialiseVoyage } from './voyage';

const helix = makeSystem();

/** A scan finished in the voyage's current system, as the page does it. */
function scan(v: ReturnType<typeof newVoyage>, id: number) {
  const sys = v.galaxy.st.current === 0 ? helix : systemFrom(v.galaxy)(v.galaxy.st.current);
  const sc = new Scanner(sys);
  const moonRadius = id >= MOON ? sys.world(id - MOON).moon!.body.radius : 0;
  const r = finishScan(v, sc, id, moonRadius);
  if (r) v.noteScan(sys.id);
  return r;
}

describe('the codex of a voyage', () => {
  it('is empty before any scan', () => {
    const c = codexOf(newVoyage(1));
    expect(c).toEqual({ groups: [], total: 0, named: 0, survey: 0, sites: [], frags: [], logs: [], finds: [] });
  });

  it('lists what was scanned, newest first, with the card data', () => {
    const v = newVoyage(1);
    const a = scan(v, 0)!, b = scan(v, 2)!;
    const c = codexOf(v);
    expect(c.total).toBe(2);
    expect(c.groups).toHaveLength(1);
    const [e2, e1] = c.groups[0].entries;
    expect(e2.catalogue).toBe(b.name); expect(e1.catalogue).toBe(a.name);
    for (const [e, r] of [[e1, a], [e2, b]] as const) {
      expect(e.value).toBe(r.value); expect(e.temp).toBe(r.temp); expect(e.comp).toBe(r.comp); expect(e.km).toBe(r.km);
      expect(e.kind).toBe(r.kind); expect(e.body).toBe(r.body); expect(e.title).toBe(r.name);
    }
    expect(c.groups[0].name).toBe('HELIX');
    expect(c.groups[0].scanned).toBe(2); expect(c.groups[0].bodies).toBe(bodiesIn(helix) + helix.pois.length);
  });

  it('finds a moon with the numbers the scan gave it', () => {
    const v = newVoyage(1), home = helix.bodies.findIndex(b => b.moon);
    const r = scan(v, MOON + home)!;
    const e = codexOf(v).groups[0].entries[0];
    expect(e.moon).toBe(true); expect(e.kind).toBe('moon');
    expect(e.key).toBe(moonKey(helix.bodies[home].seed));
    expect(e.value).toBe(r.value); expect(e.km).toBe(r.km); expect(e.temp).toBe(r.temp);
    expect(e.body).toBe(r.body);
  });

  it('groups by system, the one scanned in last first', () => {
    const v = newVoyage(1);
    scan(v, 0);
    v.galaxy.arrive(5);
    const s5 = systemFrom(v.galaxy)(5);
    const r = finishScan(v, new Scanner(s5), 0)!; v.noteScan(5);
    scan(v, 1); // a second in system 5
    const c = codexOf(v);
    expect(c.groups.map(g => g.system)).toEqual([5, 0]);
    expect(c.groups[0].entries).toHaveLength(2);
    expect(c.groups[0].entries[1].catalogue).toBe(r.name);
    expect(c.total).toBe(3);
    // scanning in HELIX again puts it first
    v.galaxy.arrive(0); scan(v, 3);
    expect(codexOf(v).groups.map(g => g.system)).toEqual([0, 5]);
  });

  it('counts the survey of every visited system together', () => {
    const v = newVoyage(1);
    const n = bodiesIn(helix) + helix.pois.length;
    scan(v, 0);
    expect(codexOf(v).survey).toBeCloseTo(1 / n);
    v.galaxy.arrive(5);
    const s5 = systemFrom(v.galaxy)(5), n5 = bodiesIn(s5) + s5.pois.length;
    expect(codexOf(v).survey).toBeCloseTo(1 / (n + n5));
  });

  it('leaves out a scan key no body has', () => {
    const v = newVoyage(1);
    v.galaxy.scannedIn(0).push(12345);
    expect(codexOf(v).total).toBe(0);
  });

  it('finds an entry by its id', () => {
    const v = newVoyage(1); scan(v, 1);
    const c = codexOf(v), e = c.groups[0].entries[0];
    expect(findEntry(c, e.id)).toBe(e); expect(findEntry(c, '0:1')).toBeNull();
  });
});

describe('naming a discovery', () => {
  const key = (i: number) => bodyKey(helix.bodies[i].seed, Math.round(helix.bodies[i].radius / SCALE.radiusK));

  it('is stored with the discovery and counts once in the galaxy', () => {
    const v = newVoyage(1);
    scan(v, 0);
    expect(v.galaxy.st.named).toBe(0);
    expect(v.rename(0, key(0), 'new eden')).toBe(true);
    expect(v.galaxy.st.named).toBe(1);
    expect(v.rename(0, key(0), 'Eden Two')).toBe(true);   // a rename is no new name
    expect(v.galaxy.st.named).toBe(1);
    const e = codexOf(v).groups[0].entries[0];
    expect(e.given).toBe('EDEN TWO'); expect(e.title).toBe('EDEN TWO'); expect(e.catalogue).not.toBe('EDEN TWO');
    expect(codexOf(v).named).toBe(1);
    expect(entryLabel(e)).toContain('EDEN TWO');
    expect(entryLines(e, 0.5)[0]).toBe('EDEN TWO');
    expect(entryLines(e, 0.5)[1]).toBe(`CATALOGUE ${e.catalogue}`);
    expect(entryLines(e, 0.5).at(-1)).toContain('SURVEY 50%');
  });

  it('refuses an empty name and a world never scanned', () => {
    const v = newVoyage(1);
    scan(v, 0);
    expect(v.rename(0, key(0), '  !! ')).toBe(false);
    expect(v.rename(0, key(1), 'NOPE')).toBe(false);
    expect(v.names.size).toBe(0); expect(v.galaxy.st.named).toBe(0); expect(v.namesRev).toBe(0);
  });

  it('is what the radar and the map call the body', () => {
    const v = newVoyage(1); scan(v, 2); v.rename(0, key(2), 'Rock');
    const names = givenNames(v, helix);
    expect(names[2]).toBe('ROCK'); expect(names.filter(Boolean)).toHaveLength(1);
  });

  it('survives a save', () => {
    const v = newVoyage(1); scan(v, 0); scan(v, 1); v.rename(0, key(1), 'Home Two');
    const r = parseVoyage(serialiseVoyage(v));
    if (r.kind !== 'ok') throw new Error('not ok');
    expect(r.voyage.names.get(`0:${key(1)}`)).toBe('HOME TWO');
    expect(r.voyage.galaxy.st.named).toBe(1);
    expect(r.voyage.recent).toEqual([0]);
    expect(codexOf(r.voyage).groups[0].entries.map((e: CodexEntry) => e.title)).toEqual(['HOME TWO', codexOf(v).groups[0].entries[1].title]);
  });
});

describe('the codex\'s sites and lore', () => {
  it('lists a site scanned and one reached, with the fragment and its text', () => {
    const v = newVoyage(1);
    v.galaxy.recordScan(siteKey(0)); v.noteScan(0);
    const r = resolveSite(v.galaxy, helix, 1)!;
    const c = codexOf(v);
    expect(c.total).toBe(1);   // the scan; reaching is no scan
    expect(c.sites!.map(s => [s.name, s.scanned, s.resolved])).toEqual([['DISTRESS BEACON', true, false], ['QUIET SIGNAL', false, true]]);
    expect(c.sites![0].catalogue).toBe(v.galaxy.discoveryName(0, siteKey(0)));
    expect(findSite(c, '0:1')!.kind).toBe(10);
    expect(siteLabel(c.sites![1])).toBe('QUIET SIGNAL  HELIX  REACHED');
    expect(siteLines(c.sites![0])).toContain('DATA 20');
    expect(c.frags).toEqual([FRAGMENTS[r.frag]]);
    expect(c.logs).toEqual([]);
  });
});
