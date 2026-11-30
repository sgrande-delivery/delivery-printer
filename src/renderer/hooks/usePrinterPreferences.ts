import { useEffect, useState } from 'react';
import { log } from 'renderer/services/log';
import type { PrinterPreferences } from 'shared/printerGeometry';

interface PrinterPreferencesState {
  // Every Windows device with a useful width in force on this machine. {} until the first read lands.
  preferences: PrinterPreferences;
}

// Leitura só. A área imprimível é do cadastro desde a spec 109 (RN-01), e o arquivo é a projeção da última
// sincronização (RN-02): quem escreve é a sincronização, por `setPrinterPreferences`, com o mapa inteiro. A
// tela lê isto para dizer o que está EM VIGOR nesta máquina, que é o que separa "o painel já tem o valor novo"
// de "esta máquina já o adotou".
// One screen reads this (the printers screen), so no shared store.
export function usePrinterPreferences(): PrinterPreferencesState {
  const [preferences, setPreferences] = useState<PrinterPreferences>({});

  useEffect(() => {
    let alive = true;

    window.electron
      .printerPreferences()
      .then(read => {
        if (alive) {
          setPreferences(read);
        }
      })
      .catch((err: unknown) => {
        // The print would treat an unreadable file the same way: every printer automatic.
        log.error('read printer preferences failed', err);
      });

    return () => {
      alive = false;
    };
  }, []);

  return { preferences };
}
