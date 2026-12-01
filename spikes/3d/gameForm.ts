/** What the menu (play.html) and the game page share: the dogfight options as a form, one list per option, and the
 *  reload of a page brought back by Back or Forward. */
import type { DogParams } from './dogConfig';
import { CHOICES, type Choice, choiceOf, withChoice } from './gameOptions';

/** A page the browser brings back whole (Back, Forward) still shows the choices as they were when it was left, and
 *  would store them over newer ones: it is loaded anew instead. */
export function reloadWhenRestored(page: EventTarget, reload: () => void): void {
  page.addEventListener('pageshow', e => { if ((e as PageTransitionEvent).persisted) reload(); });
}

/** Fills `into` with one labelled list per option; `change` gets the new options on every change. */
export function optionForm(into: HTMLElement, start: DogParams, change: (next: DogParams) => void): void {
  let options = start;
  for (const c of CHOICES) {
    const label = document.createElement('label'), select = document.createElement('select');
    label.className = 'option';
    select.name = c.field;
    for (const [value, text] of c.choices) select.add(new Option(text, value));
    select.value = choiceOf(options, c.field);
    select.addEventListener('change', () => {
      options = withChoice(options, c.field as Choice['field'], select.value);
      change(options);
      select.blur();
    });
    label.append(`${c.label}${c.note ? ` (${c.note})` : ''} `, select);
    into.append(label);
  }
}
