import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { usePrinterPreferences } from '../usePrinterPreferences';

describe('usePrinterPreferences', () => {
  beforeEach(() => {
    vi.mocked(window.electron.printerPreferences).mockReset().mockResolvedValue({});
    vi.mocked(window.electron.log).mockClear();
  });

  it('reads what is in force on this machine when it mounts', async () => {
    vi.mocked(window.electron.printerPreferences).mockResolvedValue({ 'EPSON TM-T20': { usefulWidthMm: 72 } });

    const { result } = renderHook(() => usePrinterPreferences());

    await waitFor(() => expect(result.current.preferences).toEqual({ 'EPSON TM-T20': { usefulWidthMm: 72 } }));
  });

  it('stays automatic and logs when the read fails, like the print would', async () => {
    vi.mocked(window.electron.printerPreferences).mockRejectedValue(new Error('boom'));

    const { result } = renderHook(() => usePrinterPreferences());

    await waitFor(() =>
      expect(window.electron.log).toHaveBeenCalledWith('error', 'read printer preferences failed', expect.anything())
    );
    expect(result.current.preferences).toEqual({});
  });

  // Spec 109: o arquivo é projeção do cadastro, e quem o escreve é a sincronização (setPrinterPreferences).
  // Este hook não escreve mais nada, e é o que impede a tela de voltar a gravar em disco por conta própria.
  it('offers no writer at all', () => {
    const { result } = renderHook(() => usePrinterPreferences());

    expect(Object.keys(result.current)).toEqual(['preferences']);
  });
});
