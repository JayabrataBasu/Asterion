/** The menu (play.html): where to go, where to start and the dogfight's options, all remembered; then the game page. */
import { DESTS, DEST_IDS, START_LABELS, parseStartId } from './gameDest';
import { optionForm, reloadWhenRestored } from './gameForm';
import { gameQuery, load, save } from './gameOptions';

reloadWhenRestored(window, () => location.reload());
const saved = load();
const at = (id: string): HTMLElement => document.getElementById(id)!;

function radio(into: HTMLElement, name: string, text: string, checked: boolean, pick: () => void): void {
  const label = document.createElement('label'), input = document.createElement('input');
  input.type = 'radio'; input.name = name; input.checked = checked;
  input.addEventListener('change', () => { pick(); save(saved); });
  label.append(input, ` ${text}`);
  into.append(label, ' ');
}

const starts = at('starts'), legend = starts.firstElementChild!;
function showStarts(): void {
  starts.replaceChildren(legend);
  for (const id of DESTS[saved.dest].starts) {
    radio(starts, 'start', START_LABELS[id], id === saved.start, () => { saved.start = id; });
  }
}

for (const id of DEST_IDS) {
  radio(at('dests'), 'dest', DESTS[id].name, id === saved.dest, () => {
    saved.dest = id; saved.start = parseStartId(id, saved.start);
    showStarts();
  });
}
showStarts();
optionForm(at('options'), saved.options, options => { saved.options = options; save(saved); });

at('fly').addEventListener('click', () => { save(saved); location.assign(gameQuery(saved.dest, saved.start, false)); });
// the fight starts in open space; F starts one anywhere else
at('fight').addEventListener('click', () => { save(saved); location.assign(gameQuery(saved.dest, 'space', true)); });
