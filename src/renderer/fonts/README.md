# A fonte de ícones, no pacote

`material-symbols-outlined-subset.woff2` é a **Material Symbols Outlined** recortada aos 40 símbolos que a UI usa: os do desenho da spec 38, mais os que vieram depois (o `payments`, na spec 67, o `request_quote`, na 142, e o `room_service`, na 150).

Ela mora aqui, e não no Google Fonts, por causa da **RN-01**: nada visual deste app vem da internet, porque o PDV pode estar sem rede exatamente quando precisa imprimir. O desenho declara um `<link>` para `fonts.googleapis.com` (`design/printer-v2.dc.html:11`) e essa linha **não atravessa** para o app.

## Por que recortada

| Versão                                  | Tamanho                       |
| --------------------------------------- | ----------------------------- |
| fonte variável completa (~3 mil ícones) | **2 367 840 bytes** (2,37 MB) |
| este recorte (40 ícones)                | **25 764 bytes** (25,2 kB)    |

98,9 % menor. Sem o recorte, a fonte sozinha seria **4,5×** o bundle inteiro do renderer (518 kB).

## Como foi gerada, e como gerar de novo

A receita **não fixa versão upstream**: o Google atualiza glifos, então regerar dá bytes diferentes do `sha256` abaixo. Isso é esperado; o hash serve para distinguir "regerado de propósito" de "trocado sem querer".

A API do Google Fonts recorta por nome de ícone. Trocar a lista no `icon_names`, pegar a URL do `src: url(...)` do CSS devolvido e baixar o woff2. **Os dois `curl` precisam de um User-Agent de navegador**: sem ele o Google devolve CSS com três blocos `@font-face` em `format('truetype')`, e o arquivo salvo sairia **TTF com nome `.woff2`**. Com o UA vem um bloco só, `format('woff2')`. Trabalhe fora do repo (o `ms.css` não é commitado) e confira com `file` (tem de dizer _Web Open Font Format (Version 2)_) e com o tamanho (na ordem de 25 kB; centenas de kB é a fonte inteira, sem o `icon_names`):

```bash
UA="Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
ICONS="add,arrow_back,cancel,check,check_circle,chevron_right,close,cloud_done,cloud_off,downloading,error,history,hourglass_top,info,logout,new_releases,payments,person,print,progress_activity,radio_button_checked,radio_button_unchecked,receipt,receipt_long,remove,request_quote,restart_alt,room_service,schedule,search,skillet,space_dashboard,stacks,table_restaurant,task_alt,tune,two_wheeler,visibility,visibility_off,warning"
curl -s -A "$UA" "https://fonts.googleapis.com/css2?family=Material+Symbols+Outlined:opsz,wght,FILL,GRAD@20..48,300..500,0..1,0&icon_names=$ICONS" -o ms.css
curl -s -A "$UA" "$(sed -n 's/.*src: url(\([^)]*\)) format.*/\1/p' ms.css)" -o material-symbols-outlined-subset.woff2
file material-symbols-outlined-subset.woff2
```

**A armadilha:** ícone novo no `Icon.tsx` **não aparece** se o recorte não for gerado de novo — ele simplesmente não está na fonte, e a tela mostra o nome em texto ou nada. Por isso a união de nomes do `Icon.tsx` e a lista do `icon_names` são a **mesma** lista, e mudar uma sem a outra é o defeito.

## O que foi medido nesta fonte (2026-12-23)

- `wOF2` válido, 17 tabelas, 89 glifos, `totalSfntSize` de **52 032** bytes (o sfnt depois de descomprimir)
- `sha256` do arquivo: `1952716bc62f62479926cdfe5d7c9172164071e0b7524f6cd6b187d82785d3c8` — se ele mudar sem alguém regerar o recorte de propósito, a fonte foi trocada
- `cmap` com 88 codepoints: o espaço, as **24 letras** necessárias para escrever os nomes (`_abcdefghiklmnopqrstuvwy`) e **63 PUA** (entre eles `U+E8AD`, o `print`)
- `GSUB` presente (2 010 bytes), com as 60 ligaduras dentro de um **extension lookup** (tipo 7, apontando para
  quatro subtabelas de tipo 4) alcançado pela feature **`rlig`** — é por esse tipo 7 que o decodificador de
  `src/renderer/__tests__/iconFont.ts` tem o ramo que tem; a **`rclt`** também está declarada, mas **sem lookup no padrão** (`lookupIndexCount` 0; ela só entra com `FILL` 1, por `FeatureVariations`, para trocar o ícone pela forma preenchida), então quem liga os ícones é só a `rlig`
- **os 40 nomes da união `IconName` têm ligadura**, conferido pelo teste `has a ligature in the font subset for every name of the union` (decodifica o `GSUB` do arquivo), e o mesmo teste **falha** contra o recorte anterior, de 39 nomes
- **Por que as contagens crescem mais que a lista:** os 89 glifos são os 40 ícones, **23 formas preenchidas** (`FILL` 1), as 24 letras, o espaço e o `.notdef`. As 60 ligaduras são os 40 nomes e **20 apelidos** (`verified` → `new_releases`, `local_printshop` → `print`), e os 63 PUA são os 40 ícones e 23 codepoints alternativos. O `room_service` (`U+EB49`) deu **+2** glifos (contorno e preenchido), **+1** PUA e **+1** ligadura: não tem apelido nem letra nova. As 59 ligaduras anteriores continuam com os mesmos nomes e desenhos. As medidas de 2026-12-18 (87 glifos, 87 codepoints, 62 PUA, 59 ligaduras, 50 932 bytes de sfnt, `GSUB` de 1 980 bytes) foram refeitas com o fontTools sobre o recorte antigo e conferem. Diferença maior que a da lista **não** é sinal de recorte errado.

**Consequência prática, e é o ponto que não se adivinha:** o desenho escreve `-webkit-font-feature-settings: 'liga'`, mas esta fonte **não usa `liga`** — usa `rlig`, que é _required ligature_ e o Chromium aplica **por padrão**. Ou seja: declarar só `'liga'` funcionaria por acidente, e mexer nessa linha achando que ela é o que liga os ícones quebraria a tela sem explicação. Não dependa dela; se quiser ser explícito, declare `font-feature-settings: 'liga' 1, 'rlig' 1`.

Pelo mesmo motivo, ferramenta que lê ligadura por `liga` (o `opentype.js`, por exemplo) reporta **zero ligaduras** nesta fonte. Isso é limitação da ferramenta, não defeito da fonte.
