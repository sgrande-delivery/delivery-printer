// What GET /printers returns. The telemetry columns (status, last_print, jobs_*) were
// removed from the database, so they are deliberately not declared here: the admin
// fills them live through the socket, and this app does not receive them.
export interface Printer {
  id: number;
  name: string;
  address: string;
  activated: boolean;
  // The API accepts more values than the admin's type declares; not narrowed on purpose.
  station: string | null;
  paper_width: number;
  copies: number;
  // A área imprimível do cadastro (spec 109). Opcionais e nulos porque a resposta não é validada
  // contra este tipo e porque "sem valor" é o estado normal: a impressora é automática.
  useful_width_mm?: number | null;
  page_height_mm?: number | null;
  // O tamanho da fonte do cadastro, e as duas exceções por tipo de documento (spec 119). Mesma razão de
  // serem opcionais e nulos: "sem valor" é o estado normal — a impressora segue o tamanho da loja.
  font_size_px?: number | null;
  bill_font_size_px?: number | null;
  shipment_font_size_px?: number | null;
}
