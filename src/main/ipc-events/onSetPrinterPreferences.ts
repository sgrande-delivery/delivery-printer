import type { IpcMainInvokeEvent } from 'electron';
import { describeError } from 'shared/describeError';
import type { PrinterPreferences } from 'shared/printerGeometry';
import { isJsonObject } from '../jsonObjectFile';
import { logger } from '../logger';
import { writePrinterPreferences } from '../printerPreferences';

// The renderer is untyped at runtime, so the shape is checked at the border: a map whose every value is an
// object. The RANGE of each entry is deliberately NOT checked here — it is the write that drops the entry it
// cannot vouch for, with a warning (spec 109, RN-06). One printer with a width the API should never have sent
// must not keep the whole restaurant from caching the others.
function isPreferencesMap(value: unknown): value is PrinterPreferences {
  return isJsonObject(value) && Object.values(value).every(entry => isJsonObject(entry));
}

// Rejects a malformed map (nothing is written then) and a write that failed, which is also logged.
export function onSetPrinterPreferences(_event: IpcMainInvokeEvent, devices: unknown): PrinterPreferences {
  if (!isPreferencesMap(devices)) {
    throw new Error('invalid printer preferences request');
  }

  try {
    return writePrinterPreferences(devices);
  } catch (err: unknown) {
    logger.error('printer-preferences: could not save the preferences from the registration', {
      deviceNames: Object.keys(devices),
      ...describeError(err),
    });
    throw err;
  }
}
