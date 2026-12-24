// O contrato da fila, compartilhado: o main é dono dela, e o renderer mostra o estado. Fora dos tipos, só
// entra aqui valor que os dois lados têm de ler igual — como os limites de shared/queueLimits.ts.

// A fonte única dos tipos de trabalho: o tipo deriva desta lista, e é ela que o main valida em isPrintJob.
// Eram duas listas, e a do validador ficou sem 'test-receipt' na 3.4.0 — todo comprovante de teste morreu
// em "invalid print job", porque anotar `readonly PrintJobKind[]` não obriga o array a ser exaustivo.
// Tipo novo de trabalho entra AQUI, e nada mais precisa saber.
export const PRINT_JOB_KINDS = [
  'order-created',
  'order-dispatched',
  'board',
  'board-billing',
  // O comprovante de pagamento de conta de mesa, renderizado pela delivery-api (spec 67).
  'board-payment',
  // A chamada de garçom feita no app de mesa, renderizada pela delivery-api (spec 150).
  'board-waiter-call',
  // A página de teste e a de medição desta máquina, montadas no main (spec 95).
  'test',
  // O comprovante de teste renderizado pela delivery-api com a configuração vigente (spec 109).
  'test-receipt',
  // O cupom fiscal (DANFE NFC-e) renderizado pela delivery-api (spec 142). Nomeia o documento, não o modelo fiscal.
  'fiscal-receipt',
] as const;

export type PrintJobKind = (typeof PRINT_JOB_KINDS)[number];

// Mesma razão da lista acima: o validador do main lê esta, e não uma segunda cópia dos mesmos valores.
export const PRINT_JOB_STATUSES = ['pending', 'printed', 'failed'] as const;

export type PrintJobStatus = (typeof PRINT_JOB_STATUSES)[number];

// Same shape as the rawPrint channel argument: the worker hands it over as is.
export type PrintPayload = {
  content: string;
  copies: number;
  deviceName: string | null;
  id: string;
  // Only the measuring test page sets it: lays the page out over the whole roll and ignores the useful width
  // saved for the printer, so the head, not the app, is what cuts the scale (spec 95, RN-11).
  measurePaperWidthMm?: 58 | 80;
};

export type PrintJob = {
  id: string;
  kind: PrintJobKind;
  payload: PrintPayload;
  orderUuid?: string;
  // What the operator reads in a notice ("o pedido #42"); not part of the identity.
  label?: string;
  attempts: number;
  status: PrintJobStatus;
  createdAt: number;
  lastError: string | null;
};

// What crosses the IPC to show the queue and to warn about a failure. The receipt
// HTML (payload.content) stays in the main process: the type alone guarantees
// nothing, the test on the channel payload does.
export type PrintJobSummary = Omit<PrintJob, 'payload'> & {
  deviceName: string | null;
  // The only field of the payload the screens need ("2×" in the history).
  copies: number;
  // Printed or failed, and the main still holds the receipt HTML: the only case in which reprinting prints something.
  reprintable: boolean;
  // Epoch ms of the next attempt. Only for a pending job that already failed at least once.
  nextAttemptAt?: number;
};

// Where the request came from. 'event' is something the operator or the panel
// asked for (printOrder, printShipment, the board events): it is never held back
// for having been printed before. 'scan' is the GET /orders/v2/pending-print sweep on
// every reconnection, which only asks "is anything still missing?".
export type EnqueueSource = 'event' | 'scan';

// One response of the delivery-api, whole: one item per printer. The renderer
// does not choose status, attempts or time: the main process does.
export type EnqueueRequest = {
  kind: PrintJob['kind'];
  orderUuid?: string;
  label?: string;
  source: EnqueueSource;
  items: Array<Pick<PrintJob, 'id' | 'payload'>>;
};

// One answer for the whole response. 'already-printed' is not an error: it tells the renderer that the receipt came
// out before, so only the API mark may be missing.
export type EnqueueResult = 'enqueued' | 'duplicate' | 'already-printed';

// What the printers screen sends to ask for a test page. The page itself is built in
// the main process; the renderer only says which registered printer it is for.
export type TestPrintRequest = {
  // The registered name (the "Cadastro" line of the page).
  printerName: string;
  // Already in Portuguese: the screen owns that translation table.
  stationLabel: string;
  paperWidth: number;
  // The Windows device the screen resolved for this printer.
  deviceName: string | null;
  // 'measure' prints the measuring page (spec 95, RF-06); absent is the ordinary test page.
  purpose?: 'check' | 'measure';
};
