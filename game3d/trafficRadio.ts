/** Ship radio (M6 I2): a short one-line message from a ship near the pilot, now and then, so the traffic talks. At most one every
 *  RADIO_GAP seconds, only from a ship within RADIO_RANGE that is out in the open, the ships taking turns, the line from what the
 *  ship is doing. Pure; the page puts the line on the HUD (scanCard.ts) and remembers the option. Makes a string per message only. */
import { Act } from './npcPose';
import { Role, ROLES, TRAFFIC_CAP, type Traffic, destAt, factionWord } from './traffic';

export const RADIO_GAP = 12, RADIO_RANGE = 12_000, RADIO_MAX = 60;

export class Radio {
  on = true;
  private wait = RADIO_GAP; private turn = -1;
  /** The line last sent and the slot it came from (the harness reads them). */
  text = ''; from = -1;

  reset(): void { this.wait = RADIO_GAP; this.turn = -1; this.text = ''; this.from = -1; }

  /** One step of `dt` seconds with the Voyage clock `t`; the player at `p` (the traffic's `rel` frame). Returns a new line or ''. */
  step(dt: number, t: number, tr: Traffic, p: Readonly<{ x: number; y: number; z: number }>): string {
    if (!this.on || !tr.enabled) { this.wait = RADIO_GAP; return ''; }
    this.wait += dt;
    if (this.wait < RADIO_GAP) return '';
    const r2 = RADIO_RANGE * RADIO_RANGE;
    for (let n = 1; n <= TRAFFIC_CAP; n++) {
      const k = (this.turn + n) % TRAFFIC_CAP;
      if (!tr.isShown(k) || tr.state[k] === 0) continue;
      const c = tr.rel[k], dx = c.x - p.x, dy = c.y - p.y, dz = c.z - p.z;
      if (dx * dx + dy * dy + dz * dz > r2) continue;
      this.turn = k; this.wait = 0; this.from = k;
      this.text = lineOf(tr, k, t);
      return this.text;
    }
    return '';   // nobody near: it keeps its wait, so the first ship to come near speaks at once
  }
}

/** What slot `k`'s ship says at clock `t`, by role and what it is doing (a cold path: once per message). */
export function lineOf(tr: Traffic, k: number, t: number): string {
  const d = tr.def(k); if (!d) return '';
  const who = `${ROLES[d.role].name} ${d.name}`, queued = tr.act[k] === Act.Hold && d.docks, pick = (a: readonly string[]): string => a[Math.floor(t / 7 + k) % a.length];
  const port = d.port || 'PORT';   // a plan made before the station was named (after a jump) has none: never an empty name (B5)
  let s: string;
  if (tr.alert[k] > 0.5) s = tr.dangerN > 0 || tr.shot[k] > 0 ? `${who}: UNDER THREAT, BREAKING AWAY` : `${who}: GIVING WAY, PILOT`; else
  if (d.role === Role.Hauler) s = queued ? `${who}: ${port}, REQUESTING SLOT` : tr.launch[k] >= 0 ? `${who}: CLEAR OF ${port}, THANK YOU` : pick([`${who}: ${d.cargo.split(' UNITS ')[0]} UNITS, ${destAt(d, t)}`, `${who}: ${factionWord(d.factionName)} LANE, ALL STEADY`, `${who}: HOLDING MY LINE`]);
  else if (d.role === Role.Shuttle) s = queued ? `${who}: ${port}, REQUESTING SLOT` : pick([`${who}: ${port} CONTROL, STANDING BY`, `${who}: ${d.cargo}, NO DELAYS`]);
  else if (d.role === Role.Patrol) s = pick([`PATROL ${d.name}: ALL CLEAR IN THE BELT`, `PATROL ${d.name}: NO CONTACTS, SWEEPING ON`, `PATROL ${d.name}: ${d.follow >= 0 ? 'ESCORT HOLDING STATION' : 'LANE CLEAR'}`]);
  else s = pick([`${d.name}: OUTBOUND, NO PORT OF CALL`, `${d.name}: DRIFTING, DO NOT HAIL`]);
  return s.length > RADIO_MAX ? s.slice(0, RADIO_MAX) : s;
}
