// O que a delivery-api emite em print_board e print_board_billing, e o socket-api repassa sem tocar
// (board.controller.ts:64). Medido em 2026-11-28 na master da delivery-api:
//
//   print_board         PrintBoardSessionUseCase.php:22-27 → { restaurant_id, restaurant_uuid, id }
//   print_board_billing PrintBoardBillUseCase.php:55-59    → { id, restaurant_uuid }
//                       (o board_movement_id é removido em PrintBoardBillingUseCase.php:30)
//
// O número da mesa NÃO vem em nenhum dos dois. Fica opcional porque a resposta não é validada
// contra o tipo declarado aqui: campo obrigatório que o servidor não manda vira `undefined`
// impresso no rótulo, que é o que aconteceu. Declare só o que se usa.
export interface BoardPrintRequest {
  id: string;
  restaurant_id?: number;
  restaurant_uuid?: string;
  board_number?: string;
}
