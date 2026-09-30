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
  Prima di sostituire i dati, il ripristino controlla la struttura dell’albero
  nel file (un solo genitore attivo per taxon, nessun ciclo, nessun taxon
  mancante, rami compressi esistenti) e, se non è coerente, rifiuta il file
  nominando i taxa coinvolti.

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
sono esclusi dall'aggiornamento. Uno spostamento locale si annulla dall’inspector
con **Ripristina collocazione importata**: il taxon torna alla collocazione
importata e allo stato di verifica che aveva prima degli spostamenti, e riceve di
nuovo questi aggiornamenti.

Un taxon aggiunto con **Aggiungi taxon** riceve il rango nel vocabolario del
Poster: `SPECIES` di GBIF diventa **specie**, `tribe` di Open Tree **tribù**,
varietà e forme usano la colonna **SOTTOSPECIE**, mentre i gruppi senza una
colonna propria (sottoclassi, ranghi assenti) diventano clade. Il rango scritto
dalla fonte resta registrato sul taxon: l’anteprima lo indica sotto il rango e
l’Inspector lo mostra come **Rango nella fonte**. Il nuovo taxon si aggancia
all’antenato più vicino già presente nell’albero, dopo i fratelli esistenti, e
l’aggiunta è rifiutata se il Poster non può disegnarla. I taxa aggiunti con
versioni precedenti vengono riportati allo stesso vocabolario all’avvio e dopo
un ripristino.

Anche l’arricchimento curato è additivo sui database esistenti: i nomi comuni
sono uniti senza duplicati e una nota viene sostituita soltanto se è ancora
vuota o coincide con il valore di partenza. Una nota personale divergente resta
intatta e il conflitto viene registrato nei metadati locali.

## Ordine dei rami (Open Tree)

`src/data/branch-support.json` registra come si dividono i figli di ciascuno
degli 86 nodi con almeno due figli secondo l'albero sintetico di **Open Tree of
Life opentree16.1 / ott3.7draft3**, insieme al verdetto sui 32 cladi anonimi
ereditati e, per ciascuno dei 249 nodi con almeno un figlio, a quanta parte dei
suoi figli nella tassonomia di Open Tree mostra il poster (la copertura,
descritta più sotto). Ogni figlio è rappresentato nel sintetico dai taxa nominati del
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
- **Rastrello**: l'ordine di divergenza non è noto (il sintetico lascia i figli
  irrisolti o un figlio non è collocabile); tutti i rami partono dalla stessa
  barra e nessun annidamento viene inventato. Un figlio non collocabile
  (`unplacedMembers`, segnato `?`) pende dal rastrello della radice, ma la sua
  posizione è ignota anche rispetto agli snodi interni: l'Inspector lo dice non
  collocabile nell'albero di Open Tree. Un figlio irrisolto (`°`) ha i suoi
  membri sparsi in una politomia del sintetico insieme a un fratello (Crassula
  accanto a Kalanchoe dentro Crassulaceae): non inventa un ordine e non
  tratteggia, e l'Inspector dice che i loro membri sono mescolati.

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
rastrelli sono continui. Stato ed evidenze restano quelli verificati: la soglia
decide soltanto il tratto.

Tratto e forma sono indipendenti: `stroke` dipende soltanto dallo stato, dai
figli annidati e, per un raggruppamento contestato, dal conto degli studi;
`shape` soltanto dal numero di bracci (rastrello da tre in su), quindi un
rastrello può essere tratteggiato se il suo stato non è continuo. La tela però
non sa ancora tratteggiare un rastrello, i cui bracci condividono la barra: un
test fallisce se una rigenerazione ne produce uno.

### Copertura dei figli

Per ogni nodo con almeno un figlio il file misura anche se il poster ne mostra
tutti i membri: confronta i figli locali con i figli del taxon nella tassonomia
di Open Tree (`taxonomy/taxon_info` con figli e lignaggio). Un figlio OTT è
rappresentato se contiene almeno un nodo nominato del sottoalbero di un figlio
locale; un clade anonimo conta con i suoi discendenti nominati, un ordine vuoto
in OTT con la sua famiglia tipo (Vahliales → Vahliaceae, come per le ancore).

Non contano i figli OTT segnati `barren`, `environmental`, `extinct`,
`extinct_inherited`, `hidden`, `hybrid`, `inconsistent`, `infraspecific`,
`merged`, `not_otu`, `unplaced`, `viral` o `was_container`, quelli esclusi
dalla sintesi (`is_suppressed_from_synth`, che in questa release copre anche
`major_rank_conflict`), i terminali senza rango, i nomi di esemplari (`sp.`,
`aff.`, `environmental sample`, `hybr`) o con la barra (miscugli, incroci e
identificazioni alternative: `Solanum nigrum/americanum`) e, sopra la specie, i
taxa che la sintesi pota o lascia senza punte e quelli che OTT conosce soltanto
dalle liste di nomi (GBIF, IRMNG, WoRMS), senza NCBI né una fonte curata come la
classificazione delle Lamiales (`study713`, che dà Core_Lamiales e Mazoideae):
famiglie e generi fossili che OTT non segna come estinti (Karkeniaceae fra le
Ginkgoales, Laricopsis fra le Pinaceae), notogeneri e sinonimi (Sorbopyrus,
Roulinia), insetti schedati sotto la pianta ospite (Scythris fra le Malvaceae)
e i generi che GBIF lascia nella famiglia accanto alle sottofamiglie che li
contengono (82 nelle Orchidaceae, che ora contano soltanto le 5 sottofamiglie).
Il prezzo è qualche genere vivente che NCBI non ha (Triceratella e Tapheocarpa
fra le Commelinaceae): un totale di generi può essere un po' basso.

`incertae_sedis` e `incertae_sedis_inherited`, invece, non escludono, benché
fossero nell'elenco di partenza: OTT colloca un figlio `incertae_sedis` nel
genitore senza sapere dove al suo interno, quindi è uno dei suoi membri.
Potentilla, Ivesia, Horkelia e Horkeliella stanno nelle Potentilleae fuori da
ogni sottotribù, perché NCBI non ne dà una, e Rosa, Rubus e Filipendula nelle
Rosoideae fuori da ogni tribù: escluderli rendeva complete le Potentilleae con
la sola Fragaria. `incertae_sedis_inherited` dice solo che un antenato è
incertae sedis (tutte le specie di Rosa), mentre `extinct_inherited` esclude,
perché OTT lo dà anche a fossili dentro gruppi viventi (Annulites fra le
Orchidaceae); `sibling_higher` descrive la classificazione, non il taxon.

Un figlio OTT senza rango che la tela non disegna (Core_Lamiales, il clade BOP
delle Poaceae) o che contiene due figli locali senza essere uno di loro è
sostituito dai suoi figli: così Lamiales mostra 2 figli su 24 (23 famiglie e una
tribù), non 2 su 5. Un clade nominato che la mappatura dei nomi non trova in
OTT (`lamiidi`, `Gimnosperme`) è il taxon OTT più basso che ne contiene i
membri, purché non contenga altri nodi del poster: le lamiidi sono le `lamiids`
e le gimnosperme le `Acrogymnospermae`, mentre restano senza taxon `rosidi`,
perché le `rosids` di OTT non comprendono Vitales, ed `eudicotiledoni`, perché
Ranunculales, Proteales, Trochodendrales e Buxales stanno in OTT direttamente
nelle Mesangiospermae, fuori dalle `eudicotyledons`.

Ogni voce di `coverage` ha uno di quattro stati:

- `complete`: sono rappresentati tutti i figli OTT che contano
  (`represented` = `total`); un clade anonimo lo è per costruzione
  (`reason: "local_clade"`), perché è l'unione dei suoi figli locali;
- `partial`: ne manca almeno uno, anche contando come presenti i figli locali
  senza un taxon OTT proprio (`unmatchedChildIds`), e fra i mancanti c'è un
  taxon sopra la specie o una specie nota anche fuori dalle liste di nomi;
- `not_applicable`: i figli sono sottospecie o cultivar;
- `unknown`: il nodo non ha un taxon OTT utilizzabile, il suo taxon non ha
  figli che contano (Pinopsida, Ginkgoopsida e Gnetopsida di OTT sono
  contenitori fossili o fusi), i figli senza taxon potrebbero completare il
  conto (`unmatched_children`) oppure mancano soltanto specie note unicamente
  alle liste di nomi (`unverified_species`). A livello di specie la tassonomia
  non distingue un fossile o un sinonimo da una specie vivente mai sequenziata,
  quindi quel conto non basta né a dire parziale un genere né a dirlo completo:
  è il caso di Ginkgo (103 delle 104 specie sono fossili noti soltanto a GBIF)
  e di Carica (cinque nomi di GBIF accanto a Carica papaya). `reason` dice quale
  caso; con `unmatched_children` e `unverified_species` restano i numeri.

Con i numeri vengono il rango prevalente dei figli OTT (`childRank`) e, se sono
misti, il conto per rango (`ranks`, da mostrare nell'Inspector: le Rosoideae
contano 3 tribù e 3 generi), fino a cinque figli mancanti (`missingExamples`:
prima i taxa sopra la specie, i più grandi per punte nel sintetico, poi le
specie, prima quelle note anche fuori dalle liste di nomi) e i figli locali che
OTT colloca fuori dal nodo (`outsideChildIds`: Lathyrus oleraceus, che per OTT è
Pisum sativum) o solo fra figli che non contano (`excludedChildIds`: Fragaria ×
ananassa, un ibrido). I conti seguono la tassonomia di Open Tree, non APG IV
(Vitales 1 di 2 perché OTT tiene separate le Leeaceae, Asparagales 5 di 16
perché tiene le Hyacinthaceae come famiglia), e l'Inspector lo dice; fra le
specie i totali sono per eccesso, perché comprendono varianti ortografiche,
sinonimi e fossili che OTT non segna. Con opentree16.1 / ott3.7draft3
risultano 55 nodi completi (32 cladi anonimi), 168 parziali, 4 non applicabili
e 22 sconosciuti. La tela disegna un segno discreto soltanto sui nodi
`partial` e l'Inspector ne mostra i numeri; la copertura non tocca tratto e
forma. La catena di Ginkgo resta senza segno: Ginkgoaceae e Ginkgoales sono
complete, Ginkgo è `unknown`. `branchCoverage` della revisione scientifica resta
com'è e non entra nel file.

### File di runtime e audit

Il file di runtime porta soltanto ciò che l'app legge (circa 100 KB, un record
per riga): per ogni nodo con più figli i bracci con stato, tratto, forma,
figli annidati, irrisolti o non collocabili e gli studi distinti a favore e
contro (più `unsampledUnits`, che la regola del tratto legge), e l'integrità di
ogni figlio; la copertura; per ogni clade anonimo lo stato e, se il sintetico
lo contraddice, il raggruppamento che propone; per ogni studio citato
etichetta, anno, DOI e link. Tutto il resto sta nell'audit
`data/opentree/branch-support.audit.json`: alberi sorgente e testimoni, nodi del
sintetico, ancore, nuclei e famiglie tipo (`children[*].anchoring` conta le
foglie locali di un figlio che hanno un'ancora), conteggi degli alberi
candidati, riferimenti bibliografici completi e le prove della copertura (taxon
OTT, figli esclusi per motivo, gruppi espansi, posizione di ogni figlio, fonti
dei mancanti più grandi e quanti mancanti sono specie note soltanto alle liste
di nomi). Il controllo verifica anche che il file di runtime sia la riduzione
esatta dell'audit. La tela disegna ogni diramazione da questo file, al posto
delle risoluzioni scritte a mano che lo precedevano.

### Rigenerazione e controllo

Per rigenerarlo interrogando l'API di Open Tree (la release deve coincidere con
quella della revisione scientifica) e poi ricontrollarlo senza rete:

```bash
pnpm review:branch-support
pnpm check:branch-support
```

Il primo comando scrive tutti insieme, o nessuno, il file di runtime, l'audit
`data/opentree/branch-support.audit.json` e la registrazione
`data/opentree/opentree16.1+ott3.7draft3.recording.json` (una riga per
richiesta); a freddo fa circa 2.050 richieste distinte e scarica circa 115 MB
in una decina di minuti, soprattutto per i nuclei dei taxa rotti e per la
copertura. Con `--no-resume` le chiamate diventano circa 2.420, perché la cache
non viene riletta nemmeno per le risposte della stessa esecuzione; il limite
predefinito di `--max-requests` è 3.000. Le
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
sulla sola registrazione e fallisce con un diff per genitore, clade e copertura
se i file salvati non coincidono. La registrazione conserva le risposte dell'API come proiezioni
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
Ogni biforcazione sta nella corsia subito prima della colonna del suo figlio più
vicino, e non conta come livello: i cladi senza rango si allineano per
annidamento, anche quando fra loro e il genitore c'è una politomia o un clade
anonimo. Un clade anonimo è disegnato soltanto come biforcazione: se un filtro o
uno spostamento gli lascia un solo figlio, il ramo prosegue diritto fino a quel
figlio; se non gliene lascia nessuno, non è disegnato.
Ogni diramazione segue il piano verificato su Open Tree del suo genitore (vedi
[Ordine dei rami (Open Tree)](#ordine-dei-rami-open-tree)), con tre regole:

- **tratto continuo**: una relazione sostenuta, dagli studi o, alla radice di un
  taxon nominato, dalla classificazione stessa;
- **tratteggio**: una relazione incerta, esattamente le biforcazioni che il
  generatore segna `dashed`: gli studi che la contestano sono almeno quanti
  quelli che la sostengono, Open Tree la contraddice o non ha studi che la
  mettano alla prova, oppure per Open Tree un figlio sta dentro un fratello. Il
  tratteggio non dice mai che mancano figli;
- **rastrello**: quando l'ordine di divergenza non è noto, tutti i rami partono
  dalla stessa barra, senza annidamenti inventati.

Il tratto entrante da sinistra resta continuo. Se una vista nasconde alcuni
figli, il piano è potato ai figli visibili; se i figli del genitore cambiano
dopo la verifica (un taxon aggiunto o spostato lì), la diramazione non afferma
alcun ordine: una biforcazione o un rastrello continui, non verificati.
Se nella tassonomia di Open Tree il gruppo ha altri membri che il poster non
mostra (copertura `partial`), la barra della sua diramazione prosegue oltre il
braccio più basso in tre punti in colonna; per un genitore con un solo figlio i
punti stanno sotto il suo ramo e compaiono da zoom 0,6 circa. È un segno a
parte, mai un tratteggio. I figli che un filtro di rango lascia fuori sono
indicati accanto al blocco da un imbuto e da **+N**.
Un ramo compresso non si confonde con una foglia: accanto al blocco, dove
partirebbero i suoi rami, un cuneo dice quanti taxa nasconde (**+N**), e da
lontano la sua tessera ha una tacca sul lato destro. L'inspector lo descrive
come ramo compresso, con lo stesso numero di taxa nascosti.
Gli sfondi editoriali sono mostrati soltanto da **CLASSE** (ancorata a
Angiosperme) a **GENERE**; cladi e ranghi successivi restano su fondo neutro.
Ricerca e inspector si aprono sopra la tela, mentre minimappa e controlli di
zoom sono disponibili dalla toolbar flottante. Rotella e trackpad spostano la
tela sui due assi e l'inspector mostra l'intero percorso dalla radice al taxon.
L'inspector elenca anche i figli del taxon e gli altri figli del suo genitore, e
dice che cosa sa Open Tree del raggruppamento subito sopra il taxon, così come è
disegnato: confermato da quanti studi, sostenuto o incerto con gli studi che lo
contestano (fino a tre, con il link alla loro pagina su Open Tree), non
confermato e che cosa Open Tree raggruppa invece, un figlio che per Open Tree
sta dentro un fratello, figli i cui membri Open Tree mescola, un ordine di
divergenza non noto, un figlio non collocabile o un ordine non verificato. Per
un genitore dice quanti membri del gruppo mostra il poster («Nel poster 3 di 9
famiglie di Rosales») e alcuni di quelli che mancano, oppure che ci sono tutti,
e avverte se i suoi figli sono cambiati dopo la verifica; accanto, la sintesi e
la tassonomia di Open Tree usate e la data della verifica. Dice anche quanti figli
nascondono i filtri e, per un ramo compresso, quanti taxa nasconde. La legenda
spiega soltanto le codifiche presenti nella tela: relazioni sostenute e
incerte, rastrelli, altri membri del gruppo non nel poster, figli nascosti dai
filtri, rami compressi e collocazioni locali.
