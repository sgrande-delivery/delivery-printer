import { api } from './api';
import type { Printer } from 'renderer/types/printer';

// No pagination parameter, on purpose: the delivery-api validates `rows` against a closed
// list ([10, 20, 50, 100], GetPrintersRequest) and answers 422 to anything else. Sending
// neither `page` nor `rows` makes it return every printer of the restaurant as a plain array.
export async function fetchPrinters(): Promise<Printer[]> {
  const response = await api.get<Printer[]>('/printers');

  return response.data;
}

// What PUT /printers/:id takes, and it has to be the WHOLE record.
//
// `name` and `address` are both `required` in the API's UpdatePrinterRequest: a payload
// with only the name answers 422. `copies` is min 1 / max 3 there.
//
// The other fields are `sometimes`, which reads like "optional" and is not: omitting one
// does not keep its value, it RESETS it. `UpdatePrinterInput` is a DTO whose absent keys
// keep the property defaults (`activated = true`, `station = null`, `paper_width = 80`,
// `copies = 1`) and `PrinterRepository::update()` writes all six columns from it. A PUT
// without `activated` therefore re-activates a printer the operator had turned off.
export type PaperWidth = 58 | 80;

export interface UpdatePrinterPayload {
  name: string;
  address: string;
  activated: boolean;
  copies: number;
  // The closed set the API validates, measured in the delivery-api: UpdatePrinterRequest.php:29 is
  // `Rule::in(PrinterPaperWidthEnum)` (58 and 80 only) and the table has
  // `CHECK (paper_width IN (58, 80))`. A third value is a 422, so the write type says so.
  paper_width: PaperWidth;
  station: string | null;
  // A área imprimível do cadastro (spec 109). `null` explícito é "automática" — e **zero não é
  // "desligado"**: zero seria uma largura de 0 mm.
  //
  // Estes dois campos são a exceção ao parágrafo acima: para eles, chave AUSENTE no PUT preserva o
  // valor gravado (a API distingue ausente de `null` por reflexão no Dto), e só `null` explícito apaga.
  // Mesmo assim os dois são obrigatórios aqui, e é de propósito: a API avalia "altura não nula exige
  // largura não nula" sobre o estado DEPOIS do PUT (spec da delivery-api, RN-09b), então limpar só a
  // largura num cadastro que tem altura gravada responde 422. Obrigar o par no tipo é o que faz
  // "desligar a área imprimível" ser as duas chaves nulas no mesmo corpo, e não um 422.
  useful_width_mm: number | null;
  page_height_mm: number | null;
  // A fonte do cadastro e as duas exceções por tipo (spec 119). Valem a mesma regra dos dois campos acima:
  // chave AUSENTE preserva o valor gravado e só `null` explícito apaga. Mesmo assim os três são obrigatórios
  // aqui, pela mesma razão — o payload é o registro inteiro, e deixar um de fora é escolher calado o que
  // acontece com ele. `null` no geral é "herda da loja"; `null` num tipo é "segue o geral desta impressora".
  font_size_px: number | null;
  bill_font_size_px: number | null;
  shipment_font_size_px: number | null;
}

export async function updatePrinter(id: number, payload: UpdatePrinterPayload): Promise<void> {
  await api.put(`/printers/${id}`, payload);
}

// Own route on purpose, instead of flipping `activated` through the PUT: it is atomic (the
// only transactional use case of the module, and the flip is a single `NOT activated`
// statement) and needs neither `name` nor `address`. It is not idempotent — two calls land
// back on the original state — so the caller has to keep the operator from firing it twice.
export async function togglePrinterActive(id: number): Promise<void> {
  await api.patch(`/printers/${id}/toggle-active`);
}
