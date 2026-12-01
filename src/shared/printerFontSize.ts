// O conjunto fechado que as duas telas deste app oferecem, e o mesmo que o painel oferece: `min` 12, `max` 24
// e `step` 2 produzem exatamente [12, 14, 16, 18, 20, 22, 24].
//
// A régua da `delivery-api` é mais larga (8 a 32) de propósito: ela é guarda contra o absurdo — fonte 0
// imprime comprovante em branco —, não o vocabulário da interface.
export const FONT_SIZE_MIN_PX = 12;
export const FONT_SIZE_MAX_PX = 24;
export const FONT_SIZE_STEP_PX = 2;

// O ponto de partida quando o operador liga o ajuste sem a loja ter um tamanho conhecido.
export const DEFAULT_PRINTER_FONT_SIZE_PX = 16;

export function fontSizeOptions(): number[] {
  const options: number[] = [];

  for (let value = FONT_SIZE_MIN_PX; value <= FONT_SIZE_MAX_PX; value += FONT_SIZE_STEP_PX) {
    options.push(value);
  }

  return options;
}
