import { draftOf, toPayload } from 'renderer/components/printers/printerView';
import type { ResolvedPrinter } from 'renderer/hooks/usePrinters';
import { findPrinterPreference, isPageHeightMm, isUsefulWidthMm } from 'shared/printerGeometry';
import type { PrinterPreference, PrinterPreferences } from 'shared/printerGeometry';
import { log } from './log';
import { updatePrinter } from './printers';

// A projeção de GET /printers no printer-preferences.json (spec 109, RF-01). A chave é o DISPOSITIVO que o
// cadastro resolve, não o nome do cadastro: é o mesmo critério que decide onde o comprovante sai
// (shared/printerMatch), então o cache não pode dizer "72 mm" para um dispositivo que a impressão não acha.
//
// Cadastro sem dispositivo casado nesta máquina não entra: não há dispositivo a que aplicar geometria aqui.
// Largura nula ou ausente não deixa entrada (RN-05): a impressora continua automática, que é o comportamento
// conhecido. Largura fora da faixa é descartada, não ajustada (RN-06) — `api.get<Printer[]>` é afirmação, não
// prova. E a altura só existe dentro de uma entrada que tem largura (RN-07): sem geometria explícita ela não
// teria efeito.
export function toPreferences(printers: ResolvedPrinter[]): PrinterPreferences {
  const result: PrinterPreferences = {};

  for (const printer of printers) {
    const deviceName = printer.resolvedDevice;
    const usefulWidthMm = printer.useful_width_mm;

    if (deviceName === null || !isUsefulWidthMm(usefulWidthMm)) {
      continue;
    }

    const entry: PrinterPreference = isPageHeightMm(printer.page_height_mm)
      ? { usefulWidthMm, pageHeightMm: printer.page_height_mm }
      : { usefulWidthMm };
    const current = result[deviceName];

    // Dois cadastros podem resolver o MESMO dispositivo (spec 95, RN-02), e o cache tem uma entrada só por
    // dispositivo. Vence o MENOR valor: largura menor perde milímetro de papel, largura maior corta o
    // comprovante — e perder milímetro é o erro que o operador não precisa de suporte para notar.
    if (current === undefined || entry.usefulWidthMm < current.usefulWidthMm) {
      result[deviceName] = entry;
    }
  }

  return result;
}

// A escrita da área imprimível no cadastro (spec 109, RF-02): é por aqui que a tela Impressoras grava, e é
// por aqui que o backfill sobe o valor medido nesta máquina. Manda o registro INTEIRO (RN-14), porque os
// campos `sometimes` do UpdatePrinterRequest resetam quando omitidos — um corpo parcial reativaria impressora
// que o operador desligou.
//
// A altura cai junto com a largura (RN-07): a API avalia "altura não nula exige largura não nula" sobre o
// estado DEPOIS do PUT, então limpar só a largura num cadastro com altura gravada é 422. Aqui as duas chaves
// vão no mesmo corpo, e desligar a área imprimível é mandar o par nulo.
export async function savePrinterGeometry(
  printer: ResolvedPrinter,
  usefulWidthMm: number | null,
  pageHeightMm: number | null
): Promise<void> {
  await updatePrinter(printer.id, {
    ...toPayload(printer, draftOf(printer)),
    useful_width_mm: usefulWidthMm,
    page_height_mm: usefulWidthMm === null ? null : pageHeightMm,
  });
}

// A escrita da fonte no cadastro (spec 119). Manda o registro inteiro pela mesma razão do
// `savePrinterGeometry`, e as três chaves vão juntas: desligar o tamanho geral desliga as exceções, porque
// exceção sobre uma impressora que não define tamanho nenhum herdaria da loja no papel e continuaria
// preenchida na tela, dizendo o que não acontece.
export async function savePrinterFontSizes(
  printer: ResolvedPrinter,
  fontSizePx: number | null,
  billFontSizePx: number | null,
  shipmentFontSizePx: number | null
): Promise<void> {
  await updatePrinter(printer.id, {
    ...toPayload(printer, draftOf(printer)),
    font_size_px: fontSizePx,
    bill_font_size_px: fontSizePx === null ? null : billFontSizePx,
    shipment_font_size_px: fontSizePx === null ? null : shipmentFontSizePx,
  });
}

export interface BackfillCandidate {
  printer: ResolvedPrinter;
  deviceName: string;
  preference: PrinterPreference;
}

// O que o backfill sobe (RF-03): cadastro **sem** valor no servidor cujo dispositivo já tem largura medida
// nesta máquina. Só nessa direção — uma máquina com número velho sobrescrevendo o painel desfaria o ajuste que
// o suporte acabou de fazer, que é exatamente o bug que esta feature remove.
export function backfillCandidates(printers: ResolvedPrinter[], cached: PrinterPreferences): BackfillCandidate[] {
  return printers.flatMap<BackfillCandidate>(printer => {
    const deviceName = printer.resolvedDevice;

    // Valor no servidor, mesmo fora da faixa, não é nulo: o cadastro já respondeu, e o arquivo não o corrige.
    if (deviceName === null || (printer.useful_width_mm ?? null) !== null) {
      return [];
    }

    const preference = findPrinterPreference(cached, deviceName);

    return preference === undefined ? [] : [{ printer, deviceName, preference }];
  });
}

interface GeometryChange {
  printerId: number | null;
  printerName: string | null;
  deviceName: string;
  usefulWidthMm: number | null;
  pageHeightMm: number | null;
}

function sameEntry(left: PrinterPreference | undefined, right: PrinterPreference | undefined): boolean {
  return (
    (left?.usefulWidthMm ?? null) === (right?.usefulWidthMm ?? null) &&
    (left?.pageHeightMm ?? null) === (right?.pageHeightMm ?? null)
  );
}

// O que mudou entre o arquivo e o mapa que o main passou a aplicar, para a linha de log da RF-09. Compara com
// o que o main DEVOLVEU, não com o que foi enviado: é ele que descarta a entrada fora da faixa, e é o estado
// dele que a próxima impressão lê.
function changesBetween(
  cached: PrinterPreferences,
  applied: PrinterPreferences,
  printers: ResolvedPrinter[]
): GeometryChange[] {
  const changes: GeometryChange[] = [];
  const seen = new Set<string>();

  for (const deviceName of [...Object.keys(applied), ...Object.keys(cached)]) {
    const key = deviceName.toLowerCase();

    if (seen.has(key)) {
      continue;
    }

    seen.add(key);

    const before = findPrinterPreference(cached, deviceName);
    const after = findPrinterPreference(applied, deviceName);

    if (sameEntry(before, after)) {
      continue;
    }

    const printer = printers.find(candidate => candidate.resolvedDevice === deviceName);

    changes.push({
      printerId: printer?.id ?? null,
      printerName: printer?.name ?? null,
      deviceName,
      usefulWidthMm: after?.usefulWidthMm ?? null,
      pageHeightMm: after?.pageHeightMm ?? null,
    });
  }

  return changes;
}

// Uma vez por execução do app (decisão pendente 3 da spec): o backfill existe para a loja que já se ajustou
// nesta máquina não voltar a imprimir cortado no dia da atualização, e isso acontece uma vez. Repeti-lo a cada
// sincronização ressuscitaria, a cada foco da janela, o valor que o suporte acabou de limpar no painel.
let backfilled = false;

async function readCache(): Promise<PrinterPreferences> {
  try {
    return await window.electron.printerPreferences();
  } catch (err: unknown) {
    // A impressão trataria um arquivo ilegível do mesmo jeito: toda impressora automática. Sem o que estava
    // gravado não há backfill a fazer, e a projeção segue.
    log.error('read printer preferences failed', err);

    return {};
  }
}

async function backfill(candidates: BackfillCandidate[]): Promise<void> {
  for (const { printer, deviceName, preference } of candidates) {
    try {
      await savePrinterGeometry(printer, preference.usefulWidthMm, preference.pageHeightMm ?? null);

      log.info('printer geometry synced', {
        source: 'backfill',
        changes: [
          {
            printerId: printer.id,
            printerName: printer.name,
            deviceName,
            usefulWidthMm: preference.usefulWidthMm,
            pageHeightMm: preference.pageHeightMm ?? null,
          },
        ],
      });
    } catch (err: unknown) {
      // Falha de um cadastro não interrompe os outros, e não gasta outra execução: o que não subiu continua no
      // arquivo, e o painel continua sendo o caminho de conserto.
      log.error('printer geometry backfill failed', err, { printerId: printer.id, deviceName });
    }
  }
}

// 'backfilled' quer dizer que esta passada subiu valor local para o cadastro e NÃO escreveu o cache: quem
// chama relê /printers, e é a resposta do servidor que vira cache. Escrever a projeção antes do PUT apagaria
// do arquivo justamente a largura que o backfill está tentando salvar, e um PUT que falhasse a perderia.
export type GeometrySyncOutcome = 'synced' | 'backfilled';

export async function syncPrinterGeometry(printers: ResolvedPrinter[]): Promise<GeometrySyncOutcome> {
  const cached = await readCache();
  const candidates = backfilled ? [] : backfillCandidates(printers, cached);

  if (candidates.length > 0) {
    backfilled = true;

    await backfill(candidates);

    return 'backfilled';
  }

  const applied = await window.electron.setPrinterPreferences(toPreferences(printers));
  const changes = changesBetween(cached, applied, printers);

  // Só sincronização que mudou algo vira linha (RF-09), senão todo foco da janela escreveria no log. Nada do
  // conteúdo de comprovante passa por aqui: só id, nome do cadastro, dispositivo e milímetros.
  if (changes.length > 0) {
    log.info('printer geometry synced', { source: 'api', changes });
  }

  return 'synced';
}
