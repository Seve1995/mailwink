# Mailwink

[English](README.md)

Estensione per Chrome: numero di messaggi da leggere sull'icona, notifica con un suono a scelta e un popup per leggere, archiviare, cestinare e rispondere senza aprire Gmail. Funziona con uno o più account Gmail.

Usa la Gmail API con un progetto Google Cloud creato da te. Non passa da server di altri.

## 1. Caricare l'estensione

1. Apri `chrome://extensions` e attiva **Modalità sviluppatore**.
2. Premi **Carica estensione non pacchettizzata**.
3. Scegli la cartella che contiene direttamente `manifest.json`.

Si apre la pagina delle opzioni. L'ID deve essere `dllbolhihmbllelomfcdmelnbpbhehek`. È fisso, anche se sposti la cartella.

Non eliminare la cartella: Chrome la usa a ogni avvio.

## 2. Collegare un account Gmail

Google permette a un'app di leggere la posta solo tramite un progetto registrato. Qui il progetto lo crei tu, quindi nessun altro sviluppatore ha accesso alla tua posta.

1. Con l'account Gmail da collegare apri la [modalità Personal](https://console.cloud.google.com/auth/overview/personal) di Google Cloud. Scegli **Applicazione web** e aggiungi questo URI di reindirizzamento autorizzato, con la barra finale:

   ```
   https://dllbolhihmbllelomfcdmelnbpbhehek.chromiumapp.org/
   ```

2. Continua e copia l'**ID client**, che finisce con `.apps.googleusercontent.com`. Il *client secret* non serve: non incollarlo e non condividerlo.
3. Apri la [pagina della Gmail API](https://console.cloud.google.com/apis/library/gmail.googleapis.com), controlla che in alto sia selezionato il nuovo progetto e premi **Abilita**.
4. Nelle opzioni dell'estensione premi **+ Aggiungi account**, incolla l'ID client, premi **Salva e aggiungi account** e concedi il permesso per Gmail.

Un progetto Personal accetta solo l'account che lo ha creato. Per un altro account ripeti i passaggi 1–3 con quell'account, poi premi **+ Aggiungi account** e sceglilo. Google lo rifiuta perché non appartiene al primo progetto, e la pagina mostra dove incollare il nuovo ID. Ogni account già collegato continua a usare il proprio.

<details>
<summary>Un solo progetto per più account</summary>

[Crea un progetto](https://console.cloud.google.com/projectcreate) e abilita la Gmail API. In [Google Auth Platform](https://console.cloud.google.com/auth/overview) scegli **Esterno** come pubblico, aggiungi i tuoi indirizzi tra gli **Utenti di prova** e crea un client di tipo **Applicazione web** con lo stesso URI.

Google avvisa che l'app non è verificata e, in modalità di test, l'accesso scade ogni 7 giorni. Per togliere la scadenza bisogna pubblicare l'app, e Google può richiedere una home page e un'informativa sulla privacy pubbliche.

</details>

## Uso

- **Numero blu**: messaggi da leggere, sommati tra gli account. **Numero marrone o `!`**: almeno un account ha un problema. Passa il mouse sull'icona per leggere quale.
- Nell'elenco, le azioni compaiono passando il mouse su un messaggio.
- **Elimina** sposta nel cestino. Archivia, spam e cestino si possono annullare per qualche secondo.
- Se usi le schede di Gmail (Principale, Promozioni…), nelle opzioni puoi contare solo la scheda Principale. In quel caso il conteggio si ferma a 500.
- Se il numero non torna con Gmail: qui si contano i singoli messaggi, mentre Gmail di solito conta le conversazioni.
- La risposta è di solo testo, va al mittente (o all'indirizzo di risposta che ha indicato) e non riporta il messaggio originale. Per allegati, rispondi a tutti e inoltro usa **Apri in Gmail**.

## Privacy

| | |
|---|---|
| **Cosa legge** | Numero dei non letti; mittente, oggetto e anteprima dei messaggi in elenco o da notificare; il testo solo dei messaggi che apri |
| **Dove vanno i dati** | Tra il tuo browser e Google (`accounts.google.com`, `gmail.googleapis.com`, `oauth2.googleapis.com`). Se apri una mail con immagini remote, anche ai server che le ospitano, a meno che tu non le blocchi |
| **Cosa salva sul disco** | Indirizzi degli account, ID client e opzioni |
| **Cosa tiene in memoria** | Token di accesso (circa un'ora), conteggi, bozze di risposta; mittente, oggetto e anteprima degli ultimi 20 messaggi di ogni elenco. Si cancella alla chiusura del browser |
| **Cosa non salva sul disco** | Messaggi, password, cronologia. Nessun log e nessuna statistica |

Limiti da conoscere:

- **Il permesso è più ampio dell'uso.** Per spostare nel cestino Google richiede `gmail.modify`, che permette anche di leggere tutta la posta e inviare. Non permette di eliminare definitivamente saltando il cestino. L'estensione invia solo quando premi **Invia**.
- **I travestimenti vengono segnalati.** Se il testo di un link nomina un altro sito, accanto compare la vera destinazione. I caratteri invisibili vengono tolti dai nomi e sei avvisato se la risposta andrebbe a un indirizzo diverso dal mittente. È un aiuto, non riconosce ogni truffa.
- **I nuovi messaggi appaiono in una notifica di Windows**, che l'estensione ritira dopo 12 secondi. Nel frattempo mittente, oggetto e anteprima passano da Windows. Le notifiche vanno abilitate per Chrome. Nelle opzioni puoi scegliere invece la finestrella dell'estensione, oppure nessun avviso.
- **Le immagini remote sono visibili.** Il browser le scarica dai server scelti dal mittente, che può sapere quando hai aperto il messaggio e il tuo indirizzo IP. Quelle dichiarate invisibili, di solito usate per tracciarti, non vengono mai caricate. Nelle opzioni puoi bloccarle tutte e mostrarle un messaggio alla volta con **Mostra immagini**.
- **I link** portano fuori da Google. Passaci sopra il mouse per vedere l'indirizzo vero.
- **Tipo di autorizzazione.** L'estensione riceve un token che dura circa un'ora e lo rinnova usando la sessione Google aperta nel browser. Google consiglia ai siti web un altro metodo, che qui obbligherebbe a salvare sul disco un segreto e un token di lunga durata. Il rischio che Google segnala è l'intercettazione del token durante il reindirizzamento: qui il reindirizzamento viene fermato da Chrome e non raggiunge alcun sito. Se Google ritirasse questo metodo, l'estensione andrebbe aggiornata.
- Se esci da Google nel browser, dopo al massimo un'ora l'estensione chiede di ricollegarti.

## Togliere l'accesso

Nelle opzioni premi **Rimuovi** accanto all'account: l'estensione chiede a Google di revocare il permesso. Puoi controllare o farlo a mano nella pagina [App e servizi di terze parti](https://myaccount.google.com/connections).

## Sviluppo

Nessuna compilazione e nessuna dipendenza.

```
npm test                 # logica, con risposte Gmail simulate
npm run test:browser     # estensione vera in Edge headless, con un finto Google locale
```

La seconda prova richiede Microsoft Edge e `openssl` (incluso in Git per Windows). Usa un profilo temporaneo e non tocca il tuo account.

Dopo una modifica ai file, premi il pulsante di ricarica sulla scheda dell'estensione in `chrome://extensions`.

## Licenza

[MIT](LICENSE). Progetto indipendente, non affiliato a Google. Gmail è un marchio di Google LLC.
