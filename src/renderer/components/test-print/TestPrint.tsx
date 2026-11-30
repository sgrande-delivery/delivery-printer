import React, { useEffect, useId, useState } from 'react';
import { printersGate } from 'renderer/components/printers/printersGate';
import { printFailureReason, SERVER_FETCH_REASON } from 'renderer/helpers/printFailure';
import { clock } from 'renderer/helpers/text';
import { useNow } from 'renderer/hooks/useNow';
import { usePrinters } from 'renderer/hooks/usePrinters';
import { useMessaging } from 'renderer/providers/messaging';
import { log } from 'renderer/services/log';
import { enqueueReceipts, type ReceiptResponse } from 'renderer/services/printQueue';
import { fetchTestReceipt, TEST_RECEIPT_LABEL } from 'renderer/services/testReceipt';
import { findPrinterByDeviceName } from 'shared/printerMatch';
import packageJson from '../../../../package.json';
import {
  buildPreview,
  buttonLabel,
  instrumentCopy,
  INSTRUMENTS,
  paperPixels,
  selectedPrinter,
  statusMessage,
  toRequest,
  unavailableReason,
  type Instrument,
  type TestStatus,
} from './testPrintView';
import InstrumentCard from './InstrumentCard';
import PrinterOptionList from './PrinterOptionList';
import styles from './TestPrint.module.css';

// O cadastro aponta um dispositivo que não existe aqui: enfileirar faria o comprovante sair na impressora
// padrão desta máquina, que é justamente a que não se quer testar (spec 109, RN-08).
const NO_DEVICE_REASON = 'nenhuma impressora desta máquina atende o cadastro';

function sentAt(): string {
  return clock(Date.now());
}

// printer-v2.dc.html:345-385. Três instrumentos, e a tela existe para que não se confundam: o comprovante de
// teste vem do servidor pela mesma fila do comprovante de pedido; a página de teste e a de medição são
// montadas no main (testPrintPage.ts) e saem com o servidor fora do ar.
const TestPrint: React.FC = () => {
  const { status, printers, devices, devicesRead, reload, revalidate } = usePrinters();
  const { handleOpen } = useMessaging();
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [result, setResult] = useState<TestStatus>({ phase: 'idle' });
  const labelId = useId();
  // The date line of the preview is what the paper will say: it follows the clock, not the last click.
  const now = useNow(() => true, 10_000);

  // The list is shared with the sidebar and was loaded when the shell opened: opening this screen reads it
  // again, because the operator may have changed Windows since (the test is made for exactly that).
  useEffect(() => {
    revalidate();
  }, [revalidate]);

  const gate = printersGate(status, reload);

  if (gate) {
    return gate;
  }

  const selected = selectedPrinter(printers, selectedId);

  if (!selected) {
    return <p className={styles.empty}>Nenhuma impressora cadastrada para este restaurante.</p>;
  }

  // Not an alias to delete: the handlers below are hoisted declarations and do not inherit the narrowing of
  // `selected`; without this const, toRequest(selected) fails with TS2345.
  const printer = selected;
  const preview = buildPreview(printer, packageJson.version, new Date(now));

  function handlePick(id: number): void {
    // The previous answer was about another printer.
    setSelectedId(id);
    setResult({ phase: 'idle' });
  }

  function fail(instrument: Instrument, reason: string): void {
    setResult({ phase: 'failed', instrument, reason });
    handleOpen(`Não foi possível enviar ${instrumentCopy(instrument).subject}: ${reason}.`);
  }

  async function sendLocal(purpose: 'check' | 'measure'): Promise<void> {
    setResult({ phase: 'sending', instrument: purpose });

    try {
      await window.electron.printTest(toRequest(printer, purpose));
      setResult({ phase: 'done', instrument: purpose, at: sentAt() });
    } catch (err: unknown) {
      log.error('test print failed', err, { purpose });
      fail(purpose, printFailureReason(err));
    }
  }

  // O mesmo caminho do evento do painel (usePrintingOrder): busca o HTML na delivery-api e entrega à fila
  // durável. O filtro de dispositivo é repetido aqui porque o `device_name` é do servidor — o botão já sai
  // desabilitado sem dispositivo casado, e isto é o que sobra se a resposta apontar outro.
  async function sendTestReceipt(): Promise<void> {
    setResult({ phase: 'sending', instrument: 'test-receipt' });

    let receipts: ReceiptResponse[];

    try {
      receipts = await fetchTestReceipt(printer.id);
    } catch (err: unknown) {
      log.error('test receipt fetch failed', err, { printerId: printer.id });
      fail('test-receipt', SERVER_FETCH_REASON);
      return;
    }

    const unmatched = receipts.filter(receipt => !findPrinterByDeviceName(devices, receipt.device_name));

    if (receipts.length === 0 || unmatched.length > 0) {
      log.info('test receipt discarded: no matching device on this machine', {
        printerId: printer.id,
        deviceNames: receipts.map(receipt => receipt.device_name),
      });
      fail('test-receipt', NO_DEVICE_REASON);
      return;
    }

    try {
      // Sem `orderUuid` (RN-12): não há pedido para marcar nem para deduplicar, e dois testes em sequência
      // imprimem duas vezes de propósito.
      await enqueueReceipts(receipts, { kind: 'test-receipt', source: 'event', label: TEST_RECEIPT_LABEL });
      setResult({ phase: 'done', instrument: 'test-receipt', at: sentAt() });
    } catch (err: unknown) {
      log.error('enqueue failed', err, { printerId: printer.id });
      fail('test-receipt', printFailureReason(err));
    }
  }

  function handleSend(instrument: Instrument): void {
    if (instrument === 'test-receipt') {
      void sendTestReceipt();
      return;
    }

    void sendLocal(instrument);
  }

  return (
    <div className={styles.root}>
      <div className={styles.column}>
        <div className={styles.intro}>
          Três instrumentos, e cada um responde uma pergunta diferente. O comprovante de teste é montado pelo servidor,
          com a configuração de impressão do restaurante; a página de teste e a de medição são geradas neste computador
          e saem mesmo sem servidor.
        </div>
        <div id={labelId} className={styles.label}>
          Impressora
        </div>
        <PrinterOptionList
          labelId={labelId}
          printers={printers}
          selectedId={printer.id}
          devicesRead={devicesRead}
          disabled={result.phase === 'sending'}
          onPick={handlePick}
        />
        <div className={styles.instruments}>
          {INSTRUMENTS.map((copy, index) => (
            <InstrumentCard
              key={copy.id}
              copy={copy}
              label={buttonLabel(copy.id, result)}
              message={statusMessage(result, copy.id, printer.name)}
              primary={index === 0}
              disabled={result.phase === 'sending'}
              unavailable={unavailableReason(copy.id, printer, devicesRead)}
              onSend={() => handleSend(copy.id)}
            />
          ))}
        </div>
      </div>
      <div className={styles.previewColumn}>
        <div className={styles.label}>Página de teste</div>
        <div className={styles.previewBackdrop}>
          <div className={styles.paper} style={{ width: paperPixels(preview.paperWidth) }}>
            <div className={styles.frame}>
              <div className={styles.paperTitle}>{preview.title}</div>
              {preview.lines.map(line => (
                <div key={line} className={styles.paperLine}>
                  {line}
                </div>
              ))}
              {preview.rulers.map(ruler => (
                <div key={ruler} className={styles.ruler}>
                  {ruler}
                </div>
              ))}
              <div className={styles.paperLine}>{preview.note}</div>
            </div>
          </div>
        </div>
        <p className={styles.previewNote}>
          A pré-visualização é da página de teste, que é montada aqui. O comprovante de teste não aparece nesta coluna:
          o papel dele é montado pelo servidor, e desenhar uma aproximação prometeria o que esta tela não garante.
        </p>
      </div>
    </div>
  );
};

export default TestPrint;
