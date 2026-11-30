import { contextBridge, ipcRenderer } from 'electron';
import type { EnqueueRequest, EnqueueResult, PrintJobSummary, TestPrintRequest } from 'shared/printQueue';
import type { WindowsPrinter } from 'shared/windowsPrinter';
import type { PrinterPreferences } from 'shared/printerGeometry';
import { EVENT_CHANNELS, INVOKE_CHANNELS, SEND_CHANNELS } from 'shared/ipcChannels';
import type { UpdateState } from 'shared/appUpdate';
import { themeFromArgv } from 'shared/uiTheme';
import type { ResolvedTheme, ThemePreference, UiThemeState } from 'shared/uiTheme';

type RawPrint = {
  content: string;
  copies: number;
  deviceName: string | null;
  id: string;
};

const electronHandler = {
  // The app ships for both ia32 and x64, so the UI reads the real architecture
  // instead of assuming one.
  arch: process.arch,

  rawPrint: (payload: RawPrint): Promise<void> => ipcRenderer.invoke(INVOKE_CHANNELS.rawPrint, payload),

  // Resolves to [] when the machine has none or the spooler fails; it never rejects.
  listPrinters: (): Promise<WindowsPrinter[]> => ipcRenderer.invoke(INVOKE_CHANNELS.listPrinters),

  enqueue: (request: EnqueueRequest): Promise<EnqueueResult> => ipcRenderer.invoke(INVOKE_CHANNELS.enqueue, request),

  // Queues a diagnostic page for one registered printer; same retry and failure path as a receipt.
  printTest: (request: TestPrintRequest): Promise<EnqueueResult> =>
    ipcRenderer.invoke(INVOKE_CHANNELS.printTest, request),

  // The summary never carries the receipt HTML (see PrintJobSummary).
  queueState: (): Promise<PrintJobSummary[]> => ipcRenderer.invoke(INVOKE_CHANNELS.queueState),

  // Resolves to how many failed jobs went back to pending.
  retryFailed: (id?: string): Promise<number> => ipcRenderer.invoke(INVOKE_CHANNELS.retryFailed, id),

  // Removes a failed job for good. Resolves to false when the job is gone or is not failed (a pending
  // one is still going out, and the main process refuses it).
  discardJob: (id: string): Promise<boolean> => ipcRenderer.invoke(INVOKE_CHANNELS.discardJob, id),

  // Sends a printed or failed job through the printer again, same id; the HTML stays in the main
  // process. Resolves to false when the job is gone, is pending, or its HTML was already dropped.
  reprintJob: (id: string): Promise<boolean> => ipcRenderer.invoke(INVOKE_CHANNELS.reprintJob, id),

  // Fire-and-forget: it only wakes the worker.
  notifyConnection: (isConnected: boolean): void => ipcRenderer.send(SEND_CHANNELS.notifyConnection, isConnected),

  onJobPrinted: (listener: (job: PrintJobSummary) => void): (() => void) => {
    const handler = (_event: unknown, job: PrintJobSummary): void => listener(job);
    ipcRenderer.on(EVENT_CHANNELS.jobPrinted, handler);

    return () => {
      ipcRenderer.removeListener(EVENT_CHANNELS.jobPrinted, handler);
    };
  },

  onJobFailed: (listener: (job: PrintJobSummary) => void): (() => void) => {
    const handler = (_event: unknown, job: PrintJobSummary): void => listener(job);
    ipcRenderer.on(EVENT_CHANNELS.jobFailed, handler);

    return () => {
      ipcRenderer.removeListener(EVENT_CHANNELS.jobFailed, handler);
    };
  },

  // Every transition that changes what is waiting or what failed, with no payload:
  // whoever shows the queue reads it again through queueState. It exists so that
  // showing the queue does not mean reading the file on a timer.
  onQueueChanged: (listener: () => void): (() => void) => {
    const handler = (): void => listener();
    ipcRenderer.on(EVENT_CHANNELS.queueChanged, handler);

    return () => {
      ipcRenderer.removeListener(EVENT_CHANNELS.queueChanged, handler);
    };
  },

  // First channel in the main -> renderer direction. The renderer must call the
  // returned function on cleanup and send the ack once it has emitted.
  onBeforeQuit: (listener: () => void): (() => void) => {
    const handler = (): void => listener();
    ipcRenderer.on(EVENT_CHANNELS.beforeQuit, handler);

    return () => {
      ipcRenderer.removeListener(EVENT_CHANNELS.beforeQuit, handler);
    };
  },

  beforeQuitDone: (): void => ipcRenderer.send(SEND_CHANNELS.beforeQuitDone),

  // Fire-and-forget on purpose: logging must never reject into the caller.
  log: (level: 'error' | 'warn' | 'info', message: string, context?: Record<string, unknown>): void =>
    ipcRenderer.send(SEND_CHANNELS.log, level, message, context),

  notification: (payload: { title: string; body: string }): Promise<void> =>
    ipcRenderer.invoke(INVOKE_CHANNELS.notification, payload),

  // Resolves to false when there is no record yet (file absent or empty), so the UI can say so.
  revealLogs: (): Promise<boolean> => ipcRenderer.invoke(INVOKE_CHANNELS.revealLogs),

  // The theme resolved when the window was created (webPreferences.additionalArguments), readable
  // synchronously: it is what lets the first paint already be in the right theme. null if absent.
  initialTheme: themeFromArgv(process.argv ?? []),

  uiTheme: (): Promise<UiThemeState> => ipcRenderer.invoke(INVOKE_CHANNELS.uiTheme),

  // Saves for this installation and resolves to the theme that now applies.
  setUiTheme: (preference: ThemePreference): Promise<ResolvedTheme> =>
    ipcRenderer.invoke(INVOKE_CHANNELS.setUiTheme, preference),

  // The sidebar width saved for this installation, already within the allowed range.
  uiSidebarWidth: (): Promise<number> => ipcRenderer.invoke(INVOKE_CHANNELS.uiSidebarWidth),

  // Saves and resolves to the width that now applies (clamped): adopt it, not what was asked.
  setUiSidebarWidth: (width: number): Promise<number> => ipcRenderer.invoke(INVOKE_CHANNELS.setUiSidebarWidth, width),

  // Every Windows device with a useful width saved on this machine, keyed by the device name. Never rejects.
  printerPreferences: (): Promise<PrinterPreferences> => ipcRenderer.invoke(INVOKE_CHANNELS.printerPreferences),

  // Projects the printable area of the registrations onto this machine's cache (spec 109, RN-02): the map
  // REPLACES the saved devices, so a device missing from it goes back to automatic. Resolves to the map that
  // now applies, which is what the screen adopts; an entry outside the range is dropped, not written.
  setPrinterPreferences: (devices: PrinterPreferences): Promise<PrinterPreferences> =>
    ipcRenderer.invoke(INVOKE_CHANNELS.setPrinterPreferences, devices),

  // null goes back to automatic (the area the driver declares). Resolves to the whole map after the write, which
  // is what the screen adopts; rejects for a width outside 40–80, and nothing is written then.
  setPrinterUsefulWidth: (deviceName: string, usefulWidthMm: number | null): Promise<PrinterPreferences> =>
    ipcRenderer.invoke(INVOKE_CHANNELS.setPrinterUsefulWidth, { deviceName, usefulWidthMm }),
  setPrinterPageHeight: (deviceName: string, pageHeightMm: number | null): Promise<PrinterPreferences> =>
    ipcRenderer.invoke(INVOKE_CHANNELS.setPrinterPageHeight, { deviceName, pageHeightMm }),

  // Only when the resolved light/dark changes, not on every system appearance event.
  onUiThemeChanged: (listener: (resolved: ResolvedTheme) => void): (() => void) => {
    const handler = (_event: unknown, resolved: ResolvedTheme): void => listener(resolved);
    ipcRenderer.on(EVENT_CHANNELS.uiThemeChanged, handler);

    return () => {
      ipcRenderer.removeListener(EVENT_CHANNELS.uiThemeChanged, handler);
    };
  },

  // Each action resolves to the state right after the synchronous change it caused (the button already
  // flips); the end of a download arrives through onUpdateChanged.
  updateState: (): Promise<UpdateState> => ipcRenderer.invoke(INVOKE_CHANNELS.updateState),

  checkForUpdate: (): Promise<UpdateState> => ipcRenderer.invoke(INVOKE_CHANNELS.checkForUpdate),

  downloadUpdate: (): Promise<UpdateState> => ipcRenderer.invoke(INVOKE_CHANNELS.downloadUpdate),

  setAutoDownloadUpdates: (value: boolean): Promise<UpdateState> =>
    ipcRenderer.invoke(INVOKE_CHANNELS.setAutoDownloadUpdates, value),

  // Installs now when nothing is pending, or schedules the restart until the queue empties; either way it
  // resolves to the state right after ('restarting' or the scheduled 'ready'). Outside 'ready' it is a no-op.
  restartToUpdate: (): Promise<UpdateState> => ipcRenderer.invoke(INVOKE_CHANNELS.restartToUpdate),

  // Gives a scheduled restart up: back to 'ready', installed on the next quit.
  cancelRestart: (): Promise<UpdateState> => ipcRenderer.invoke(INVOKE_CHANNELS.cancelRestart),

  // The payload is the whole state: nothing to read again.
  onUpdateChanged: (listener: (state: UpdateState) => void): (() => void) => {
    const handler = (_event: unknown, state: UpdateState): void => listener(state);
    ipcRenderer.on(EVENT_CHANNELS.updateChanged, handler);

    return () => {
      ipcRenderer.removeListener(EVENT_CHANNELS.updateChanged, handler);
    };
  },
};

contextBridge.exposeInMainWorld('electron', electronHandler);

export type ElectronHandler = typeof electronHandler;
