import React from 'react';
import { AxiosError } from 'axios';
import Stepper from 'renderer/base/Stepper';
import Switch from 'renderer/base/Switch';
import type { ResolvedPrinter } from 'renderer/hooks/usePrinters';
import { useMessaging } from 'renderer/providers/messaging';
import { apiValidationMessage } from 'renderer/services/apiMessage';
import { log } from 'renderer/services/log';
import {
  DEFAULT_PRINTER_FONT_SIZE_PX,
  FONT_SIZE_MAX_PX,
  FONT_SIZE_MIN_PX,
  FONT_SIZE_STEP_PX,
} from 'shared/printerFontSize';
import styles from './FontSizeSection.module.css';

interface FontSizeSectionProps {
  printer: ResolvedPrinter;
  // Os três do CADASTRO, como o servidor os devolveu. `null` no geral é "herda da loja"; `null` num tipo é
  // "segue o geral desta impressora".
  fontSizePx: number | null;
  billFontSizePx: number | null;
  shipmentFontSizePx: number | null;
  // O tamanho da loja, para o estado herdado dizer qual número vale hoje.
  restaurantFontSizePx: number | null;
  onChange(
    printer: ResolvedPrinter,
    fontSizePx: number | null,
    billFontSizePx: number | null,
    shipmentFontSizePx: number | null
  ): Promise<void>;
}

/**
 * A fonte é do CADASTRO, como a área imprimível: o mesmo valor vale em todo PDV da loja que imprima naquele
 * dispositivo, e o painel edita os mesmos campos. Quem resolve qual número sai no papel é a `delivery-api`
 * — este app só configura, e nada aqui entra no caminho de impressão.
 */
const FontSizeSection: React.FC<FontSizeSectionProps> = ({
  printer,
  fontSizePx,
  billFontSizePx,
  shipmentFontSizePx,
  restaurantFontSizePx,
  onChange,
}) => {
  const { handleOpen } = useMessaging();
  const adjusted = fontSizePx !== null;
  const billAdjusted = billFontSizePx !== null;
  const shipmentAdjusted = shipmentFontSizePx !== null;

  function failureMessage(err: unknown): string {
    if (err instanceof AxiosError && err.response?.status === 403) {
      return 'Sem permissão para alterar as impressoras; peça ao administrador do restaurante.';
    }

    const detail = apiValidationMessage(err);

    return detail ?? 'Verifique a internet deste computador e tente novamente.';
  }

  async function save(next: number | null, bill: number | null, shipment: number | null): Promise<void> {
    try {
      await onChange(printer, next, bill, shipment);
    } catch (err: unknown) {
      log.error('save printer font size failed', err);
      handleOpen(`Não foi possível salvar o tamanho da fonte no cadastro. ${failureMessage(err)}`);
    }
  }

  // Desligar o geral desliga as duas exceções: exceção sobre uma impressora que não define tamanho nenhum
  // herdaria da loja no papel e continuaria marcada na tela, dizendo o que não acontece.
  function toggle(on: boolean): void {
    if (!on) {
      void save(null, null, null);

      return;
    }

    void save(restaurantFontSizePx ?? DEFAULT_PRINTER_FONT_SIZE_PX, null, null);
  }

  const inheritedHint =
    restaurantFontSizePx === null
      ? 'Esta impressora usa o tamanho configurado para a loja.'
      : `Esta impressora usa o tamanho configurado para a loja, hoje ${restaurantFontSizePx} px.`;

  return (
    <section className={styles.root} aria-labelledby="printer-font-size-title">
      <span id="printer-font-size-title" className={styles.label}>
        Tamanho da fonte do cadastro
      </span>
      <div className={styles.row}>
        <div className={styles.rowText}>
          <div>Ajustar o tamanho da fonte</div>
          <div className={styles.hint}>
            {adjusted
              ? 'Todos os documentos desta impressora saem neste tamanho, exceto os que tiverem tamanho próprio abaixo.'
              : inheritedHint}
          </div>
        </div>
        <Switch label="Ajustar o tamanho da fonte" checked={adjusted} onChange={toggle} />
      </div>
      {adjusted && (
        <Stepper
          label="Tamanho da fonte"
          value={fontSizePx}
          min={FONT_SIZE_MIN_PX}
          max={FONT_SIZE_MAX_PX}
          step={FONT_SIZE_STEP_PX}
          display={`${fontSizePx} px`}
          valueWidth={64}
          onChange={next => void save(next, billFontSizePx, shipmentFontSizePx)}
        />
      )}
      {adjusted && (
        <div className={styles.row}>
          <div className={styles.rowText}>
            <div>Tamanho próprio para a conta da mesa</div>
            <div className={styles.hint}>
              {billAdjusted
                ? 'A conta é lida pelo cliente na mesa — é o documento que mais pede letra grande.'
                : 'A conta sai no mesmo tamanho dos outros documentos desta impressora.'}
            </div>
          </div>
          <Switch
            label="Tamanho próprio para a conta da mesa"
            checked={billAdjusted}
            onChange={on => void save(fontSizePx, on ? fontSizePx : null, shipmentFontSizePx)}
          />
        </div>
      )}
      {adjusted && billAdjusted && (
        <Stepper
          label="Fonte da conta"
          value={billFontSizePx}
          min={FONT_SIZE_MIN_PX}
          max={FONT_SIZE_MAX_PX}
          step={FONT_SIZE_STEP_PX}
          display={`${billFontSizePx} px`}
          valueWidth={64}
          onChange={next => void save(fontSizePx, next, shipmentFontSizePx)}
        />
      )}
      {adjusted && (
        <div className={styles.row}>
          <div className={styles.rowText}>
            <div>Tamanho próprio para entregas e retiradas</div>
            <div className={styles.hint}>
              {shipmentAdjusted
                ? 'O comprovante de saída é de conferência: letra menor economiza bobina sem perder informação.'
                : 'Entregas e retiradas saem no mesmo tamanho dos outros documentos desta impressora.'}
            </div>
          </div>
          <Switch
            label="Tamanho próprio para entregas e retiradas"
            checked={shipmentAdjusted}
            onChange={on => void save(fontSizePx, billFontSizePx, on ? fontSizePx : null)}
          />
        </div>
      )}
      {adjusted && shipmentAdjusted && (
        <Stepper
          label="Fonte da saída"
          value={shipmentFontSizePx}
          min={FONT_SIZE_MIN_PX}
          max={FONT_SIZE_MAX_PX}
          step={FONT_SIZE_STEP_PX}
          display={`${shipmentFontSizePx} px`}
          valueWidth={64}
          onChange={next => void save(fontSizePx, billFontSizePx, next)}
        />
      )}
    </section>
  );
};

export default FontSizeSection;
