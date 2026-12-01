/** The dogfight options as a form, for the menu (play.html) and the pause screen (game.html): one list per option. */
import type { DogParams } from './dogConfig';
import { CHOICES, type Choice, choiceOf, withChoice } from './gameOptions';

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
