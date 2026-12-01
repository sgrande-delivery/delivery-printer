import React, { useEffect, useState } from 'react';
import Icon from 'renderer/base/Icon';
import { usePrinterPreferences } from 'renderer/hooks/usePrinterPreferences';
import { usePrinters } from 'renderer/hooks/usePrinters';
import type { ResolvedPrinter } from 'renderer/hooks/usePrinters';
import { useAuth } from 'renderer/providers/auth';
import { useMessaging } from 'renderer/providers/messaging';
import { savePrinterFontSizes, savePrinterGeometry } from 'renderer/services/printerGeometry';
import { findPrinterPreference, isPageHeightMm, isUsefulWidthMm } from 'shared/printerGeometry';
import PrinterDrawer from './PrinterDrawer';
import PrinterList from './PrinterList';
import PrintersNotice from './PrintersNotice';
import { printersGate } from './printersGate';
import styles from './Printers.module.css';

// printer-v2.dc.html:256-283. The shell gives the title, the padding and the drag region.
const Printers: React.FC = () => {
  const { status, printers, devices, devicesRead, refresh, reload, revalidate } = usePrinters();
  const { handleOpen } = useMessaging();
  // O tamanho da loja já veio no `/users/me`, dentro de `restaurant.printer_settings`: o estado herdado diz o
  // número sem requisição nova.
  const { restaurant } = useAuth();
  const restaurantFontSizePx =
    typeof restaurant?.printer_settings?.font_size === 'number' ? restaurant.printer_settings.font_size : null;
  const [editingId, setEditingId] = useState<number | null>(null);
  const editing = printers.find(printer => printer.id === editingId) ?? null;
  // A leitura do cache desta máquina, só para dizer o que está EM VIGOR aqui: a área imprimível é do cadastro
  // desde a spec 109, e o arquivo é a projeção da última sincronização (RN-02).
  const { preferences } = usePrinterPreferences();
  // Do cadastro, dentro da faixa: a resposta não é validada contra o tipo, e valor fora da faixa não entra no
  // cache (RN-06), então a tela não pode afirmar um número que a impressão nunca vai aplicar.
  const usefulWidthFor = (printer: ResolvedPrinter): number | null =>
    isUsefulWidthMm(printer.useful_width_mm) ? printer.useful_width_mm : null;
  // A altura só existe dentro de um cadastro que tem largura (RN-07).
  const pageHeightFor = (printer: ResolvedPrinter): number | null =>
    usefulWidthFor(printer) !== null && isPageHeightMm(printer.page_height_mm) ? printer.page_height_mm : null;
  // By the device the registration resolves to, with the same criterion the print uses (spec 95, RN-02).
  const appliedUsefulWidthFor = (printer: ResolvedPrinter): number | null =>
    findPrinterPreference(preferences, printer.resolvedDevice)?.usefulWidthMm ?? null;

  // O par de chaves vai junto no mesmo PUT (RN-07, RN-14): a API avalia "altura não nula exige largura não
  // nula" sobre o estado depois da escrita. Depois de gravar, o que a tela mostra vem da releitura de
  // /printers, que é o que também reprojeta o cache desta máquina.
  async function saveUsefulWidth(printer: ResolvedPrinter, usefulWidthMm: number | null): Promise<void> {
    await savePrinterGeometry(printer, usefulWidthMm, pageHeightFor(printer));
    refresh();
  }

  async function savePageHeight(printer: ResolvedPrinter, pageHeightMm: number | null): Promise<void> {
    await savePrinterGeometry(printer, usefulWidthFor(printer), pageHeightMm);
    refresh();
  }

  // As três chaves da fonte vão juntas no mesmo PUT, pela mesma razão do par de geometria: desligar o geral
  // desliga as exceções, e metade do estado gravado seria uma tela dizendo o que não acontece.
  async function saveFontSizes(
    printer: ResolvedPrinter,
    fontSizePx: number | null,
    billFontSizePx: number | null,
    shipmentFontSizePx: number | null
  ): Promise<void> {
    await savePrinterFontSizes(printer, fontSizePx, billFontSizePx, shipmentFontSizePx);
    refresh();
  }

  // The list is shared with the sidebar and was loaded when the shell opened: coming here reads it
  // again, because the operator may have changed Windows since. Not a second request on first entry.
  useEffect(() => {
    revalidate();
  }, [revalidate]);

  const gate = printersGate(status, reload);

  if (gate) {
    return gate;
  }

  return (
    <div className={styles.root}>
      {printers.length === 0 ? (
        <p className={styles.empty}>Nenhuma impressora cadastrada para este restaurante.</p>
      ) : (
        <>
          {!devicesRead && (
            <PrintersNotice
              title="Não foi possível ler as impressoras deste computador"
              text="Não dá para dizer se as impressoras cadastradas estão instaladas aqui. Confira no Windows e tente novamente."
              onRetry={reload}
            />
          )}
          <div className={styles.info}>
            <Icon name="info" size={20} />
            <div>
              O nome cadastrado precisa ser <b>igual ao da impressora no Windows</b>. Quando não é, o comprovante sai na
              impressora padrão sem aviso. Corrija escolhendo da lista desta máquina.
            </div>
          </div>
          <PrinterList
            printers={printers}
            devicesRead={devicesRead}
            usefulWidthFor={usefulWidthFor}
            onEdit={printer => setEditingId(printer.id)}
          />
        </>
      )}
      {devices.length > 0 && (
        <div>
          <div className={styles.devicesTitle}>Impressoras instaladas nesta máquina</div>
          <ul className={styles.devices}>
            {devices.map(device => (
              <li key={device.name} className={styles.device}>
                <Icon name="print" size={16} />
                {device.name}
                {device.isDefault && <span className={styles.deviceDefault}>(padrão)</span>}
              </li>
            ))}
          </ul>
        </div>
      )}
      {editing && (
        <PrinterDrawer
          printer={editing}
          devices={devices}
          usefulWidthMm={usefulWidthFor(editing)}
          onUsefulWidthChange={saveUsefulWidth}
          pageHeightMm={pageHeightFor(editing)}
          onPageHeightChange={savePageHeight}
          fontSizePx={editing.font_size_px ?? null}
          billFontSizePx={editing.bill_font_size_px ?? null}
          shipmentFontSizePx={editing.shipment_font_size_px ?? null}
          restaurantFontSizePx={restaurantFontSizePx}
          onFontSizesChange={saveFontSizes}
          appliedUsefulWidthMm={appliedUsefulWidthFor(editing)}
          onClose={() => setEditingId(null)}
          onChanged={refresh}
          onSaved={() => {
            setEditingId(null);
            handleOpen('Impressora salva. O próximo comprovante já usa este cadastro.');
            refresh();
          }}
        />
      )}
    </div>
  );
};

export default Printers;
