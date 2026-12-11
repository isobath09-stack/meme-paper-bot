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

## Comandi
`/pnl` risultati · `/open` posizioni aperte · `/pause` · `/resume` · `/size 50` · `/chains solana,base` · `/reset`

## Regola
Lascialo girare almeno 2–4 settimane in simulazione. Se dopo tanti trade `/pnl` non è chiaramente positivo, la strategia non funziona e non va usata con soldi veri.
