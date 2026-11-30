import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const electron = vi.hoisted(() => ({ userData: '' }));

vi.mock('electron', () => ({ app: { getPath: () => electron.userData } }));

const log = vi.hoisted(() => ({ warn: vi.fn(), error: vi.fn() }));
vi.mock('../logger', () => ({ logger: log }));

import {
  PRINTER_PREFERENCES_FILE,
  printerPreferenceFor,
  readPrinterPreferences,
  writePrinterPreferences,
} from '../printerPreferences';
import { onSetPrinterPreferences } from '../ipc-events/onSetPrinterPreferences';
import { onPrinterPreferences } from '../ipc-events/onPrinterPreferences';

const event = {} as Parameters<typeof onSetPrinterPreferences>[0];

function file(): string {
  return path.join(electron.userData, PRINTER_PREFERENCES_FILE);
}

function writeRaw(content: string): void {
  fs.writeFileSync(file(), content);
}

function readRaw(): unknown {
  return JSON.parse(fs.readFileSync(file(), 'utf8'));
}

describe('printer preferences file', () => {
  beforeEach(() => {
    electron.userData = fs.mkdtempSync(path.join(os.tmpdir(), 'printer-prefs-'));
    log.warn.mockClear();
    log.error.mockClear();
  });

  afterEach(() => {
    fs.rmSync(electron.userData, { recursive: true, force: true });
  });

  it('reads nothing, warns nothing and creates nothing when the file is absent', () => {
    expect(readPrinterPreferences()).toEqual({});
    expect(log.warn).not.toHaveBeenCalled();
    expect(fs.existsSync(file())).toBe(false);
  });

  it.each([
    ['invalid JSON', '{ "devices": '],
    ['an array', '[]'],
    ['devices that is not an object', '{ "devices": [72] }'],
  ])('treats %s as every printer automatic, warns, and leaves the file as it was', (_case, content) => {
    writeRaw(content);

    expect(readPrinterPreferences()).toEqual({});
    expect(log.warn).toHaveBeenCalledTimes(1);
    expect(fs.readFileSync(file(), 'utf8')).toBe(content);
  });

  it('drops each entry it cannot vouch for and keeps the valid ones beside it', () => {
    writeRaw(
      JSON.stringify({
        devices: {
          Low: { usefulWidthMm: 30 },
          High: { usefulWidthMm: 90 },
          Fraction: { usefulWidthMm: 72.5 },
          Text: { usefulWidthMm: '72' },
          Bare: 72,
          'EPSON TM-T20': { usefulWidthMm: 72 },
        },
      })
    );

    expect(readPrinterPreferences()).toEqual({ 'EPSON TM-T20': { usefulWidthMm: 72 } });
    expect(log.warn).toHaveBeenCalledTimes(5);
    expect(log.warn).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ deviceName: 'High' }));
  });

  it('reads a file saved with a BOM, as Notepad and PowerShell 5.1 write it', () => {
    writeRaw(`\uFEFF${JSON.stringify({ devices: { 'EPSON TM-T20': { usefulWidthMm: 72 } } })}`);

    expect(readPrinterPreferences()).toEqual({ 'EPSON TM-T20': { usefulWidthMm: 72 } });
    expect(log.warn).not.toHaveBeenCalled();
  });

  it('drops an empty device name, which only a hand edit can produce', () => {
    writeRaw(JSON.stringify({ devices: { '': { usefulWidthMm: 72 } } }));

    expect(readPrinterPreferences()).toEqual({});
    expect(printerPreferenceFor('')).toBeUndefined();
  });

  // Spec 101
  it('carries a saved page height through the round-trip', () => {
    expect(writePrinterPreferences({ 'EPSON TM-T20': { usefulWidthMm: 72, pageHeightMm: 3000 } })).toEqual({
      'EPSON TM-T20': { usefulWidthMm: 72, pageHeightMm: 3000 },
    });
    expect(printerPreferenceFor('epson tm-t20')).toEqual({ usefulWidthMm: 72, pageHeightMm: 3000 });
    expect(writePrinterPreferences({ 'EPSON TM-T20': { usefulWidthMm: 72 } })).toEqual({
      'EPSON TM-T20': { usefulWidthMm: 72 },
    });
  });

  // Spec 101, RN-03: derrubar a entrada deixaria a impressora automática e devolveria o corte à direita.
  it.each([
    ['below the range', 296],
    ['above the range', 3001],
    ['a fraction', 500.5],
    ['text', 'alta'],
  ])('drops a page height %s on read and keeps the useful width', (_case, height) => {
    writeRaw(JSON.stringify({ devices: { 'EPSON TM-T20': { usefulWidthMm: 72, pageHeightMm: height } } }));

    expect(readPrinterPreferences()).toEqual({ 'EPSON TM-T20': { usefulWidthMm: 72 } });
  });

  it.each([
    ['below the range', 296],
    ['above the range', 3001],
    ['a fraction', 500.5],
  ])('drops a page height %s coming from the registration and keeps the width', (_case, height) => {
    expect(writePrinterPreferences({ 'EPSON TM-T20': { usefulWidthMm: 72, pageHeightMm: height } as never })).toEqual({
      'EPSON TM-T20': { usefulWidthMm: 72 },
    });
    expect(readRaw()).toEqual({ devices: { 'EPSON TM-T20': { usefulWidthMm: 72 } } });
  });

  it('finds the preference of a device the way the print matches it', () => {
    writePrinterPreferences({ 'EPSON TM-T20': { usefulWidthMm: 72 } });

    expect(printerPreferenceFor('epson TM-T20')).toEqual({ usefulWidthMm: 72 });
    expect(printerPreferenceFor(null)).toBeUndefined();
    expect(printerPreferenceFor('Cozinha')).toBeUndefined();
  });
});

// Spec 109: o arquivo deixou de ser configuração e passou a ser projeção do cadastro da delivery-api.
describe('printer preferences as a cache of the registration', () => {
  beforeEach(() => {
    electron.userData = fs.mkdtempSync(path.join(os.tmpdir(), 'printer-prefs-cache-'));
    log.warn.mockClear();
    log.error.mockClear();
  });

  afterEach(() => {
    fs.rmSync(electron.userData, { recursive: true, force: true });
  });

  // RN-02: é o que um merge entrada por entrada não faria, e é por isso que a escrita substitui.
  it('drops the device the new map does not carry, instead of keeping it as before', () => {
    writePrinterPreferences({ 'EPSON TM-T20': { usefulWidthMm: 72 }, Cozinha: { usefulWidthMm: 48 } });

    expect(writePrinterPreferences({ Cozinha: { usefulWidthMm: 48 } })).toEqual({ Cozinha: { usefulWidthMm: 48 } });
    expect(readPrinterPreferences()).toEqual({ Cozinha: { usefulWidthMm: 48 } });
    expect(printerPreferenceFor('EPSON TM-T20')).toBeUndefined();
  });

  it('keeps an unknown root key of the file through the replacement', () => {
    writeRaw(JSON.stringify({ future: { keep: true }, devices: { Cozinha: { usefulWidthMm: 48 } } }));

    writePrinterPreferences({ 'EPSON TM-T20': { usefulWidthMm: 72, pageHeightMm: 3000 } });

    expect(readRaw()).toEqual({
      future: { keep: true },
      devices: { 'EPSON TM-T20': { usefulWidthMm: 72, pageHeightMm: 3000 } },
    });
  });

  // RN-06: número ajustado em silêncio é comprovante cortado em silêncio.
  it.each([
    ['below the range', 39],
    ['above the range', 999],
    ['a fraction', 72.5],
  ])('drops an entry with a useful width %s, warns, and writes the valid ones beside it', (_case, width) => {
    const applied = writePrinterPreferences({
      Bad: { usefulWidthMm: width } as never,
      Cozinha: { usefulWidthMm: 48 },
    });

    expect(applied).toEqual({ Cozinha: { usefulWidthMm: 48 } });
    expect(readRaw()).toEqual({ devices: { Cozinha: { usefulWidthMm: 48 } } });
    expect(log.warn).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ deviceName: 'Bad' }));
  });

  // RN-07: sem largura a geometria não é explícita e a altura não teria efeito nenhum.
  it('drops the whole entry when the height comes without a useful width', () => {
    expect(writePrinterPreferences({ 'EPSON TM-T20': { pageHeightMm: 3000 } as never })).toEqual({});
    expect(readRaw()).toEqual({ devices: {} });
    expect(log.warn).toHaveBeenCalledTimes(1);
  });

  // Começar de {} apagaria toda a outra impressora, que é comprovante cortado de novo sem nada na tela
  // dizendo por quê. A directory where the file should be fails with EISDIR, not ENOENT: a mesma ramificação
  // que um antivírus ou uma permissão tomam no PDV.
  it('refuses to write over a file that exists but could not be read', () => {
    fs.mkdirSync(file());

    expect(() => writePrinterPreferences({ Cozinha: { usefulWidthMm: 48 } })).toThrow('could not be read');
    expect(fs.statSync(file()).isDirectory()).toBe(true);
    expect(log.warn).toHaveBeenCalledWith('printer-preferences: could not read the file', expect.anything());
  });

  it('starts over from a file that is not JSON on write, since the write is the only way out of it', () => {
    writeRaw('not json');

    writePrinterPreferences({ 'EPSON TM-T20': { usefulWidthMm: 72 } });

    expect(readRaw()).toEqual({ devices: { 'EPSON TM-T20': { usefulWidthMm: 72 } } });
  });

  // Nenhum cadastro com área imprimível: toda impressora volta a automática (RN-05).
  it('zeroes the devices with an empty map and keeps the rest of the file', () => {
    writeRaw(JSON.stringify({ future: { keep: true }, devices: { Cozinha: { usefulWidthMm: 48 } } }));

    expect(writePrinterPreferences({})).toEqual({});
    expect(readRaw()).toEqual({ future: { keep: true }, devices: {} });
  });

  it('saves a well-formed map through the channel and the read channel returns it', () => {
    expect(onSetPrinterPreferences(event, { 'EPSON TM-T20': { usefulWidthMm: 72 } })).toEqual({
      'EPSON TM-T20': { usefulWidthMm: 72 },
    });
    expect(onPrinterPreferences()).toEqual({ 'EPSON TM-T20': { usefulWidthMm: 72 } });
  });

  it.each([
    ['nothing', undefined],
    ['null', null],
    ['an array', []],
    ['a number', 72],
    ['a map whose entry is not an object', { 'EPSON TM-T20': 72 }],
  ])('refuses %s without writing, and without calling it a failed write', (_case, request) => {
    expect(() => onSetPrinterPreferences(event, request)).toThrow('invalid printer preferences request');
    expect(fs.existsSync(file())).toBe(false);
    expect(log.error).not.toHaveBeenCalled();
  });

  it('logs and rethrows a write that failed', () => {
    fs.mkdirSync(file());

    expect(() => onSetPrinterPreferences(event, { 'EPSON TM-T20': { usefulWidthMm: 72 } })).toThrow();
    expect(log.error).toHaveBeenCalledWith(
      'printer-preferences: could not save the preferences from the registration',
      expect.objectContaining({ deviceNames: ['EPSON TM-T20'] })
    );
  });
});
