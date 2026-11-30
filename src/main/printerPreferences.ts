import { app } from 'electron';
import path from 'node:path';
import { isSameDeviceName } from 'shared/printerMatch';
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
// printer is automatic again, and the rest survive: the file is editable by hand (spec 95, RN-13).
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

// null removes the entry (back to automatic). Read-modify-write over the object on disk: an unknown root key,
// the other devices, their entries this version cannot read and any other field of the entry being written are
// kept as they were, because a write is not the place to destroy a hand edit. A width outside the range is
// refused, not clamped (RN-13). A file that is there but could not be read is refused too: starting over from {}
// would erase every other printer, which is a receipt cut again with nothing on screen to say why. One that was
// read but is not JSON is started over — the write is the only way out of it.
// Resolves to the map that now applies, which is what the screen adopts.
// O read-modify-write que os dois writers compartilham: `mutate` recebe o que já estava gravado para este
// dispositivo (sob qualquer grafia) e devolve a entrada nova, ou null para remover.
function writeDeviceEntry(deviceName: string, mutate: (previous: JsonObject) => JsonObject | null): PrinterPreferences {
  if (deviceName === '') {
    throw new Error(`${SCOPE}: the device name is empty`);
  }

  const read = readJsonObjectFile(preferencesPath(), SCOPE);

  if (read.status === 'unreadable') {
    throw new Error(`${SCOPE}: the file exists but could not be read; not overwriting it`);
  }

  const stored = read.status === 'ok' ? read.value : {};
  const devices: JsonObject = isJsonObject(stored.devices) ? { ...stored.devices } : {};
  let previous: JsonObject = {};

  // The same device under another spelling is the same entry (RN-02): it is replaced, never duplicated.
  for (const name of Object.keys(devices)) {
    if (isSameDeviceName(name, deviceName)) {
      const entry = devices[name];
      previous = isJsonObject(entry) ? { ...previous, ...entry } : previous;
      delete devices[name];
    }
  }

  const next = mutate(previous);

  if (next !== null) {
    devices[deviceName] = next;
  }

  // Indented, unlike ui-preferences.json: support reads and edits this one by hand on the PDV.
  writeFileAtomic(preferencesPath(), `${JSON.stringify({ ...stored, devices }, null, 2)}\n`);

  return validDevices(devices);
}

// Substituição do mapa de dispositivos, e não merge entrada por entrada (spec 109, RN-02): o arquivo deixou
// de ser configuração e passou a ser projeção do cadastro da delivery-api. Desligar o ajuste no painel tem de
// apagar a entrada no PDV, e um merge deixaria para sempre a entrada que ninguém mais escreve — o comprovante
// continuaria saindo na largura antiga sem nada no painel explicando por quê. O preço, escrito na RN-02: o
// arquivo não é mais caminho de conserto editável à mão (spec 95, RN-13); uma edição manual vale até a
// próxima sincronização. As chaves de raiz desconhecidas continuam preservadas, e um arquivo que existe e não
// pôde ser lido continua recusado, como nas outras escritas.
// Entrada fora da faixa é descartada com logger.warn, não ajustada (RN-06): valor ajustado em silêncio é
// comprovante cortado em silêncio. Devolve o mapa que passou a valer, que é o que a tela adota.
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

export function writePrinterUsefulWidth(deviceName: string, usefulWidthMm: number | null): PrinterPreferences {
  if (usefulWidthMm !== null && !isUsefulWidthMm(usefulWidthMm)) {
    throw new Error(`${SCOPE}: useful width out of range: ${String(usefulWidthMm)}`);
  }

  // Sem largura, a entrada sai inteira: é ela que faz a entrada existir, e a altura sozinha não muda nada
  // (spec 101, RN-01).
  return writeDeviceEntry(deviceName, previous => (usefulWidthMm === null ? null : { ...previous, usefulWidthMm }));
}

// A altura só existe dentro de uma entrada que já tem largura útil (spec 101, RN-01): sem ela a geometria não
// é explícita e a altura não teria efeito, então gravá-la seria configuração que não configura nada.
export function writePrinterPageHeight(deviceName: string, pageHeightMm: number | null): PrinterPreferences {
  if (pageHeightMm !== null && !isPageHeightMm(pageHeightMm)) {
    throw new Error(`${SCOPE}: page height out of range: ${String(pageHeightMm)}`);
  }

  return writeDeviceEntry(deviceName, previous => {
    if (!isUsefulWidthMm(previous.usefulWidthMm)) {
      throw new Error(`${SCOPE}: no useful width saved for this device; nothing to apply the height to`);
    }

    if (pageHeightMm === null) {
      const next = { ...previous };
      delete next.pageHeightMm;

      return next;
    }

    return { ...previous, pageHeightMm };
  });
}

// Read on every call, no cache: the file is tiny, and a width saved on the screen applies to the next receipt
// with no invalidation channel (spec 95, plan).
export function printerPreferenceFor(deviceName: string | null | undefined): PrinterPreference | undefined {
  return findPrinterPreference(readPrinterPreferences(), deviceName);
}
