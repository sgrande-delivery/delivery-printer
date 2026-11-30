import { api } from './api';
import type { ReceiptResponse } from './printQueue';

// O rótulo que a Fila e o Histórico mostram para este trabalho, e o sujeito das frases de falha. Mora aqui,
// com a busca, porque os dois caminhos que pedem o comprovante — o evento do painel e a tela de teste —
// precisam do MESMO rótulo: dois textos diferentes para o mesmo trabalho é o que o suporte lê como dois
// trabalhos.
export const TEST_RECEIPT_LABEL = 'o comprovante de teste';

// O comprovante de teste do cadastro, renderizado pela delivery-api com a configuração vigente do
// restaurante e a bobina do cadastro de destino (spec 109, RF-05). A resposta tem a MESMA forma do
// comprovante de pedido — um item por impressora, aqui sempre um, com `copies: 1` e `device_name` igual
// ao `printers.name` do cadastro —, e é por isso que o `enqueueReceipts` serve sem contrato novo.
//
// Nada daqui é montado no app: a página de teste e a de medição locais (src/main/testPrintPage.ts) são a
// única exceção do repo e não crescem (RN-09).
export async function fetchTestReceipt(printerId: number): Promise<ReceiptResponse[]> {
  const response = await api.get<ReceiptResponse[]>(`/printers/${printerId}/test-print`);

  return response.data;
}
