import { beforeEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { AxiosError, AxiosHeaders } from 'axios';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ResolvedPrinter } from 'renderer/hooks/usePrinters';
import MessagingProvider from 'renderer/providers/messaging';
import { TEST_PRINT_SCALE_TITLE } from 'shared/testPrintContent';
import UsefulWidthSection from '../UsefulWidthSection';
import styles from '../UsefulWidthSection.module.css';

// The Stepper is a group too: the question is found by its name.
const QUESTION = { name: /Qual o último número que saiu inteiro/ };

const found: ResolvedPrinter = {
  id: 3,
  name: 'Cozinha',
  address: 'Rua A, 1',
  activated: true,
  station: 'kitchen',
  paper_width: 80,
  copies: 1,
  useful_width_mm: null,
  page_height_mm: null,
  resolvedDevice: 'EPSON TM-T20',
};

function httpError(status: number, data: unknown = {}): AxiosError {
  return new AxiosError('failed', 'ERR_BAD_REQUEST', undefined, undefined, {
    status,
    statusText: '',
    data,
    headers: {},
    config: { headers: new AxiosHeaders() },
  });
}

interface SectionProps {
  printer: ResolvedPrinter;
  usefulWidthMm: number | null;
  pageHeightMm: number | null;
  appliedUsefulWidthMm: number | null;
}

function renderSection(
  props: Partial<SectionProps> = {},
  onChange = vi.fn().mockResolvedValue(undefined),
  onPageHeightChange = vi.fn().mockResolvedValue(undefined)
): { onChange: typeof onChange; onPageHeightChange: typeof onPageHeightChange; container: HTMLElement } {
  const printer = props.printer ?? found;
  const usefulWidthMm = props.usefulWidthMm ?? null;
  const { container } = render(
    <MessagingProvider>
      <UsefulWidthSection
        printer={printer}
        usefulWidthMm={usefulWidthMm}
        pageHeightMm={props.pageHeightMm ?? null}
        appliedUsefulWidthMm={props.appliedUsefulWidthMm === undefined ? usefulWidthMm : props.appliedUsefulWidthMm}
        onChange={onChange}
        onPageHeightChange={onPageHeightChange}
      />
    </MessagingProvider>
  );

  return { onChange, onPageHeightChange, container };
}

describe('UsefulWidthSection', () => {
  beforeEach(() => {
    vi.mocked(window.electron.printTest).mockClear();
    vi.mocked(window.electron.printTest).mockResolvedValue('enqueued');
  });

  it('says automatic and shows no stepper while the registration has no width', () => {
    renderSection();

    expect(screen.getByRole('switch', { name: 'Ajustar a largura útil' })).toHaveAttribute('aria-checked', 'false');
    expect(screen.getByText(/Automática: o app usa a área que o driver/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Aumentar Largura útil' })).not.toBeInTheDocument();
  });

  it.each([
    [80, 72],
    [58, 48],
  ])('turning it on for a %s mm roll saves %s on the registration, not on this machine', async (paper, expected) => {
    const printer = { ...found, paper_width: paper };
    const { onChange } = renderSection({ printer });

    fireEvent.click(screen.getByRole('switch', { name: 'Ajustar a largura útil' }));

    await waitFor(() => expect(onChange).toHaveBeenCalledWith(printer, expected));
    expect(window.electron.printerPreferences).not.toHaveBeenCalled();
  });

  it('turning it off goes back to automatic', async () => {
    const { onChange } = renderSection({ usefulWidthMm: 72 });

    fireEvent.click(screen.getByRole('switch', { name: 'Ajustar a largura útil' }));

    await waitFor(() => expect(onChange).toHaveBeenCalledWith(found, null));
  });

  it('the stepper saves each step', async () => {
    const { onChange } = renderSection({ usefulWidthMm: 72 });

    expect(screen.getByText('72 mm')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Aumentar Largura útil' }));

    await waitFor(() => expect(onChange).toHaveBeenCalledWith(found, 73));
  });

  it('cannot go past the range', () => {
    renderSection({ usefulWidthMm: 80 });

    expect(screen.getByRole('button', { name: 'Aumentar Largura útil' })).toBeDisabled();
  });

  // RN-07: a altura só existe dentro de um cadastro que tem largura, e sem ela o controle não aparece.
  it('offers no page height while the width is automatic', () => {
    renderSection();

    expect(screen.queryByRole('switch', { name: 'Ajustar a altura da página' })).not.toBeInTheDocument();
  });

  it('measures: sends the measuring page, asks for the last mark of the scale and saves the answer as read', async () => {
    const { onChange } = renderSection({ usefulWidthMm: 72 });

    fireEvent.click(screen.getByRole('button', { name: 'Medir' }));

    const question = await screen.findByRole('group', {
      name: new RegExp(TEST_PRINT_SCALE_TITLE.replace(/[()]/g, '\\$&')),
    });
    expect(window.electron.printTest).toHaveBeenCalledWith({
      printerName: 'Cozinha',
      stationLabel: 'Cozinha',
      paperWidth: 80,
      deviceName: 'EPSON TM-T20',
      purpose: 'measure',
    });

    const marks = Array.from(question.querySelectorAll('button')).map(button => button.textContent);
    expect(marks).toEqual(['40', '45', '50', '55', '60', '65', '70', '75', '80', 'Cancelar']);

    fireEvent.click(screen.getByRole('button', { name: '70' }));

    await waitFor(() => expect(onChange).toHaveBeenCalledWith(found, 70));
    await waitFor(() => expect(screen.queryByRole('group', QUESTION)).not.toBeInTheDocument());
    expect(await screen.findByText(/Largura útil de 70 mm salva no cadastro/)).toBeInTheDocument();
  });

  it('offers only the marks a 58 mm roll prints', async () => {
    renderSection({ printer: { ...found, paper_width: 58 } });

    fireEvent.click(screen.getByRole('button', { name: 'Medir' }));

    const question = await screen.findByRole('group', QUESTION);
    const marks = Array.from(question.querySelectorAll('button')).map(button => button.textContent);
    expect(marks).toEqual(['40', '45', '50', '55', 'Cancelar']);
  });

  it('keeps the question when the answer could not be saved, and says so', async () => {
    const onChange = vi.fn().mockRejectedValue(new AxiosError('Network Error', 'ERR_NETWORK'));
    renderSection({}, onChange);

    fireEvent.click(screen.getByRole('button', { name: 'Medir' }));
    fireEvent.click(await screen.findByRole('button', { name: '70' }));

    expect(
      await screen.findByText(
        'Não foi possível salvar a largura útil no cadastro. Verifique a internet deste computador e tente novamente.'
      )
    ).toBeInTheDocument();
    expect(screen.getByRole('group', QUESTION)).toBeInTheDocument();
  });

  // RN-06: a API recusa valor fora da faixa com 422, e o texto dela é o único que diz qual campo caiu.
  it('shows what the server said when it refuses the value with a 422', async () => {
    const onChange = vi
      .fn()
      .mockRejectedValue(httpError(422, { detail: { useful_width_mm: ['A largura útil deve estar entre 40 e 80.'] } }));
    renderSection({ usefulWidthMm: 72 }, onChange);

    fireEvent.click(screen.getByRole('button', { name: 'Aumentar Largura útil' }));

    expect(
      await screen.findByText(
        'Não foi possível salvar a largura útil no cadastro. A largura útil deve estar entre 40 e 80.'
      )
    ).toBeInTheDocument();
  });

  it('names the permission on a 403, without blaming the network', async () => {
    const onChange = vi.fn().mockRejectedValue(httpError(403));
    renderSection({ usefulWidthMm: 72 }, onChange);

    fireEvent.click(screen.getByRole('button', { name: 'Aumentar Largura útil' }));

    expect(await screen.findByText(/Sem permissão para alterar as impressoras/)).toBeInTheDocument();
  });

  // Não é otimista: o valor exibido é o do cadastro, então uma gravação que falhou não deixa a tela afirmando
  // um número que o servidor não tem.
  it('does not claim the value it could not save', async () => {
    const onChange = vi.fn().mockRejectedValue(httpError(422, { detail: { useful_width_mm: ['Recusada.'] } }));
    renderSection({ usefulWidthMm: 72 }, onChange);

    fireEvent.click(screen.getByRole('button', { name: 'Aumentar Largura útil' }));

    await screen.findByText(/Recusada\./);
    expect(screen.getByText('72 mm')).toBeInTheDocument();
    expect(screen.queryByText('73 mm')).not.toBeInTheDocument();
  });

  it('does not ask when the measuring page could not be sent', async () => {
    vi.mocked(window.electron.printTest).mockRejectedValueOnce(new Error('invalid test print request'));
    renderSection();

    fireEvent.click(screen.getByRole('button', { name: 'Medir' }));

    expect(await screen.findByText(/Não foi possível enviar a página de medição/)).toBeInTheDocument();
    expect(screen.queryByRole('group', QUESTION)).not.toBeInTheDocument();
  });

  it('prints the ordinary test page to check, without measuring', async () => {
    renderSection({ usefulWidthMm: 72 });

    fireEvent.click(screen.getByRole('button', { name: 'Página de teste' }));

    await waitFor(() =>
      expect(window.electron.printTest).toHaveBeenCalledWith(expect.objectContaining({ purpose: 'check' }))
    );
    expect(screen.queryByRole('group', QUESTION)).not.toBeInTheDocument();
  });

  // RF-02: a seção prometia "Fica salvo aqui, não no servidor", que depois desta spec seria mentira.
  it('says the width belongs to the registration and reaches every computer of the shop', () => {
    renderSection();

    expect(screen.getByText('Área imprimível do cadastro')).toBeInTheDocument();
    expect(screen.getByText(/vale em todo computador desta loja que imprima em “EPSON TM-T20”/)).toBeInTheDocument();
  });

  it('promises no local saving anywhere in its text', () => {
    const { container } = renderSection({ usefulWidthMm: 72, appliedUsefulWidthMm: null });

    const text = container.textContent ?? '';
    expect(text).not.toMatch(/não no servidor/);
    expect(text).not.toMatch(/neste computador\. Fica salvo/);
    expect(text).not.toMatch(/Largura útil nesta máquina/);
  });

  // Decisão pendente 6: esconder configuração do servidor por causa desta máquina era o erro que a spec corrige.
  describe('when no printer of this machine answers the registration', () => {
    const missing: ResolvedPrinter = { ...found, resolvedDevice: null };

    it('still offers the adjustment, and says where it takes effect', async () => {
      const { onChange } = renderSection({ printer: missing });

      expect(screen.getByText(/Nenhuma impressora desta máquina atende este cadastro/)).toBeInTheDocument();
      expect(screen.getByText(/vale na máquina onde “Cozinha” estiver instalada/)).toBeInTheDocument();

      fireEvent.click(screen.getByRole('switch', { name: 'Ajustar a largura útil' }));

      await waitFor(() => expect(onChange).toHaveBeenCalledWith(missing, 72));
    });

    // As páginas locais saem nesta máquina: sem dispositivo casado aqui, elas sairiam na impressora padrão,
    // que é justamente a que não se quer testar.
    it('offers neither the measuring page nor the local test page', () => {
      renderSection({ printer: missing });

      expect(screen.queryByRole('button', { name: 'Medir' })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Página de teste' })).not.toBeInTheDocument();
    });
  });

  // O que separa "o painel já tem o valor novo" de "esta máquina já o adotou".
  it('says what is in force on this machine only while it disagrees with the registration', () => {
    const { container } = renderSection({ usefulWidthMm: 72, appliedUsefulWidthMm: 70 });

    expect(screen.getByText(/Em vigor nesta máquina: 70 mm/)).toBeInTheDocument();

    container.remove();
    renderSection({ usefulWidthMm: 72, appliedUsefulWidthMm: 72 });

    expect(screen.queryByText(/Em vigor nesta máquina/)).not.toBeInTheDocument();
  });

  it('says the machine is still automatic while the registration already has a width', () => {
    renderSection({ usefulWidthMm: 72, appliedUsefulWidthMm: null });

    expect(screen.getByText(/Em vigor nesta máquina: automática/)).toBeInTheDocument();
  });

  it('carries the layout classes of each block', async () => {
    const { container } = renderSection({ usefulWidthMm: 72 });

    fireEvent.click(screen.getByRole('button', { name: 'Medir' }));
    const question = await screen.findByRole('group', QUESTION);

    expect(container.querySelector('section')).toHaveClass(styles.root);
    expect(screen.getByText('Área imprimível do cadastro')).toHaveClass(styles.label);
    expect(screen.getByRole('switch', { name: 'Ajustar a largura útil' }).parentElement).toHaveClass(styles.row);
    expect(screen.getByText('Ajustar a largura útil').parentElement).toHaveClass(styles.rowText);
    expect(screen.getByRole('button', { name: 'Medir' }).parentElement).toHaveClass(styles.actions);
    expect(question).toHaveClass(styles.question);
    expect(screen.getByText(/Qual o último número/)).toHaveClass(styles.questionText);
    expect(screen.getByRole('button', { name: '70' }).parentElement).toHaveClass(styles.marks);
    expect(screen.getByText(/vale em todo computador desta loja/)).toHaveClass(styles.hint);
  });

  it('carries the hint class on the notice of a registration with no device here', () => {
    renderSection({ printer: { ...found, resolvedDevice: null } });

    expect(screen.getByText(/Nenhuma impressora desta máquina atende este cadastro/)).toHaveClass(styles.hint);
  });

  // Disabling the stepper on every write would blink it at 40 % and drop its focus between steps.
  it('keeps the stepper and the switch usable while a width is being saved', async () => {
    let finish: () => void = () => undefined;
    const onChange = vi.fn().mockReturnValue(
      new Promise<void>(resolve => {
        finish = resolve;
      })
    );
    renderSection({ usefulWidthMm: 72 }, onChange);

    fireEvent.click(screen.getByRole('button', { name: 'Aumentar Largura útil' }));

    expect(screen.getByRole('button', { name: 'Aumentar Largura útil' })).toBeEnabled();
    expect(screen.getByRole('switch', { name: 'Ajustar a largura útil' })).toBeEnabled();
    finish();
    await waitFor(() => expect(onChange).toHaveBeenCalledTimes(1));
  });

  it('blocks only the print buttons while a page is being queued', async () => {
    let finish: (value: 'enqueued') => void = () => undefined;
    vi.mocked(window.electron.printTest).mockReturnValueOnce(
      new Promise(resolve => {
        finish = resolve;
      })
    );
    renderSection({ usefulWidthMm: 72 });

    fireEvent.click(screen.getByRole('button', { name: 'Página de teste' }));

    expect(screen.getByRole('button', { name: 'Medir' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Página de teste' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Aumentar Largura útil' })).toBeEnabled();
    finish('enqueued');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Medir' })).toBeEnabled());
  });
});
