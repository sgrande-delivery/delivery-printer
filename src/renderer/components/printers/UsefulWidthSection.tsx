import React, { useState } from 'react';
import { AxiosError } from 'axios';
import Button from 'renderer/base/Button';
import Chip from 'renderer/base/Chip';
import Stepper from 'renderer/base/Stepper';
import Switch from 'renderer/base/Switch';
import { printFailureReason } from 'renderer/helpers/printFailure';
import type { ResolvedPrinter } from 'renderer/hooks/usePrinters';
import { useMessaging } from 'renderer/providers/messaging';
import { apiValidationMessage } from 'renderer/services/apiMessage';
import { log } from 'renderer/services/log';
import { USEFUL_WIDTH_MAX_MM, USEFUL_WIDTH_MIN_MM } from 'shared/printerGeometry';
import { TEST_PRINT_SCALE_TITLE } from 'shared/testPrintContent';
import PageHeightField from './PageHeightField';
import { defaultUsefulWidth, measureMarks, stationLabel } from './printerView';
import styles from './UsefulWidthSection.module.css';

interface UsefulWidthSectionProps {
  printer: ResolvedPrinter;
  // A área imprimível do CADASTRO, como o servidor a devolveu; null é automática.
  usefulWidthMm: number | null;
  // A altura da página do mesmo cadastro; null é automática (spec 101).
  pageHeightMm: number | null;
  // O que o cache desta máquina aplica hoje (projeção da última sincronização). Só aparece na tela quando
  // discorda do cadastro: é o que separa "o painel já tem o valor novo" de "esta máquina já o adotou".
  appliedUsefulWidthMm: number | null;
  onChange(printer: ResolvedPrinter, usefulWidthMm: number | null): Promise<void>;
  onPageHeightChange(printer: ResolvedPrinter, pageHeightMm: number | null): Promise<void>;
}

// A área imprimível é do CADASTRO (spec 109, RN-01), não desta máquina: o mesmo valor vale em todo PDV da loja
// que imprima naquele dispositivo, e o painel edita o mesmo campo. Cada mudança vai para o servidor na hora,
// por uma gravação própria, e não entra no rascunho da gaveta: misturá-la no "Salvar no servidor" faria o
// operador salvar duas coisas para ver uma mudar, e o que a tela mostra depois vem da releitura de /printers.
const UsefulWidthSection: React.FC<UsefulWidthSectionProps> = ({
  printer,
  usefulWidthMm,
  pageHeightMm,
  appliedUsefulWidthMm,
  onChange,
  onPageHeightChange,
}) => {
  // Not in any dependency array: handleOpen changes identity whenever the snackbar opens.
  const { handleOpen } = useMessaging();
  // Only the page being queued blocks anything: the writes reach the main process in order and each is atomic,
  // so disabling the stepper on every step would only blink it and drop its focus.
  const [sending, setSending] = useState(false);
  // The measuring page went out: the question about the scale is on screen.
  const [asking, setAsking] = useState(false);
  const device = printer.resolvedDevice;

  // O 422 é o jeito de a API recusar o valor (faixa, ou a largura nula com altura gravada), e o texto dela é o
  // único que diz qual campo foi recusado: mostrá-lo é o que diferencia "o servidor não aceitou 999" de
  // "a internet caiu".
  function failureMessage(err: unknown, what: string): string {
    if (err instanceof AxiosError && err.response?.status === 403) {
      return `${what} Sem permissão para alterar as impressoras; peça ao administrador do restaurante.`;
    }

    const detail = apiValidationMessage(err);

    return detail ? `${what} ${detail}` : `${what} Verifique a internet deste computador e tente novamente.`;
  }

  async function save(next: number | null): Promise<boolean> {
    try {
      await onChange(printer, next);

      return true;
    } catch (err: unknown) {
      log.error('save useful width failed', err);
      handleOpen(failureMessage(err, 'Não foi possível salvar a largura útil no cadastro.'));

      return false;
    }
  }

  // Queued, not printed: "enviada" is the honest word, like the test button of the card.
  async function send(purpose: 'check' | 'measure'): Promise<void> {
    if (device === null) {
      return;
    }

    const page = purpose === 'measure' ? 'a página de medição' : 'a página de teste';

    setSending(true);

    try {
      await window.electron.printTest({
        printerName: printer.name,
        stationLabel: stationLabel(printer.station),
        paperWidth: printer.paper_width,
        deviceName: device,
        purpose,
      });

      if (purpose === 'measure') {
        setAsking(true);
        handleOpen(`Página de medição enviada para a fila de impressão (${device}).`);
      } else {
        handleOpen(`Página de teste enviada para a fila de impressão (${device}).`);
      }
    } catch (err: unknown) {
      log.error('test print failed', err, { purpose });
      handleOpen(`Não foi possível enviar ${page}: ${printFailureReason(err)}.`);
    } finally {
      setSending(false);
    }
  }

  // Saved as read (spec 95, RN-12): the scale marks every 5 mm, so the number is a floor and never cuts.
  async function answer(mark: number): Promise<void> {
    if (await save(mark)) {
      setAsking(false);
      handleOpen(`Largura útil de ${mark} mm salva no cadastro. Imprima o teste para conferir a moldura.`);
    }
  }

  async function saveHeight(next: number | null): Promise<void> {
    try {
      await onPageHeightChange(printer, next);
    } catch (err: unknown) {
      log.error('save page height failed', err);
      handleOpen(failureMessage(err, 'Não foi possível salvar a altura da página no cadastro.'));
    }
  }

  const adjusted = usefulWidthMm !== null;

  return (
    <section className={styles.root} aria-labelledby="useful-width-title">
      <span id="useful-width-title" className={styles.label}>
        Área imprimível do cadastro
      </span>
      {device === null && (
        <p className={styles.hint}>
          Nenhuma impressora desta máquina atende este cadastro. O ajuste é salvo no cadastro e vale na máquina onde “
          {printer.name}” estiver instalada — é lá que se mede e se imprime o teste.
        </p>
      )}
      <div className={styles.row}>
        <div className={styles.rowText}>
          <div>Ajustar a largura útil</div>
          <div className={styles.hint}>
            {adjusted
              ? 'O comprovante é diagramado nesta largura, com a fonte escolhida no painel.'
              : 'Automática: o app usa a área que o driver da impressora informa.'}
          </div>
        </div>
        <Switch
          label="Ajustar a largura útil"
          checked={adjusted}
          onChange={on => void save(on ? defaultUsefulWidth(printer.paper_width) : null)}
        />
      </div>
      {adjusted && (
        <Stepper
          label="Largura útil"
          value={usefulWidthMm}
          min={USEFUL_WIDTH_MIN_MM}
          max={USEFUL_WIDTH_MAX_MM}
          display={`${usefulWidthMm} mm`}
          valueWidth={64}
          onChange={next => void save(next)}
        />
      )}
      {adjusted && <PageHeightField pageHeightMm={pageHeightMm} onChange={next => void saveHeight(next)} />}
      {device !== null && (
        <div className={styles.actions}>
          <Button size={34} variant="outlined" disabled={sending} onClick={() => void send('measure')}>
            Medir
          </Button>
          <Button size={34} variant="text" disabled={sending} onClick={() => void send('check')}>
            Página de teste
          </Button>
        </div>
      )}
      {asking && (
        <div className={styles.question} role="group" aria-labelledby="useful-width-question">
          <span id="useful-width-question" className={styles.questionText}>
            Qual o último número que saiu inteiro na escala “{TEST_PRINT_SCALE_TITLE}”?
          </span>
          <div className={styles.marks}>
            {measureMarks(printer.paper_width).map(mark => (
              <Chip key={mark} size="medium" tone="muted" onClick={() => void answer(mark)}>
                {mark}
              </Chip>
            ))}
          </div>
          <Button size={34} variant="text" onClick={() => setAsking(false)}>
            Cancelar
          </Button>
        </div>
      )}
      {appliedUsefulWidthMm !== usefulWidthMm && (
        <p className={styles.hint}>
          Em vigor nesta máquina: {appliedUsefulWidthMm === null ? 'automática' : `${appliedUsefulWidthMm} mm`}. O valor
          do cadastro passa a valer na próxima sincronização.
        </p>
      )}
      <p className={styles.hint}>
        {device === null
          ? 'Fica salva no cadastro, e o painel ajusta o mesmo valor.'
          : `Fica salva no cadastro: vale em todo computador desta loja que imprima em “${device}”, e o painel ajusta o mesmo valor.`}
      </p>
    </section>
  );
};

export default UsefulWidthSection;
