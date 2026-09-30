# Phylla

Phylla è una PWA desktop, locale e offline-first per esplorare un albero
filogenetico delle piante e collegarvi i propri esemplari, fotografie e note.

## Avvio

```bash
pnpm install
pnpm migrate
pnpm local
```

`pnpm local` usa sempre `http://127.0.0.1:4173`: mantenere questa origine è
importante perché i dati personali sono salvati in IndexedDB nel browser.
Lo stesso comando può essere avviato anche con `npm run local`.

Per lo sviluppo:

```bash
pnpm dev
pnpm test
pnpm typecheck
pnpm build
```

## Dati e privacy

- Nessun account, backend o sincronizzazione cloud.
- Taxa, esemplari e immagini rimangono nel browser.
- Le ricerche scientifiche contattano direttamente Catalogue of Life/GBIF e
  Open Tree of Life.
- Il comando **Backup** crea un singolo file `.phylla` comprensivo di immagini.

Il dataset iniziale è una migrazione versionata del precedente progetto
`albero-filogenetico-piante`; i record senza una fonte verificata restano
esplicitamente marcati come da revisionare.

Un secondo artifact, `src/data/curated-enrichment.json`, conserva separatamente
un primo arricchimento editoriale verificabile: 15 taxa hanno una nota breve
documentata e 9 di questi anche un nome comune italiano. Le fonti comprendono
Kew POWO, il Portale della Flora d’Italia, RHS, Treccani e l’Università di
Zurigo; ogni riferimento resta associato al taxon e visibile nella scheda
**Fonti**. Un nome comune viene omesso quando è soltanto commerciale, ambiguo o
usato per più specie.

La revisione scientifica inclusa, congelata al 19 luglio 2026, confronta i 335
nodi nominati con **Catalogue of Life 26.6 XR** tramite GBIF Species Match v2 e
con **OpenTree ott3.7draft3 / opentree16.1**. Ha confermato senza modifiche 267
nodi; 63 richiedono ancora giudizio umano e i 5 elementi incompleti originari
restano tali. L'artifact normalizzato e gli hash delle risposte sono conservati
in `src/data/scientific-review.json`.

Per rigenerare deliberatamente la revisione usando le release online correnti:

```bash
pnpm review:scientific
```

Il comando non corregge nomi o relazioni: aggiorna automaticamente soltanto le
conferme esatte con baseline invariata. I database locali già inizializzati
ricevono fonti e identificatori in modo idempotente; override e dati personali
sono esclusi dall'aggiornamento.

Anche l’arricchimento curato è additivo sui database esistenti: i nomi comuni
sono uniti senza duplicati e una nota viene sostituita soltanto se è ancora
vuota o coincide con il valore di partenza. Una nota personale divergente resta
intatta e il conflitto viene registrato nei metadati locali.

## Ordine dei rami (Open Tree)

`src/data/branch-support.json` registra come si dividono i figli di ciascuno
degli 86 nodi con almeno due figli secondo l'albero sintetico di **Open Tree of
Life opentree16.1 / ott3.7draft3**, insieme al verdetto sui 32 cladi anonimi
ereditati. Ogni figlio è rappresentato nel sintetico dai taxa nominati del
proprio sottoalbero che il sintetico colloca, non dal solo identificatore OTT:

- un taxon che nel sintetico non è monofiletico (rotto) è rappresentato dal suo
  nucleo maggioritario: una foglia locale sempre, un nodo interno quando è il
  primo nodo collocabile della sua unità (il figlio stesso, o il primo taxon
  sotto un nodo anonimo o non collocabile), oltre che dai suoi discendenti
  nominati. Più in basso bastano i discendenti. Così Malpighiales conta anche
  per le punte fuori da Euphorbieae (Populus), e Orchidaceae per le orchidee
  che non sono Phalaenopsis;
- il nucleo maggioritario si cerca partendo dal MRCA dei membri tassonomici
  del taxon e scendendo, finché serve, nel figlio che ne contiene la
  maggioranza stretta del peso. Il peso di un membro sono le sue punte nel
  sintetico; i membri innestati dalla sola tassonomia sul MRCA non contano. Il
  nucleo è il primo clade di questa discesa che non contiene ancore di altri
  taxa del seed e le cui punte sono per la maggior parte del taxon: tutto
  l'ordine per Gentianales, che contiene due sole punte estranee; per
  Icacinales il clade accanto alle lamiidi principali, non quello che contiene
  anche Garryales. Se nessun clade soddisfa entrambe le condizioni vale il
  primo senza altri taxa (Hibiscus, parafiletico rispetto ad altri generi,
  senza Gossypium hirsutum), altrimenti il più profondo, segnato come impuro.
  Un nucleo che contiene il nucleo di un altro taxon viene ricalcolato contro
  tutte le ancore: Asparagales, che al primo giro conteneva il nucleo di
  Liliales per via di Streptopus, che OTT classifica fra le Asparagaceae;
- un ordine vuoto nella tassonomia OTT (`barren`, quindi potato dal
  sintetico) è rappresentato dalla sua famiglia tipo, che per nomenclatura ne
  fa parte (Vahliales → Vahliaceae, ICN art. 17.1); la sostituzione è
  registrata nell'audit;
- un'ancora che nel sintetico contiene l'ancora di un fratello non decide da
  sola la posizione del figlio, perché riflette una circoscrizione diversa da
  quella del seed: l'OTT Monstereae (ott61088) comprende Spathiphyllum, che il
  seed tiene in Spathiphylleae. Se il figlio ha altre ancore quella viene messa
  da parte (`setAside` nell'audit) e decidono le altre: Monstera ed Epipremnum,
  che il sintetico separa nettamente da Spathiphyllum. Un figlio fatto soltanto
  di ancore di questo tipo contiene il fratello ed è annidato (`^`).

Ogni raggruppamento viene poi riverificato, a livello dei figli locali, sugli
alberi sorgente esatti usati dalla sintesi (quelli che Open Tree indica a
sostegno o in conflitto sui nodi del sintetico). In ciascun albero una punta
conta per il figlio che ne contiene il nodo, con due precisazioni:

- se il nucleo maggioritario di un figlio resta impuro, cioè contiene anche
  altri figli, contano per quel figlio soltanto le punte dei suoi membri
  tassonomici collocati nel nucleo (con opentree16.1 non succede più);
- un figlio che in un albero sorgente non forma un clade è rappresentato dal
  suo clade maggioritario, e le sue punte fuori da quel clade, che sono una
  minoranza (punte vaganti), non contano. Un'incompatibilità che riguarda
  soltanto punte vaganti viene quindi ignorata, mentre un clade maggioritario
  annidato con un fratello conta come contraddizione.

Sono scartate anche le copie di un taxon ripetuto che non formano un clade
nell'albero originale, perché la loro posizione è arbitraria (tipicamente
negli alberi di famiglie geniche, come Qi et al. 2013, `ot_2089`, con 58 taxa
ripetuti). Open Tree le conta invece come conflitti. Rifacendo la verifica
senza scartarle, `ot_2089` contesterebbe tre raggruppamenti che oggi nessuno
studio contraddice (Cycadopsida + Ginkgoopsida e, in Asparagales,
Amaryllidaceae + Asparagaceae e il gruppo che aggiunge Asphodelaceae), ma
resterebbero continui, perché li sostengono da 4 a 8 studi. Anche prendendo
alla lettera le annotazioni di Open Tree, che segnano `ot_2089` in conflitto
con 43 delle 44 affermazioni che tocca, dieci raggruppamenti oggi continui e
senza studi contrari diventerebbero contestati, ma nessuno tratteggiato.

- **Biforcazione continua**: nessun figlio è annidato in un fratello nel
  sintetico e il raggruppamento è sostenuto da almeno uno studio: o nessuno
  studio lo contraddice e quelli che lo sostengono campionano insieme tutti i
  figli collocati (`supported`), o qualcuno lo contraddice ma gli studi a
  favore sono di più e campionano anch'essi tutti i figli (`contested` a
  maggioranza). La radice di un taxon
  nominato è data per assunta e segue la stessa regola sull'annidamento.
- **Biforcazione tratteggiata**: il raggruppamento è incerto, perché gli studi
  che lo contraddicono sono almeno quanti quelli che lo sostengono, lo sostiene
  solo la tassonomia, nessuno studio lo mette alla prova o nessuno che lo
  sostiene campiona uno dei figli, è un raggruppamento locale che il sintetico
  non conferma, oppure un figlio non è monofiletico rispetto a un fratello nel
  sintetico (annidato in esso, segnato `^`).
- **Pettine**: l'ordine di divergenza non è noto (il sintetico lascia i figli
  irrisolti o un figlio non è collocabile); tutti i rami partono dalla stessa
  barra e nessun annidamento viene inventato. Un figlio non collocabile
  (`unplacedMembers`, segnato `?`) pende dal pettine della radice, ma la sua
  posizione è ignota anche rispetto agli snodi interni: la tela dovrà
  disegnarlo come tale. Un figlio irrisolto (`°`) ha i suoi membri sparsi in
  una politomia del sintetico insieme a un fratello (Crassula accanto a
  Kalanchoe dentro Crassulaceae): non inventa un ordine e non tratteggia.

La soglia è la maggioranza degli studi distinti (più alberi dello stesso studio
contano una volta): se bastasse un solo studio contrario, relazioni da manuale
risulterebbero incerte per un dissenso isolato contro molti studi concordi (le
Amborellales prime fra le angiosperme, `pg_1242` contro 8 studi; le
Orchidaceae prime fra le Asparagales, `ot_1624` contro 7; le due coppie delle
Ericales, `ot_311` contro 4). Con opentree16.1 restano così continue 13
biforcazioni contestate, da 9 contro 1 a 5 contro 3; restano tratteggiate
quelle a parità o in minoranza (Garryales accanto alle lamiidi, 1 contro 1) e
le quattro con un figlio annidato anche se a maggioranza (#0078, #0150, #0174 e
#0257). Delle 113 biforcazioni ne restano tratteggiate 38 (erano 51); i due
pettini sono continui. Stato ed evidenze restano quelli verificati: la soglia
decide soltanto il tratto.

Tratto e forma sono indipendenti: `stroke` dipende soltanto dallo stato, dai
figli annidati e, per un raggruppamento contestato, dal conto degli studi;
`shape` soltanto dal numero di bracci (pettine da tre in su), quindi un pettine
può essere tratteggiato se il suo stato non è continuo.

La copertura del child-set (`branchCoverage` nella revisione scientifica) resta
un'informazione separata e non entra in questo file; `children[*].anchoring`
conta soltanto le foglie locali di un figlio che hanno un'ancora nel
sintetico. La tela non legge ancora il file: l'integrazione con il disegno
arriverà in un passo successivo, e sostituirà le risoluzioni scritte a mano in
`src/scientific-resolutions.ts` invece di affiancarle.

Per rigenerarlo interrogando l'API di Open Tree (la release deve coincidere con
quella della revisione scientifica) e poi ricontrollarlo senza rete:

```bash
pnpm review:branch-support
pnpm check:branch-support
```

Il primo comando scrive tutti insieme, o nessuno, il file di runtime, l'audit
`data/opentree/branch-support.audit.json` e la registrazione
`data/opentree/opentree16.1+ott3.7draft3.recording.json` (una riga per
richiesta); a freddo fa circa 1.700 richieste e scarica circa 100 MB in una decina di
minuti, soprattutto per i nuclei dei taxa rotti. Le
risposte accettate restano in `.cache/opentree/` (esclusa da git) per
riprendere un'esecuzione interrotta: una risposta non valida (una pagina HTML
con stato 200, o una forma a cui manca un campo che la pipeline legge) non
entra mai nella cache, e una voce non valida lasciata da una versione
precedente viene riscaricata; `--no-resume` riscarica tutto e sostituisce la
cache. Un albero sorgente citato dalla sintesi che files.opentreeoflife.org
non restituisce più (404) non entra nella cache nemmeno lui, quindi una
ripresa lo richiede; l'esecuzione continua ma stampa un `Avviso:` con
l'albero e le affermazioni che ne perdono la verifica, riportato anche in
`warnings` dell'audit. Dove Open Tree lo indica in conflitto l'albero conta
ancora come contrario, non verificato (`tier2: "unavailable"`); dove lo indica
a sostegno, il sostegno si perde. Con opentree16.1 tutti i 55 alberi citati
sono disponibili. Il secondo comando ripete la pipeline
sulla sola registrazione e fallisce con un diff per genitore se i file salvati
non coincidono. La registrazione conserva le risposte dell'API come proiezioni
e gli alberi sorgente del Tier 2 già proiettati sulle ancore (`sourceTrees`:
newick ridotto, punte scartate), quindi il controllo non ripete download,
filtro delle copie ripetute, mappatura delle punte e proiezione; quelle parti
sono coperte dai test unitari e da `scripts/lib/make-fixtures.mjs`, che
riproietta tre alberi dalla cache e li confronta con la registrazione.

Restano fuori dai confronti soltanto i campi che dipendono dal giorno o dalla
rete: `provider.recordedOn` del file di runtime (escluso anche da
`contentSha256`), `recordedOn` e `requests` della registrazione e `requests`
dell'audit. `recordingSha256` copre le proiezioni delle risposte e gli alberi
sorgente proiettati, senza `recordedOn`, `requests` e i corpi grezzi delle
risposte (`rawSha256`, conservato come provenienza): una modifica dei metadati
di uno studio che non cambia la proiezione non lo cambia.
`--tier2=off` è solo diagnostico e non scrive nulla. Open Tree serve soltanto
l'ultima sintesi, quindi la registrazione è l'unico modo per rigenerare questa
release: con una nuova sintesi si esegue prima `pnpm review:scientific`, poi
`pnpm review:branch-support`, e si salvano insieme seed, revisione, file di
runtime, audit e nuova registrazione. `--synth=<id>` dichiara soltanto la
release attesa: se non coincide con quella della revisione il comando esce con
3 prima di ogni richiesta.

Codici di uscita di `scripts/review-branch-support.mjs`:

- `0`: esecuzione riuscita (file scritti, controllo superato o diagnostica con
  `--tier2=off`);
- `1`: controllo fallito (i file salvati differiscono dal ricalcolo), file
  generato non valido, risposta HTTP inattesa o con una forma sbagliata, id
  rifiutati da `induced_subtree`, registrazione di formato sconosciuto, errore
  interno;
- `2`: argomenti non validi (anche `--tier2=off` insieme a `--check`);
- `3`: release diversa da quella attesa all'avvio (`--synth`, le risposte di
  `/about` o l'intestazione della registrazione);
- `4`: la release cambia durante l'esecuzione, o una risposta porta un'altra
  sintesi o tassonomia;
- `5`: errore di rete dopo i tentativi (timeout, 429, 408, 5xx);
- `6`: superato il limite di richieste o di byte (`--max-requests`,
  `--max-bytes`);
- `7`: replica di una richiesta assente dalla registrazione, o registrazione
  mancante;
- `8`: la topologia del seed non coincide con quella della revisione
  scientifica (rigenerare prima `pnpm review:scientific`).

## Interfaccia Poster

Phylla usa una sola tela Poster, con blocchi non trascinabili e colonne
editoriali allineate per rango. L'aspetto dei blocchi si può cambiare
manualmente tra **Compatti** (solo nome) e **Dettagliati**; la scelta resta
memorizzata nel browser. Ogni colonna adatta la propria larghezza al nome
canonico più lungo che contiene.

Le biforcazioni ortogonali occupano corsie neutre calcolate fra le colonne:
procedono sempre verso destra e non attraversano blocchi o fasce colorate.
La staffa di una diramazione è continua quando il gruppo di figli è completo;
diventa tratteggiata quando nell'albero sono rappresentati solo alcuni figli o
la copertura non è dimostrata, mentre il tratto entrante da sinistra resta
continuo. Una topologia indotta da OpenTree dimostra la relazione fra i taxa
consultati, non l'esaustività del child-set: per questo i rami nominati restano
tratteggiati finché una fonte non ne certifica esplicitamente la copertura.
Gli sfondi editoriali sono mostrati soltanto da **CLASSE** (ancorata a
Angiosperme) a **GENERE**; cladi e ranghi successivi restano su fondo neutro.
Ricerca e inspector si aprono sopra la tela, mentre minimappa e controlli di
zoom sono disponibili dalla toolbar flottante. Rotella e trackpad spostano la
tela sui due assi e l'inspector mostra l'intero percorso dalla radice al taxon.
