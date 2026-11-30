import type { IconName } from 'renderer/base/Icon';
import type { ResolvedPrinter } from 'renderer/hooks/usePrinters';
import { cardState, stationLabel, toPaperWidth } from 'renderer/components/printers/printerView';
import type { TestPrintRequest } from 'shared/printQueue';
import { TEST_PRINT_COLUMNS, TEST_PRINT_NOTE, TEST_PRINT_TITLE, testPrintDataLines } from 'shared/testPrintContent';

// Os três instrumentos desta tela, que sem nome próprio se chamariam todos "teste" (spec 109, RN-10): o
// suporte guia o operador ao telefone, e apertar o errado faz os dois concluírem que o ajuste não funcionou.
export type Instrument = 'test-receipt' | 'check' | 'measure';

export type TestStatus =
  | { phase: 'idle' }
  | { phase: 'sending'; instrument: Instrument }
  | { phase: 'done'; instrument: Instrument; at: string }
  | { phase: 'failed'; instrument: Instrument; reason: string };

export type MessageTone = 'muted' | 'working' | 'ok' | 'err';

export interface StatusMessage {
  text: string;
  icon: 'progress_activity' | 'check_circle' | 'error' | null;
  tone: MessageTone;
}

export interface InstrumentCopy {
  id: Instrument;
  name: string;
  // O que ele prova, que é a pergunta que o operador tem na mão.
  proves: string;
  // De onde vem o papel: é o que separa "o servidor montou" de "esta máquina montou".
  paper: string;
  // Como ele aparece no meio de uma frase ("Enviando o comprovante de teste para …").
  subject: string;
  // O substantivo da confirmação ("Confira se o comprovante saiu.").
  thing: string;
  icon: IconName;
}

// O comprovante de teste vem primeiro: é o que o lojista quer ver, e os outros dois são diagnóstico.
export const INSTRUMENTS: InstrumentCopy[] = [
  {
    id: 'test-receipt',
    name: 'Comprovante de teste',
    proves: 'Responde se a configuração de impressão escolhida está boa: fonte, modelo de documento e margem.',
    paper:
      'O papel vem do servidor, montado com a configuração vigente do restaurante e a largura do cadastro desta impressora.',
    subject: 'o comprovante de teste',
    thing: 'o comprovante',
    icon: 'print',
  },
  {
    id: 'check',
    name: 'Página de teste',
    proves: 'Responde se a moldura fecha nos quatro lados e se a impressora certa responde.',
    paper: 'O papel é gerado neste computador: sai com o servidor fora do ar, e serve na instalação.',
    subject: 'a página de teste',
    thing: 'a página',
    icon: 'receipt_long',
  },
  {
    id: 'measure',
    name: 'Página de medição',
    proves:
      'Responde quantos milímetros esta cabeça de impressão imprime. O número lido na régua se informa na tela Impressoras, que o salva no cadastro.',
    paper: 'O papel é gerado neste computador, sobre a bobina inteira do cadastro.',
    subject: 'a página de medição',
    thing: 'a página',
    icon: 'tune',
  },
];

export function instrumentCopy(instrument: Instrument): InstrumentCopy {
  // A união é fechada e a tabela tem os três: o `?? INSTRUMENTS[0]` existe só para o tipo de retorno.
  return INSTRUMENTS.find(copy => copy.id === instrument) ?? INSTRUMENTS[0];
}

// printer-v2.dc.html:681. "Enviado", never "impresso": the send resolves when the job is queued, and
// only the paper confirms the rest. Cada instrumento tem a sua mensagem, e a do vizinho fica vazia: a
// resposta anterior era sobre outro instrumento.
export function statusMessage(status: TestStatus, instrument: Instrument, printerName: string): StatusMessage {
  const empty: StatusMessage = { text: '', icon: null, tone: 'muted' };

  if (status.phase === 'idle' || status.instrument !== instrument) {
    return empty;
  }

  const copy = instrumentCopy(instrument);

  switch (status.phase) {
    case 'sending':
      return { text: `Enviando ${copy.subject} para ${printerName}…`, icon: 'progress_activity', tone: 'working' };
    case 'done':
      return { text: `Enviado às ${status.at}. Confira se ${copy.thing} saiu.`, icon: 'check_circle', tone: 'ok' };
    case 'failed':
      return { text: `Não foi possível enviar: ${status.reason}.`, icon: 'error', tone: 'err' };
  }
}

export function buttonLabel(instrument: Instrument, status: TestStatus): string {
  if (status.phase === 'sending' && status.instrument === instrument) {
    return 'Imprimindo…';
  }

  return `Imprimir ${instrumentCopy(instrument).name.toLowerCase()}`;
}

// The id may name a printer that left the list in a refresh: then the first one is the choice,
// which is also what the screen opens with.
export function selectedPrinter(printers: ResolvedPrinter[], selectedId: number | null): ResolvedPrinter | null {
  return printers.find(printer => printer.id === selectedId) ?? printers[0] ?? null;
}

// A registration that matches no device is still testable: testing is how the operator finds out. What
// the screen owes is saying where the page will really come out, in the card's own words.
export function isMissing(printer: ResolvedPrinter, devicesRead: boolean): boolean {
  return cardState(printer, devicesRead) === 'missing';
}

// O comprovante de teste é o único que não sai sem dispositivo casado: ele vai pela fila com o
// `device_name` do servidor e, ao contrário do comprovante de pedido, não cai para a impressora padrão
// (spec 109, RN-08). Dizer isso ANTES do clique é o que evita o operador apertar e nada acontecer.
export function unavailableReason(
  instrument: Instrument,
  printer: ResolvedPrinter,
  devicesRead: boolean
): string | null {
  if (instrument !== 'test-receipt' || !isMissing(printer, devicesRead)) {
    return null;
  }

  return `Não sai nesta máquina: nenhuma impressora do Windows atende o cadastro “${printer.name}”. O comprovante de teste só sai no computador onde esse dispositivo está instalado; a página de teste e a de medição saem daqui, na impressora padrão do Windows.`;
}

export function toRequest(printer: ResolvedPrinter, purpose: 'check' | 'measure'): TestPrintRequest {
  return {
    printerName: printer.name,
    stationLabel: stationLabel(printer.station),
    paperWidth: printer.paper_width,
    deviceName: printer.resolvedDevice,
    purpose,
  };
}

export interface PreviewPage {
  title: string;
  lines: string[];
  rulers: string[];
  note: string;
  paperWidth: 58 | 80;
}

// The same words as the page the main process prints (shared/testPrintContent), in the same order.
export function buildPreview(printer: ResolvedPrinter, appVersion: string, now: Date): PreviewPage {
  const request = toRequest(printer, 'check');
  const paperWidth = toPaperWidth(request.paperWidth);

  return {
    title: TEST_PRINT_TITLE,
    lines: testPrintDataLines({
      printerName: request.printerName,
      stationLabel: request.stationLabel,
      deviceName: request.deviceName,
      paperWidth,
      when: now.toLocaleString('pt-BR'),
      appVersion,
    }),
    rulers: [TEST_PRINT_COLUMNS],
    note: TEST_PRINT_NOTE,
    paperWidth,
  };
}

// 240 px is the 80 mm roll of the design (:368); the narrow roll keeps the proportion.
export function paperPixels(paperWidth: 58 | 80): number {
  return Math.round((240 * paperWidth) / 80);
}
