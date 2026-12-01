import { beforeEach, describe, expect, it, vi } from 'vitest';
import { backfillCandidates, savePrinterGeometry, toPreferences } from '../printerGeometry';
import type { ResolvedPrinter } from 'renderer/hooks/usePrinters';
import type { PrinterPreferences } from 'shared/printerGeometry';

// vi.hoisted, e não um vi.fn() criado dentro da factory: cada vi.resetModules() do freshSync roda a factory de
// novo, e um espião novo por execução deixaria as asserções olhando o espião da execução anterior.
const mocks = vi.hoisted(() => ({ updatePrinter: vi.fn() }));

vi.mock('renderer/services/printers', () => ({ updatePrinter: mocks.updatePrinter }));

function printer(overrides: Partial<ResolvedPrinter> = {}): ResolvedPrinter {
  return {
    id: 1,
    name: 'Cozinha',
    address: '',
    activated: true,
    station: 'kitchen',
    paper_width: 80,
    copies: 1,
    useful_width_mm: null,
    page_height_mm: null,
    resolvedDevice: 'Cozinha',
    ...overrides,
  };
}

// Um módulo novo por teste: a guarda do backfill é de módulo, porque ele roda uma vez por execução do app.
async function freshSync(): Promise<typeof import('../printerGeometry').syncPrinterGeometry> {
  vi.resetModules();

  const module = await import('../printerGeometry');

  return module.syncPrinterGeometry;
}

describe('toPreferences', () => {
  it('projects the width and the height of the registration', () => {
    expect(toPreferences([printer({ useful_width_mm: 72, page_height_mm: 600 })])).toEqual({
      Cozinha: { usefulWidthMm: 72, pageHeightMm: 600 },
    });
  });

  it('leaves the height out when the registration has only the width', () => {
    expect(toPreferences([printer({ useful_width_mm: 72 })])).toEqual({ Cozinha: { usefulWidthMm: 72 } });
  });

  // RN-05: sem valor no cadastro a impressora continua automática, e automática é a ausência de entrada.
  it('leaves no entry for a registration with a null width', () => {
    expect(toPreferences([printer({ useful_width_mm: null, page_height_mm: null })])).toEqual({});
  });

  // RN-07: a altura só existe dentro de uma entrada que tem largura, senão não há pageSize em que ela valha.
  it('drops a height that comes with a null width', () => {
    expect(toPreferences([printer({ useful_width_mm: null, page_height_mm: 600 })])).toEqual({});
  });

  it('skips a registration that matches no device on this machine', () => {
    expect(toPreferences([printer({ useful_width_mm: 72, resolvedDevice: null })])).toEqual({});
  });

  // Spec 95, RN-02: dois cadastros podem apontar para um dispositivo, e o cache tem uma entrada só.
  it('keeps the smallest width when two registrations resolve the same device', () => {
    const preferences = toPreferences([
      printer({ id: 1, useful_width_mm: 72 }),
      printer({ id: 2, name: 'cozinha', useful_width_mm: 70, resolvedDevice: 'Cozinha' }),
    ]);

    expect(preferences).toEqual({ Cozinha: { usefulWidthMm: 70 } });
  });

  it('keeps the smallest width whatever the order the registrations come in', () => {
    const preferences = toPreferences([
      printer({ id: 1, useful_width_mm: 70 }),
      printer({ id: 2, useful_width_mm: 72 }),
    ]);

    expect(preferences).toEqual({ Cozinha: { usefulWidthMm: 70 } });
  });

  // RN-06: `api.get<Printer[]>` é afirmação, não prova, e valor ajustado em silêncio é comprovante cortado
  // em silêncio.
  it('refuses a width outside the range instead of clamping it', () => {
    expect(toPreferences([printer({ useful_width_mm: 999 })])).toEqual({});
    expect(toPreferences([printer({ useful_width_mm: 10 })])).toEqual({});
    expect(toPreferences([printer({ useful_width_mm: 72.5 })])).toEqual({});
  });

  it('refuses a height outside the range and keeps the width', () => {
    expect(toPreferences([printer({ useful_width_mm: 72, page_height_mm: 10 })])).toEqual({
      Cozinha: { usefulWidthMm: 72 },
    });
    expect(toPreferences([printer({ useful_width_mm: 72, page_height_mm: 5000 })])).toEqual({
      Cozinha: { usefulWidthMm: 72 },
    });
  });

  // Zero não é "desligado": seria uma largura de 0 mm, e a faixa a recusa como qualquer outro valor fora dela.
  it('refuses a zero width', () => {
    expect(toPreferences([printer({ useful_width_mm: 0 })])).toEqual({});
  });

  it('ignores a width the response did not bring at all', () => {
    expect(toPreferences([printer({ useful_width_mm: undefined, page_height_mm: undefined })])).toEqual({});
  });
});

describe('savePrinterGeometry', () => {
  beforeEach(() => {
    mocks.updatePrinter.mockReset().mockResolvedValue(undefined);
  });

  // RN-14: os campos `sometimes` do UpdatePrinterRequest resetam quando omitidos, então um corpo parcial
  // reativaria impressora que o operador desligou.
  it('sends the whole record with the pair of keys', async () => {
    await savePrinterGeometry(printer({ station: 'bar', copies: 2, activated: false }), 72, 3000);

    expect(mocks.updatePrinter).toHaveBeenCalledWith(1, {
      name: 'Cozinha',
      address: '',
      activated: false,
      copies: 2,
      paper_width: 80,
      station: 'bar',
      useful_width_mm: 72,
      page_height_mm: 3000,
      font_size_px: null,
      bill_font_size_px: null,
      shipment_font_size_px: null,
    });
  });

  // RN-07: a API avalia "altura não nula exige largura não nula" sobre o estado DEPOIS do PUT, então limpar só
  // a largura num cadastro com altura gravada é 422. Desligar é mandar o par nulo no mesmo corpo.
  it('nulls the height together with the width', async () => {
    await savePrinterGeometry(printer({ useful_width_mm: 72, page_height_mm: 3000 }), null, 3000);

    expect(mocks.updatePrinter).toHaveBeenCalledWith(
      1,
      expect.objectContaining({ useful_width_mm: null, page_height_mm: null })
    );
  });

  it('lets the failure through, so the screen can say it', async () => {
    mocks.updatePrinter.mockRejectedValue(new Error('422'));

    await expect(savePrinterGeometry(printer(), 72, null)).rejects.toThrow('422');
  });
});

describe('backfillCandidates', () => {
  const cached: PrinterPreferences = { Cozinha: { usefulWidthMm: 72, pageHeightMm: 600 } };

  it('takes the registration with a null width on the server and a value in the cache', () => {
    const candidates = backfillCandidates([printer()], cached);

    expect(candidates).toHaveLength(1);
    expect(candidates[0].deviceName).toBe('Cozinha');
    expect(candidates[0].preference).toEqual({ usefulWidthMm: 72, pageHeightMm: 600 });
  });

  it('matches the cached device however it is spelled, like the print does', () => {
    expect(backfillCandidates([printer({ resolvedDevice: 'COZINHA' })], cached)).toHaveLength(1);
  });

  // RF-03: cadastro que já tem valor no servidor nunca é sobrescrito pelo arquivo.
  it('leaves out a registration that already has a width on the server', () => {
    expect(backfillCandidates([printer({ useful_width_mm: 58 })], cached)).toEqual([]);
  });

  // Valor fora da faixa no servidor também é "o cadastro já respondeu": o arquivo não o corrige.
  it('leaves out a registration whose server value is out of range', () => {
    expect(backfillCandidates([printer({ useful_width_mm: 999 })], cached)).toEqual([]);
  });

  it('leaves out a registration with nothing cached for its device', () => {
    expect(backfillCandidates([printer({ resolvedDevice: 'Balcão' })], cached)).toEqual([]);
  });

  it('leaves out a registration that matches no device on this machine', () => {
    expect(backfillCandidates([printer({ resolvedDevice: null })], cached)).toEqual([]);
  });
});

describe('syncPrinterGeometry', () => {
  beforeEach(() => {
    mocks.updatePrinter.mockReset().mockResolvedValue(undefined);
    vi.mocked(window.electron.printerPreferences).mockReset().mockResolvedValue({});
    vi.mocked(window.electron.setPrinterPreferences).mockClear();
    vi.mocked(window.electron.log).mockClear();
  });

  it('writes the projected map to the main process and reports it synced', async () => {
    const sync = await freshSync();

    await expect(sync([printer({ useful_width_mm: 72 })])).resolves.toBe('synced');

    expect(window.electron.setPrinterPreferences).toHaveBeenCalledWith({ Cozinha: { usefulWidthMm: 72 } });
  });

  it('writes an empty map when no registration has a width, which clears the file', async () => {
    const sync = await freshSync();

    await sync([printer()]);

    expect(window.electron.setPrinterPreferences).toHaveBeenCalledWith({});
  });

  // RF-09: uma linha por sincronização que mudou algo, com cadastro, dispositivo, milímetros e origem.
  it('logs what changed, with the registration and the device', async () => {
    const sync = await freshSync();

    await sync([printer({ useful_width_mm: 72 })]);

    expect(window.electron.log).toHaveBeenCalledWith('info', 'printer geometry synced', {
      source: 'api',
      changes: [{ printerId: 1, printerName: 'Cozinha', deviceName: 'Cozinha', usefulWidthMm: 72, pageHeightMm: null }],
    });
  });

  // RN-02: desligar o ajuste no painel apaga a entrada no PDV, e a linha de log é o que diz que apagou.
  it('logs the entry that left the cache, so support sees the adjustment being turned off', async () => {
    vi.mocked(window.electron.printerPreferences).mockResolvedValue({ Balcao: { usefulWidthMm: 58 } });
    const sync = await freshSync();

    await sync([printer({ useful_width_mm: 72 })]);

    expect(window.electron.log).toHaveBeenCalledWith('info', 'printer geometry synced', {
      source: 'api',
      changes: [
        { printerId: 1, printerName: 'Cozinha', deviceName: 'Cozinha', usefulWidthMm: 72, pageHeightMm: null },
        { printerId: null, printerName: null, deviceName: 'Balcao', usefulWidthMm: null, pageHeightMm: null },
      ],
    });
  });

  it('does not log when nothing changed, so every window focus does not write a line', async () => {
    vi.mocked(window.electron.printerPreferences).mockResolvedValue({ Cozinha: { usefulWidthMm: 72 } });
    const sync = await freshSync();

    await sync([printer({ useful_width_mm: 72 })]);

    expect(window.electron.log).not.toHaveBeenCalledWith('info', 'printer geometry synced', expect.anything());
  });

  it('keeps projecting when the cache cannot be read, and logs it', async () => {
    vi.mocked(window.electron.printerPreferences).mockRejectedValue(new Error('unreadable'));
    const sync = await freshSync();

    await expect(sync([printer({ useful_width_mm: 72 })])).resolves.toBe('synced');

    expect(window.electron.setPrinterPreferences).toHaveBeenCalledWith({ Cozinha: { usefulWidthMm: 72 } });
    expect(window.electron.log).toHaveBeenCalledWith('error', 'read printer preferences failed', expect.anything());
  });

  describe('the backfill', () => {
    beforeEach(() => {
      vi.mocked(window.electron.printerPreferences).mockResolvedValue({
        Cozinha: { usefulWidthMm: 72, pageHeightMm: 600 },
      });
    });

    it('sends the WHOLE record plus the cached geometry, and does not write the cache in that pass', async () => {
      const sync = await freshSync();

      await expect(sync([printer({ station: 'bar', copies: 2, activated: false })])).resolves.toBe('backfilled');

      expect(mocks.updatePrinter).toHaveBeenCalledWith(1, {
        name: 'Cozinha',
        address: '',
        activated: false,
        copies: 2,
        paper_width: 80,
        station: 'bar',
        useful_width_mm: 72,
        page_height_mm: 600,
        font_size_px: null,
        bill_font_size_px: null,
        shipment_font_size_px: null,
      });
      // Escrever a projeção aqui apagaria do arquivo justamente a largura que o backfill está salvando.
      expect(window.electron.setPrinterPreferences).not.toHaveBeenCalled();
    });

    it('runs once per app run: a second sync with the same candidate writes the cache instead', async () => {
      const sync = await freshSync();

      await sync([printer()]);
      await expect(sync([printer()])).resolves.toBe('synced');

      expect(mocks.updatePrinter).toHaveBeenCalledTimes(1);
      expect(window.electron.setPrinterPreferences).toHaveBeenCalledTimes(1);
    });

    it('logs each registration it filled, with the backfill as the source', async () => {
      const sync = await freshSync();

      await sync([printer()]);

      expect(window.electron.log).toHaveBeenCalledWith('info', 'printer geometry synced', {
        source: 'backfill',
        changes: [
          { printerId: 1, printerName: 'Cozinha', deviceName: 'Cozinha', usefulWidthMm: 72, pageHeightMm: 600 },
        ],
      });
    });

    it('keeps going when one registration fails, and logs the one that did', async () => {
      vi.mocked(window.electron.printerPreferences).mockResolvedValue({
        Cozinha: { usefulWidthMm: 72 },
        Balcão: { usefulWidthMm: 58 },
      });
      mocks.updatePrinter.mockRejectedValueOnce(new Error('422'));
      const sync = await freshSync();

      await sync([printer({ id: 1 }), printer({ id: 2, name: 'Balcão', resolvedDevice: 'Balcão' })]);

      expect(mocks.updatePrinter).toHaveBeenCalledTimes(2);
      expect(window.electron.log).toHaveBeenCalledWith(
        'error',
        'printer geometry backfill failed',
        expect.objectContaining({ printerId: 1, deviceName: 'Cozinha' })
      );
    });

    it('sends no height when the cached entry has only the width', async () => {
      vi.mocked(window.electron.printerPreferences).mockResolvedValue({ Cozinha: { usefulWidthMm: 72 } });
      const sync = await freshSync();

      await sync([printer()]);

      expect(mocks.updatePrinter).toHaveBeenCalledWith(1, expect.objectContaining({ page_height_mm: null }));
    });

    it('does not run, and syncs, when the server already has the value', async () => {
      const sync = await freshSync();

      await expect(sync([printer({ useful_width_mm: 58 })])).resolves.toBe('synced');

      expect(mocks.updatePrinter).not.toHaveBeenCalled();
      expect(window.electron.setPrinterPreferences).toHaveBeenCalledWith({ Cozinha: { usefulWidthMm: 58 } });
    });
  });
});
