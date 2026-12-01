import { beforeEach, describe, expect, it, vi } from 'vitest';
import { savePrinterFontSizes } from '../printerGeometry';
import type { ResolvedPrinter } from 'renderer/hooks/usePrinters';
import { FONT_SIZE_MAX_PX, FONT_SIZE_MIN_PX, fontSizeOptions } from 'shared/printerFontSize';

const mocks = vi.hoisted(() => ({ updatePrinter: vi.fn() }));

vi.mock('renderer/services/printers', () => ({ updatePrinter: mocks.updatePrinter }));

function printer(overrides: Partial<ResolvedPrinter> = {}): ResolvedPrinter {
  return {
    id: 7,
    name: 'Cozinha',
    address: 'Rua A, 1',
    activated: true,
    station: 'kitchen',
    paper_width: 80,
    copies: 2,
    useful_width_mm: 72,
    page_height_mm: null,
    resolvedDevice: 'Cozinha',
    ...overrides,
  };
}

describe('o conjunto fechado', () => {
  it('é o mesmo que as duas telas oferecem', () => {
    expect(fontSizeOptions()).toEqual([12, 14, 16, 18, 20, 22, 24]);
  });

  // A régua da delivery-api é 8 a 32: ela é guarda contra o absurdo, não o que a tela oferece. Se o conjunto
  // crescer além dela, a tela passa a oferecer um valor que o servidor recusa com 422.
  it('cabe dentro da régua do servidor', () => {
    expect(FONT_SIZE_MIN_PX).toBeGreaterThanOrEqual(8);
    expect(FONT_SIZE_MAX_PX).toBeLessThanOrEqual(32);
  });
});

describe('savePrinterFontSizes', () => {
  beforeEach(() => {
    mocks.updatePrinter.mockReset();
    mocks.updatePrinter.mockResolvedValue(undefined);
  });

  it('manda o registro inteiro, com as três chaves da fonte', async () => {
    await savePrinterFontSizes(printer(), 16, 20, 10);

    const [id, payload] = mocks.updatePrinter.mock.calls[0];

    expect(id).toBe(7);
    expect(payload).toMatchObject({
      name: 'Cozinha',
      address: 'Rua A, 1',
      activated: true,
      copies: 2,
      paper_width: 80,
      station: 'kitchen',
      font_size_px: 16,
      bill_font_size_px: 20,
      shipment_font_size_px: 10,
    });
  });

  // A área imprimível volta como está: salvar fonte não pode desfazer o ajuste que o suporte fez no painel.
  it('preserva a área imprimível gravada', async () => {
    await savePrinterFontSizes(printer({ useful_width_mm: 72, page_height_mm: 500 }), 16, null, null);

    expect(mocks.updatePrinter.mock.calls[0][1]).toMatchObject({
      useful_width_mm: 72,
      page_height_mm: 500,
    });
  });

  /**
   * Desligar o geral desliga as exceções: exceção sobre uma impressora que não define tamanho nenhum herdaria
   * da loja no papel e continuaria marcada na tela, dizendo o que não acontece.
   */
  it('zera as exceções quando o geral é desligado', async () => {
    await savePrinterFontSizes(printer(), null, 20, 10);

    expect(mocks.updatePrinter.mock.calls[0][1]).toMatchObject({
      font_size_px: null,
      bill_font_size_px: null,
      shipment_font_size_px: null,
    });
  });

  it('deixa uma exceção nula passar com o geral ligado', async () => {
    await savePrinterFontSizes(printer(), 16, null, 10);

    expect(mocks.updatePrinter.mock.calls[0][1]).toMatchObject({
      font_size_px: 16,
      bill_font_size_px: null,
      shipment_font_size_px: 10,
    });
  });
});
