import { describe, expect, it } from 'vitest';
import type { ResolvedPrinter } from 'renderer/hooks/usePrinters';
import {
  buttonLabel,
  instrumentCopy,
  INSTRUMENTS,
  isMissing,
  paperPixels,
  selectedPrinter,
  statusMessage,
  toRequest,
  unavailableReason,
} from '../testPrintView';

const printer: ResolvedPrinter = {
  id: 1,
  name: 'EPSON',
  address: '',
  activated: true,
  station: 'counter',
  paper_width: 58,
  copies: 1,
  resolvedDevice: 'EPSON TM',
};

const missing: ResolvedPrinter = { ...printer, resolvedDevice: null };

describe('INSTRUMENTS', () => {
  it('names the three with distinct names, and none of them is just "Teste"', () => {
    expect(INSTRUMENTS.map(copy => copy.id)).toEqual(['test-receipt', 'check', 'measure']);
    expect(INSTRUMENTS.map(copy => copy.name)).toEqual([
      'Comprovante de teste',
      'Página de teste',
      'Página de medição',
    ]);
    expect(new Set(INSTRUMENTS.map(copy => copy.name)).size).toBe(3);
    expect(INSTRUMENTS.map(copy => copy.name)).not.toContain('Teste');
  });

  it('says of each one what it proves and where the paper comes from', () => {
    INSTRUMENTS.forEach(copy => {
      expect(copy.proves).not.toBe('');
      expect(copy.paper).not.toBe('');
    });
    expect(instrumentCopy('test-receipt').paper).toContain('servidor');
    expect(instrumentCopy('check').paper).toContain('neste computador');
    expect(instrumentCopy('measure').paper).toContain('neste computador');
  });
});

describe('statusMessage', () => {
  it('is empty and muted when nothing was sent', () => {
    expect(statusMessage({ phase: 'idle' }, 'check', 'EPSON')).toEqual({ text: '', icon: null, tone: 'muted' });
  });

  it('is empty for the instruments the answer is not about', () => {
    const status = { phase: 'sending', instrument: 'measure' } as const;

    expect(statusMessage(status, 'check', 'EPSON')).toEqual({ text: '', icon: null, tone: 'muted' });
    expect(statusMessage(status, 'test-receipt', 'EPSON')).toEqual({ text: '', icon: null, tone: 'muted' });
  });

  it('names the instrument being sent, and the printer', () => {
    expect(statusMessage({ phase: 'sending', instrument: 'test-receipt' }, 'test-receipt', 'EPSON')).toEqual({
      text: 'Enviando o comprovante de teste para EPSON…',
      icon: 'progress_activity',
      tone: 'working',
    });
    expect(statusMessage({ phase: 'sending', instrument: 'check' }, 'check', 'EPSON').text).toBe(
      'Enviando a página de teste para EPSON…'
    );
    expect(statusMessage({ phase: 'sending', instrument: 'measure' }, 'measure', 'EPSON').text).toBe(
      'Enviando a página de medição para EPSON…'
    );
  });

  it('says sent, with the time, and asks to check the right piece of paper', () => {
    expect(statusMessage({ phase: 'done', instrument: 'check', at: '15:42' }, 'check', 'EPSON')).toEqual({
      text: 'Enviado às 15:42. Confira se a página saiu.',
      icon: 'check_circle',
      tone: 'ok',
    });
    expect(
      statusMessage({ phase: 'done', instrument: 'test-receipt', at: '15:42' }, 'test-receipt', 'EPSON').text
    ).toBe('Enviado às 15:42. Confira se o comprovante saiu.');
  });

  it('never says "impresso" for what was only queued', () => {
    const texts = INSTRUMENTS.flatMap(copy => [
      statusMessage({ phase: 'sending', instrument: copy.id }, copy.id, 'EPSON').text,
      statusMessage({ phase: 'done', instrument: copy.id, at: '15:42' }, copy.id, 'EPSON').text,
    ]);

    texts.forEach(text => expect(text).not.toMatch(/\bimpress/i));
  });

  it('carries the cause of a failure', () => {
    expect(statusMessage({ phase: 'failed', instrument: 'check', reason: 'disco cheio' }, 'check', 'EPSON')).toEqual({
      text: 'Não foi possível enviar: disco cheio.',
      icon: 'error',
      tone: 'err',
    });
  });
});

describe('buttonLabel', () => {
  it('is the name of each instrument, and changes only on the one being sent', () => {
    expect(buttonLabel('test-receipt', { phase: 'idle' })).toBe('Imprimir comprovante de teste');
    expect(buttonLabel('check', { phase: 'idle' })).toBe('Imprimir página de teste');
    expect(buttonLabel('measure', { phase: 'idle' })).toBe('Imprimir página de medição');
    expect(buttonLabel('check', { phase: 'sending', instrument: 'check' })).toBe('Imprimindo…');
    expect(buttonLabel('measure', { phase: 'sending', instrument: 'check' })).toBe('Imprimir página de medição');
    expect(buttonLabel('check', { phase: 'done', instrument: 'check', at: '1' })).toBe('Imprimir página de teste');
    expect(buttonLabel('check', { phase: 'failed', instrument: 'check', reason: 'x' })).toBe(
      'Imprimir página de teste'
    );
  });
});

describe('unavailableReason', () => {
  it('only the test receipt is unavailable without a matching device, and it says why', () => {
    const reason = unavailableReason('test-receipt', missing, true);

    expect(reason).toContain('Não sai nesta máquina');
    expect(reason).toContain('EPSON');
    expect(unavailableReason('check', missing, true)).toBeNull();
    expect(unavailableReason('measure', missing, true)).toBeNull();
  });

  it('does not accuse when the device matches, or when the computer printers could not be read', () => {
    expect(unavailableReason('test-receipt', printer, true)).toBeNull();
    expect(unavailableReason('test-receipt', missing, false)).toBeNull();
  });
});

describe('selectedPrinter', () => {
  const other = { ...printer, id: 2 };

  it('is the chosen one, the first when none is chosen or it left the list, null for an empty list', () => {
    expect(selectedPrinter([printer, other], 2)).toBe(other);
    expect(selectedPrinter([printer, other], null)).toBe(printer);
    expect(selectedPrinter([printer, other], 9)).toBe(printer);
    expect(selectedPrinter([], 1)).toBeNull();
  });
});

describe('isMissing', () => {
  it('accuses only when the computer printers were read and none matches', () => {
    expect(isMissing(missing, true)).toBe(true);
    expect(isMissing(missing, false)).toBe(false);
    expect(isMissing(printer, true)).toBe(false);
  });
});

describe('toRequest', () => {
  it('translates the sector, carries roll and device, and says which page it is', () => {
    expect(toRequest(printer, 'check')).toEqual({
      printerName: 'EPSON',
      stationLabel: 'Balcão',
      paperWidth: 58,
      deviceName: 'EPSON TM',
      purpose: 'check',
    });
    expect(toRequest({ ...printer, station: null, resolvedDevice: null }, 'measure')).toEqual(
      expect.objectContaining({ stationLabel: 'Sem setor', deviceName: null, purpose: 'measure' })
    );
  });
});

describe('paperPixels', () => {
  it('is 240 for the wide roll and proportional for the narrow one', () => {
    expect(paperPixels(80)).toBe(240);
    expect(paperPixels(58)).toBe(174);
  });
});
