// O que a delivery-api emite em print_board e print_board_billing, e o socket-api repassa sem tocar
// (board.controller.ts:64). Medido em 2026-11-28 na master da delivery-api:
//
//   print_board         PrintBoardSessionUseCase.php:22-27 → { restaurant_id, restaurant_uuid, id }
//   print_board_billing PrintBoardBillUseCase.php:55-59    → { id, restaurant_uuid }
//                       (o board_movement_id é removido em PrintBoardBillingUseCase.php:30)
//   print_board_payment fora desta medição: o BoardPaymentPrintRequest, abaixo, segue o contrato
//   board.waiter_called idem: WaiterCallNotificationHandler.php → { id, board_movement_id, board_number, … }
//
// O número da mesa NÃO vem em nenhum dos dois medidos. Fica opcional porque a resposta não é validada
// contra o tipo declarado aqui: campo obrigatório que o servidor não manda vira `undefined`
// impresso no rótulo, que é o que aconteceu. Declare só o que se usa.
export interface BoardPrintRequest {
  id: string;
  restaurant_id?: number;
  restaurant_uuid?: string;
  board_number?: string;
}

// O que o delivery-socket-api repassa em print_board_payment (contrato da spec 67 daqui, da 61 do socket e
// da 1466 da delivery-api). O emissor manda também restaurant_id e restaurant_uuid, que só endereçam a sala.
// O board_number é prometido, e fica opcional pelo mesmo motivo do BoardPrintRequest.
export interface BoardPaymentPrintRequest {
  id: string;
  payment_id: string;
  board_number?: string;
}

// board.waiter_called é evento de domínio, e não pedido de impressão (spec 150). Aqui o `id` é o da CHAMADA, ao
// contrário dos print_board*, em que ele é o da sessão: a sessão vem em board_movement_id.
export interface BoardWaiterCalledEvent {
  id: string;
  board_movement_id: string;
  board_number?: string;
}
