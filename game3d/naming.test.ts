import { describe, expect, it } from 'vitest';
import { NAME_MAX, charOfCode, cleanName, entryKey, nameId, typeInto } from './naming';

describe('cleanName', () => {
  it('makes capitals and keeps letters, digits, spaces and hyphens', () => {
    expect(cleanName('new Eden-2')).toBe('NEW EDEN-2');
  });
  it('drops what is not allowed, collapses and trims spaces', () => {
    expect(cleanName('  a!b@c   d_e ')).toBe('ABC DE');
    expect(cleanName('é ö 7')).toBe('7');
  });
  it('cuts at 16 and leaves no space at the end', () => {
    expect(cleanName('abcdefghijklmnopqrstuvwxyz')).toHaveLength(NAME_MAX);
    expect(cleanName('abcdefghijklmno xyz')).toBe('ABCDEFGHIJKLMNO');
  });
  it('is empty for no text and for what is not text', () => {
    for (const x of ['', '   ', '***', 5, null, undefined, {}]) expect(cleanName(x)).toBe('');
  });
});

describe('typeInto', () => {
  it('adds an allowed character as a capital', () => {
    expect(typeInto('AB', 'c')).toBe('ABC');
    expect(typeInto('A', '7')).toBe('A7');
    expect(typeInto('A', '-')).toBe('A-');
  });
  it('refuses other characters and keys', () => {
    for (const k of ['!', '_', '.', 'é', 'Enter', 'ArrowUp', 'Shift', '']) expect(typeInto('A', k)).toBe('A');
  });
  it('refuses a space at the start and two in a row', () => {
    expect(typeInto('', ' ')).toBe('');
    expect(typeInto('A', ' ')).toBe('A ');
    expect(typeInto('A ', ' ')).toBe('A ');
  });
  it('stops at 16', () => {
    const full = 'A'.repeat(NAME_MAX);
    expect(typeInto(full, 'B')).toBe(full);
    expect(typeInto(full, 'Backspace')).toBe('A'.repeat(NAME_MAX - 1));
  });
  it('backspace on nothing is nothing', () => { expect(typeInto('', 'Backspace')).toBe(''); });
});

describe('the key as read', () => {
  it('prefers the one character the page gives', () => {
    expect(entryKey('KeyA', 'q')).toBe('q');   // another layout
    expect(entryKey('Digit1', '1')).toBe('1');
  });
  it('falls back to the code', () => {
    expect(entryKey('KeyQ')).toBe('Q'); expect(entryKey('Digit4')).toBe('4'); expect(entryKey('Space')).toBe(' ');
    expect(entryKey('Minus')).toBe('-'); expect(entryKey('Backspace')).toBe('Backspace'); expect(entryKey('Backspace', 'Backspace')).toBe('Backspace');
    expect(entryKey('Enter', 'Enter')).toBe(''); expect(charOfCode('ArrowUp')).toBe('');
  });
  it('makes ids', () => { expect(nameId(3, 77)).toBe('3:77'); });
});
