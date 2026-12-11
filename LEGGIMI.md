# Memecoin paper bot

Bot Telegram che ogni minuto guarda i token nuovi su DexScreener (Solana), sceglie quelli forti con regole fisse e fa **trading simulato** (paper). **Non tocca nessun wallet e non usa soldi veri.**

## La strategia (dalle ricerche)
1. **Entra solo se** (almeno 6 controlli su 8, i primi due obbligatori):
   - market cap tra $20K e $300K
   - liquidità almeno $10K e almeno l'8% del market cap
   - età tra 15 minuti e 5 giorni
   - volume ultima ora almeno $20K
   - almeno 60 acquisti nell'ultima ora
   - acquisti almeno 1.3 volte le vendite
   - prezzo ultima ora tra +5% e +150% (non insegue i pump già esplosi)
   - negli ultimi 5 minuti non sta crollando (più di -10%)
2. **Esce con un piano deciso prima:**
   - a **+100%** vende metà → hai già ripreso i soldi
   - il resto lo vende se scende del **30% dal massimo**
   - se prima scende del **30%**, chiude tutto (stop loss)
   - dopo **24 ore** chiude comunque
3. Conta il **2% di commissioni/slippage** per ogni acquisto e vendita.

## Come avviarlo
1. Su Telegram apri **@BotFather** → `/newbot` → copia il token.
2. Su Railway: nuovo progetto da questa cartella su GitHub, aggiungi la variabile `TELEGRAM_TOKEN` = il token.
   (Sul computer: `TELEGRAM_TOKEN=il_token node bot.mjs`)
3. Scrivi `/start` al tuo bot. Solo la prima chat che lo fa può usarlo.

## Strategia attiva: 🧬 OG (dall'11 dicembre, dal video "How I Buy Memecoins Low & Sell High" di starwifpump)
Idea: quando una coin nuova pompa su una narrativa (es. BEAVER dopo un tweet), la gente va a cercare **l'originale**, la coin più vecchia con lo stesso nome. Il bot la compra prima che arrivino loro.

**Coin che corre (il segnale):** market cap almeno $100K, nata da meno di 48 h, +100% o più (6 h o 24 h), volume 1h almeno $30K.
**L'originale (cosa compra):** stesso ticker o nome, nata almeno 1 h prima della runner (prende la più vecchia), liquidità almeno $5K, market cap $3K–$300K e al massimo 1/4 della runner, non già pompata (+100% in 1h massimo), non sotto dump (5m almeno -5%), almeno 5 acquisti nell'ultima ora, anti-rug ok.
**Uscita:** metà a **+30%**, il resto se scende del 20% dal massimo, stop **-15%**, chiusura dopo 12 h. Una sola entrata per nome ogni 24 h.
Controlla le runner ogni minuto (coin nuove) e ogni 2 minuti (coin delle ultime 48 h + più boostate).

Le altre strategie (Momentum, Early, News, Dip) sono spente ma restano nel codice. Per riaccenderle: variabile Railway `STRATS=D,E` (per esempio Dip + OG).

## Il bot impara
Registra **ogni** token che vede (non solo quelli in cui entra) e lo segue per 6 ore: se fa +50% prima di -30% è una vittoria, se fa -30% prima è una perdita.
Con `/learn` (e da solo una volta al giorno) ti dice:
- come sarebbero andate le due strategie su tutti i token registrati (backtest);
- quali caratteristiche (prezzo 1h, 5m, market cap, liquidità, età, acquisti/vendite, accelerazione del volume) portano davvero ai pump.
I dati restano salvati nel volume Railway `/data` anche quando il bot si aggiorna.

## Comandi
`/pnl` risultati · `/learn` cosa dicono i dati · `/trends` di cosa si parla adesso · `/open` posizioni aperte · `/pause` · `/resume` · `/size 50` · `/chains solana,base` · `/reset`

## Regola
Lascialo girare almeno 2–4 settimane in simulazione. Se dopo tanti trade `/pnl` non è chiaramente positivo, la strategia non funziona e non va usata con soldi veri.
