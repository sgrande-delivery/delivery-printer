import { app } from 'electron';
import path from 'node:path';
import { findPrinterPreference, isPageHeightMm, isUsefulWidthMm } from 'shared/printerGeometry';
import type { PrinterPreference, PrinterPreferences } from 'shared/printerGeometry';
import { writeFileAtomic } from './atomicFile';
import { isJsonObject, readJsonObject, readJsonObjectFile, type JsonObject } from './jsonObjectFile';
import { logger } from './logger';

// Its own file, not ui-preferences.json (spec 95, RN-01): what lives here changes how every receipt is laid
// out, and it is read on the print path. On disk: { "devices": { "<Windows device>": { "usefulWidthMm": 72 } } },
// an object at the root so a later printer preference needs no migration.
export const PRINTER_PREFERENCES_FILE = 'printer-preferences.json';

const SCOPE = 'printer-preferences';

function preferencesPath(): string {
  return path.join(app.getPath('userData'), PRINTER_PREFERENCES_FILE);
}

type InvalidEntry = (deviceName: string, entry: unknown) => void;

function validDevices(devices: JsonObject, onInvalid?: InvalidEntry): PrinterPreferences {
  const result: PrinterPreferences = {};

  for (const [deviceName, entry] of Object.entries(devices)) {
    const width = isJsonObject(entry) ? entry.usefulWidthMm : undefined;

    // An empty key can only come from a hand edit, and it would match a print with an empty device name.
    if (deviceName !== '' && isUsefulWidthMm(width)) {
      const height = isJsonObject(entry) ? entry.pageHeightMm : undefined;

      // Altura ilegível derruba só o campo (spec 101, RN-03): derrubar a entrada deixaria a impressora
      // automática e devolveria o corte à direita que a largura útil conserta.
      result[deviceName] = isPageHeightMm(height)
        ? { usefulWidthMm: width, pageHeightMm: height }
        : { usefulWidthMm: width };
    } else {
      onInvalid?.(deviceName, entry);
    }
  }

  return result;
}

// Never throws and never writes (readJsonObjectFile). An entry the file cannot vouch for is dropped, so that
// printer is automatic again, and the rest survive: um arquivo meio corrompido não derruba as outras
// impressoras até a próxima sincronização reescrevê-lo (spec 109, RN-02).
export function readPrinterPreferences(): PrinterPreferences {
  const devices = readJsonObject(preferencesPath(), SCOPE)?.devices;

  if (devices === undefined) {
    return {};
  }

  if (!isJsonObject(devices)) {
    logger.warn(`${SCOPE}: "devices" is not an object, every printer is automatic`);

    return {};
  }

  return validDevices(devices, (deviceName, entry) =>
    logger.warn(`${SCOPE}: invalid useful width, the printer stays automatic`, { deviceName, entry })
  );
}

// Substituição do mapa de dispositivos, e não merge entrada por entrada (spec 109, RN-02): o arquivo deixou
// de ser configuração e passou a ser projeção do cadastro da delivery-api. Desligar o ajuste no painel tem de
// apagar a entrada no PDV, e um merge deixaria para sempre a entrada que ninguém mais escreve — o comprovante
// continuaria saindo na largura antiga sem nada no painel explicando por quê. O preço, escrito na RN-02: o
// arquivo não é mais caminho de conserto editável à mão (spec 95, RN-13); uma edição manual vale até a
// próxima sincronização. As chaves de raiz desconhecidas continuam preservadas, e um arquivo que existe e não
// pôde ser lido continua recusado, como nas outras escritas.
// Entrada fora da faixa é descartada com logger.warn, não ajustada (RN-06): valor ajustado em silêncio é
// comprovante cortado em silêncio. Devolve o mapa que passou a valer, que é o que a sincronização registra no log.
export function writePrinterPreferences(devices: PrinterPreferences): PrinterPreferences {
  const read = readJsonObjectFile(preferencesPath(), SCOPE);

  if (read.status === 'unreadable') {
    throw new Error(`${SCOPE}: the file exists but could not be read; not overwriting it`);
  }

  const stored = read.status === 'ok' ? read.value : {};
  const next = validDevices(devices, (deviceName, entry) =>
    logger.warn(`${SCOPE}: invalid entry from the registration, it is not cached`, { deviceName, entry })
  );

  writeFileAtomic(preferencesPath(), `${JSON.stringify({ ...stored, devices: next }, null, 2)}\n`);

  return next;
}

// Read on every call, no cache: the file is tiny, and a width the sync has just written applies to the next
// receipt with no invalidation channel (spec 95, plan). É este ponto que mantém a impressão fora da rede
// (spec 109, RN-03): com a API fora do ar, vale a geometria da última sincronização.
export function printerPreferenceFor(deviceName: string | null | undefined): PrinterPreference | undefined {
  return findPrinterPreference(readPrinterPreferences(), deviceName);
}
