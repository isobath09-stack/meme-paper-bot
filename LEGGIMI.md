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

## Tre strategie insieme (sempre simulate)
- 📈 **Momentum**: entra quando il token sta già salendo (+5%…+90% in 1h; sopra +100% perdeva sempre). Uscita: metà a +100%, trailing 30%, stop -30%.
- ⚡ **Early**: entra quando sta appena partendo (0…+40% in 1h, +1…+15% in 5 min, volume che accelera). Uscita: metà a +60%, trailing 25%, stop -25%.
- 📰 **News**: ogni 10 minuti legge Google Trends (USA e UK), Google News e i trending di CoinGecko. Entra solo su token **giovani (meno di 24 h) con lo stesso nome di un argomento di cui si sta parlando adesso** (es. una notizia su "Punch" → token PUNCH). Uscita: metà a +100%, trailing 30%, stop -30%.
Le posizioni aperte vengono controllate ogni 15 secondi. Prima di ogni entrata: controllo anti-rug su RugCheck.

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
