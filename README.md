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

Un raggruppamento si verifica soltanto fra le unità del proprio contesto: un
clade anonimo fra i figli del suo antenato nominato più vicino, uno snodo
interno di un piano fra i figli del suo genitore. Il sintetico però può
mescolarlo con taxa del poster che stanno fuori da quel contesto: fra le sole
fabidi, il clade COM e il clade azotofissatore formano un gruppo, ma il loro
MRCA nel sintetico contiene anche Picramniales, Sapindales, Huerteales,
Brassicales e Malvales, perché Open Tree colloca COM fra le malvidi (il
conflitto fra dati plastidiali e nucleari, Sun et al. 2015). Per questo il
generatore guarda anche l'albero indotto globale: se un'ancora di un taxon
esterno al contesto sta dentro il MRCA del raggruppamento, in un ramo che
contiene anche parte di esso, il raggruppamento è contraddetto (`contradicted`)
e `mixedWith` nomina i taxa esterni più alti che il sintetico vi mette dentro
(nel verdetto del clade, o nello snodo interno). Un'ancora esterna che contiene
essa stessa un'ancora del raggruppamento non conta (è una circoscrizione più
ampia, come per Monstereae), e una che sta soltanto in una politomia del MRCA lo
lascia irrisolto (`unresolved_in_synth`), a meno che pochi taxa che si spostano
lo spieghino (vedi sotto). Con opentree16.1 la regola tocca tre cladi, tutti per
il posto di COM e di Oxalidales: #0177 (COM con il clade azotofissatore), #0255
(Picramniales con Sapindales, Huerteales, Brassicales e Malvales, che nel
sintetico contengono COM) e #0257 (Sapindales con Huerteales, Brassicales e
Malvales, che contengono Oxalidales); nei primi due si sposta COM, nel terzo
Huerteales, che fuori da Sapindales, Brassicales e Malvales lascia il loro MRCA
senza Oxalidales, e i cladi restano contestati e continui come li dice il loro
contesto. `mixedWith` resta ai sei cladi contraddetti anche per un'alternativa
(#0180, #0251, #0253, #0261, #0285, #0287). Nessuno snodo interno resta
contraddetto: quello delle lamiidi che unisce Garryales alle lamiidi principali
e a Icacinales è un cluster fra i soli figli delle lamiidi (contestato 1 contro
1), ma nel sintetico il suo MRCA contiene anche Aquifoliales, una campanulide
che Open Tree mette accanto a Garryales; lo spiegherebbero alla pari Garryales o
Aquifoliales che si spostano, e Aquifoliales si sposta già alla biforcazione
delle euasteridi, così lo snodo prende lo stato del suo test fra le lamiidi e
resta tratteggiato. L'audit conserva in `withinContext` (per i cladi) e in
`withinParent` (per gli snodi) che cosa diceva il solo contesto.

Lo stesso vale per ciò che il sintetico raggruppa al posto di un clade
contraddetto (`synthAlternatives`): un'alternativa è un clade fra le sole unità
del contesto, e il generatore la riporta soltanto se la stessa prova sull'albero
indotto globale non trova nel suo MRCA taxa del poster esterni al contesto, cioè
se resta un clade in ogni contesto che la racchiude. Fra le sole superasteridi
il sintetico unisce Santalales e Caryophyllales, ma nelle Pentapetalae mette fra
loro le superrosidi (Santalales accanto alle superrosidi, Caryophyllales accanto
a entrambe); fra le sole malvidi raggruppa Myrtales con Picramniales,
Sapindales, Huerteales, Brassicales e Malvales, un clade che nell'albero più
ampio contiene tutte le eurosidi I (fabidi): Myrtales vi sta accanto a
Zygophyllales. Con opentree16.1 sono le sole due alternative scartate (#0287 e
#0253): l'audit le conserva in `droppedAlternatives`, con i taxa esterni che le
rompono, e i due cladi restano contraddetti per l'altra alternativa e per
`mixedWith`. Dove vanno quei taxa lo dicono le righe dei taxa che si spostano.

Quando il sintetico annida un figlio in un fratello, i bracci della biforcazione
non sono cladi del sintetico. Il generatore cerca allora i taxa che si spostano
(`moved`, i taxa «rogue»): il più piccolo insieme di taxa del poster, uno, poi
due, poi tre fra i discendenti dei bracci, senza i quali ogni braccio torna un
clade dell'albero ristretto. Un insieme può togliere a un braccio al più due
terzi delle sue ancore: si sposta un taxon del braccio, non il braccio (togliere
alle superasteridi tutto tranne Berberidopsidales non spiega nulla); sotto
quella soglia il numero di ancore dice quanto fitto il poster campiona un taxon,
non quanto è grande, e non sceglie fra due insiemi. Lo stesso vale per un
raggruppamento contraddetto soltanto da taxa esterni nel suo MRCA (`mixedWith`):
se pochi taxa, suoi o esterni, lo spiegano, il raggruppamento prende lo stato
del suo test nel contesto (o fra i figli del genitore). L'audit registra ogni
insieme della taglia minima (`moves`: `sets`, quello scelto in `chosen` e, se
erano più d'uno, la regola che ha deciso in `rule`), e il riepilogo del
generatore elenca ogni pareggio. Due regole, in quest'ordine, possono decidere
un pareggio: vince l'insieme con meno taxa che il sintetico non tiene insieme
(`kept_together`: un taxon che il sintetico divide si sposta in più pezzi; così
Fagales, accanto a Fabales, e non il gruppo di Cucurbitales e Fagales), poi
quello con più taxa che si spostano già, nello stesso snodo per l'altra ragione
o in una biforcazione di un piano sopra (`moves_elsewhere`: un solo spostamento
spiega entrambe, Fagales a #0202 come al clade azotofissatore, Huerteales per
Oxalidales dentro #0257 come per l'annidamento lì, Aquifoliales fra le lamiidi
come alle euasteridi). Un pareggio che nessuna delle due decide non spiega
nulla. Per ogni taxon che si sposta il piano registra dove lo mette il sintetico
(`synthSister`): i taxa del poster del suo gruppo fratello nell'albero
ristretto, o quelli con cui è mescolato se il sintetico non lo tiene insieme
(`synthMixed`: il clade COM, i cui membri il sintetico mescola con Sapindales,
Huerteales, Brassicales e Malvales).

L'incertezza sta nella collocazione di quei taxa, non nella divisione: la
biforcazione prende il tratto che le danno le sue evidenze (decisione del 1°
ottobre 2026), e il file elenca in `uncertainPlacements`, per ogni taxon che si
sposta, il piano e lo snodo, il figlio dello snodo che lo contiene (assente per
un taxon esterno) e `synthSister`. La tela tratteggia il ramo entrante di quel
taxon, che può stare nel piano di un altro genitore o essere il ramo di un
figlio unico. Se nessun insieme di tre taxa basta, o due si equivalgono senza
che una regola decida, è incerta la divisione stessa: la biforcazione è
tratteggiata (`arms_mixed`) e nessun ramo ne porta la colpa. Con opentree16.1 si
spostano 14 taxa: Pinales (accanto ad Araucariales, Cupressales e Gnetopsida),
Dilleniales (accanto a Gunnerales), Vitales (accanto a Saxifragales e alle altre
rosidi), Metteniusales (accanto alle campanulidi principali) e Aquifoliales
(accanto a Garryales, che resta fra le lamiidi), Santalales (accanto alle
superrosidi) e Caryophyllales (accanto alle superrosidi e a Santalales), il
clade COM (mescolato a Sapindales, Huerteales, Brassicales e Malvales),
Huerteales (fuori da Sapindales, Brassicales e Malvales, dentro #0257), Fagales
(accanto a Fabales), Crossosomatales (accanto a Geraniales), Ericales (accanto a
Cornales), Bruniales (accanto ad Asterales e alle altre campanulidi principali)
e Buxales (accanto a Trochodendrales). Picramniales, Myrtales, Zygophyllales,
Geraniales, Garryales, Oxalidales, Asparagales e le commelinidi non si spostano.
Le biforcazioni tratteggiate per bracci mescolati sono tre: #0174, perché il
sintetico mescola fabidi e malvidi oltre tre taxa (COM con le malvidi, Myrtales
con Zygophyllales, Geraniales e Crossosomatales fuori da entrambe); la radice
del clade COM, dove Oxalidales o Malpighiales si sposterebbero alla pari; #0078
fra le monocotiledoni, dove si sposterebbero alla pari Asparagales o le
commelinidi (23 e 21 delle 44 ancore del braccio), nessuna delle quali si sposta
più in alto.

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

- **Biforcazione continua**: il raggruppamento è sostenuto da almeno uno
  studio: o nessuno studio lo contraddice e quelli che lo sostengono campionano
  insieme tutti i figli collocati (`supported`), o qualcuno lo contraddice ma
  gli studi a favore sono di più e campionano anch'essi tutti i figli
  (`contested` a maggioranza). La radice di un taxon nominato è data per
  assunta. Un figlio annidato in un fratello non cambia il tratto (vedi sopra).
  Uno studio con alberi da entrambe le parti (Zuntini et al. 2024, `ot_2304`,
  i cui alberi di geni non concordano, in sei raggruppamenti; Cai et al. 2024,
  `ot_2372`, in uno) non conta né a favore né contro: esce da entrambi gli
  elenchi per `mixedStudies`, e i suoi alberi a favore non bastano a dire
  campionato un figlio.
- **Biforcazione tratteggiata**: il raggruppamento è incerto, perché gli studi
  che lo contraddicono sono almeno quanti quelli che lo sostengono, lo sostiene
  solo la tassonomia, nessuno studio lo mette alla prova o nessuno che lo
  sostiene campiona uno dei figli, oppure è un raggruppamento locale che il
  sintetico non conferma.
- **Rastrello**: l'ordine di divergenza non è noto (il sintetico lascia i figli
  irrisolti o un figlio non è collocabile); tutti i rami partono dalla stessa
  barra e nessun annidamento viene inventato. Un figlio non collocabile
  (`unplacedMembers`, segnato `?`) pende dal rastrello della radice, ma la sua
  posizione è ignota anche rispetto agli snodi interni: l'Inspector lo dice non
  collocabile nell'albero di Open Tree. Un figlio irrisolto (`°`) ha i suoi
  membri sparsi in una politomia del sintetico insieme a un fratello (Crassula
  accanto a Kalanchoe dentro Crassulaceae): non inventa un ordine e non
  tratteggia, e l'Inspector dice che Open Tree non ne risolve l'ordine. Un
  raggruppamento che gli studi respingono non viene disegnato (decisione del 1°
  ottobre 2026): uno snodo interno di un piano `contested` senza studi a favore,
  o con almeno il doppio di studi contro che a favore (contati dopo aver tolto
  quelli con risultati in entrambi i sensi), si scioglie e i suoi bracci
  passano allo snodo sopra, che da tre bracci in su è un rastrello; si ripete
  finché ne resta qualcuno, perché un raggruppamento sciolto può contenerne
  altri respinti. Una radice, un taxon nominato o un clade anonimo del poster
  non si sciolgono mai, soltanto gli snodi di un piano. Lo snodo che riceve i
  bracci registra in `dissolved` i raggruppamenti sciolti, dal più esterno: l'id
  che avevano, i figli di ciascun braccio e gli studi a favore, contro e in
  entrambi i sensi, così l'Inspector può dire che gli studi respingono, per
  esempio, Boraginales con Gentianales (1 contro 7) e che l'ordine di quei rami
  non è noto.

La soglia è la maggioranza degli studi distinti (più alberi dello stesso studio
contano una volta): se bastasse un solo studio contrario, relazioni da manuale
risulterebbero incerte per un dissenso isolato contro molti studi concordi (le
Amborellales prime fra le angiosperme, `pg_1242` contro 8 studi; le
Orchidaceae prime fra le Asparagales, `ot_1624` contro 7; le due coppie delle
Ericales, `ot_311` contro 4). Con opentree16.1 restano così continue 13
biforcazioni contestate, da 9 contro 2 a 5 contro 3 (e #0074, 8 contro
nessuno una volta tolto Zuntini et al. 2024), comprese #0078, #0150 e #0174,
che prima tratteggiava soltanto un figlio annidato; resta tratteggiata, fra le
contestate, Icacinales accanto alle lamiidi principali (4 contro 1, ma soltanto
Zuntini et al. 2024, da entrambe le parti, campiona Icacinales e
Metteniusales; APG IV lascia aperto l'ordine fra Icacinales, Metteniusales e
Garryales), oltre a #0119 (Poales con Commelinales e Zingiberales, 3 contro 4).

I raggruppamenti che gli studi respingono e che si sciolgono sono 10, in
cinque rastrelli: la spina dorsale delle mesangiosperme (Ceratophyllales con
Chloranthales, magnoliidi e monocotiledoni, 0 contro 6; le monocotiledoni con
Chloranthales e magnoliidi, 1 contro 7), che diventa un rastrello di
(Chloranthales, magnoliidi), monocotiledoni, Ceratophyllales ed eudicotiledoni;
superrosidi con superasteridi (1 contro 5) sotto le Pentapetalae, accanto a
Dilleniales; Laburnum con Dalbergieae (1 contro 3) sotto le Faboideae, accanto
a Fabeae; i tre raggruppamenti degli ordini principali delle lamiidi
(Boraginales con Gentianales, 1 contro 7; Vahliales con Solanales, 0 contro 3;
le due coppie insieme, 1 contro 7), che pendono con Lamiales da un rastrello
sostenuto da 6 studi; e i tre delle campanulidi principali sotto #0357
(Escalloniales con Paracryphiales, poi Dipsacales, poi Apiales, ciascuno 1
contro 4). Restano 105 snodi: 87 continui e 18 tratteggiati, con 7 rastrelli
(Crassula, Rubus e i cinque nuovi). Stato ed evidenze restano quelli
verificati: la soglia decide soltanto il tratto, e i raggruppamenti sciolti
conservano i loro studi in `dissolved` (e tutte le evidenze nell'audit).

Tratto e forma sono indipendenti: `stroke` dipende soltanto dallo stato e, per
un raggruppamento contestato, dal conto degli studi; `shape` soltanto dal numero
di bracci (rastrello da tre in su), quindi un rastrello può essere
tratteggiato se il suo stato non è continuo. Con opentree16.1 lo è uno solo:
#0357, il clade delle campanulidi principali con Bruniales, che Open Tree
contraddice e i cui cinque ordini pendono dalla stessa barra. La tela gli dà un
solo ritmo di tratteggio sulla barra: i bracci tratteggiati che lasciano lo
snodo dalla stessa parte la condividono fino al punto in cui ciascuno svolta, e
fin lì ripetono i trattini del braccio più esterno da quella parte, che parte
dallo snodo con mezzo trattino; così sulla barra i trattini coincidono, anche
nel percorso di una selezione. Dalla svolta in poi ogni braccio adatta i suoi
trattini al tratto che gli resta, come ogni altro braccio: parte dalla svolta e
arriva alla sua scheda su mezzo trattino.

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

Non contano nemmeno i nomi con il segno di ibrido (`×`, ` x ` o la `x `
iniziale con cui OTT scrive i notogeneri: `Allium ×proliferum`, `Fragaria x
ananassa`, `x Sorbaronia`), anche dove OTT non li segna `hybrid`. Con
ott3.7draft3 sono 10 notogeneri: uno nelle Cupressaceae (2 generi su 30), tre
nelle Maleae (2 su 35), uno nelle Asphodeloideae (1 su 18) e cinque nelle
Aeridinae (1 su 79).

Un figlio OTT senza rango che la tela non disegna (Core_Lamiales, il clade BOP
delle Poaceae) o che contiene due figli locali senza essere uno di loro è
sostituito dai suoi figli: così Lamiales mostra 2 figli su 24 (23 famiglie e una
tribù), non 2 su 5. Lo stesso vale per un figlio OTT di rango superiore al taxon
di un figlio locale del rango che hanno più figli OTT (strettamente più di ogni
altro rango, senza pareggi): il sottordine Apiineae, sopra la famiglia Apiaceae,
lascia il posto alle sue famiglie, e Apiales ne conta 7 (Apiaceae, Araliaceae,
Pittosporaceae, Myodocarpaceae, Torricelliaceae, Griseliniaceae e
Pennantiaceae), non 3 e un sottordine; così il sottordine Cactineae fra le
Caryophyllales. Un clade nominato che la mappatura dei nomi non trova in OTT
(`lamiidi`, `Gimnosperme`) è il taxon OTT più basso che ne contiene i membri,
purché non contenga altri nodi del poster: le lamiidi sono le `lamiids` e le
gimnosperme le `Acrogymnospermae`, mentre restano senza taxon `rosidi`, perché
le `rosids` di OTT non comprendono Vitales, ed `eudicotiledoni`, perché
Ranunculales, Proteales, Trochodendrales e Buxales stanno in OTT direttamente
nelle Mesangiospermae, fuori dalle `eudicotyledons`.

Il seed segue APG IV, OTT a volte no: una piccola tabella della politica
(`POLICY.coverage.apgSunk`) elenca le famiglie di OTT che APG IV (2016) include
in un'altra, limitata a quelle che in questa release contano davvero:
Hyacinthaceae e Laxmanniaceae nelle Asparagaceae (Scilloideae e
Lomandroideae), Chenopodiaceae nelle Amaranthaceae, Leeaceae nelle Vitaceae
(Leeoideae).
Una famiglia inclusa non è un figlio a sé del suo genitore (`apg_sunk` fra gli
esclusi dell'audit) e un figlio locale che vi cade conta per la famiglia che la
include. Nella famiglia che la include, invece, conta fra i figli con il nome
che ha in APG IV: le Asparagaceae hanno così le sette sottofamiglie di APG IV
(Scilloideae compresa; Laxmanniaceae sono le Lomandroideae che OTT già elenca,
quindi non si contano due volte) e le Vitaceae le Leeoideae accanto alle tribù
di OTT. Per le Chenopodiaceae la tabella non dà un nome: contano le loro
sottofamiglie in OTT, ma il poster non ha le Amaranthaceae e in questa release
non succede. Le altre che APG IV include (Agavaceae, Ruscaceae, Themidaceae,
Hemerocallidaceae, Aceraceae, Hippocastanaceae, Myrsinaceae, Turneraceae…) sono
già escluse, vuote in OTT o nel sintetico. Un figlio OTT che il poster disegna
altrove, fuori dal genitore, non manca e non conta (`shown_elsewhere`): le
Monstereae di OTT contengono il genere Spathiphyllum, che il poster tiene nelle
Spathiphylleae. Deve trattarsi proprio di quel figlio: Zamioculcas, che OTT
mette nelle Caladieae, non toglie le Caladieae dai mancanti delle Aroideae,
perché Caladium e i suoi parenti nel poster non ci sono.

Ogni figlio locale conta per un solo figlio OTT: quello in cui cade il suo
taxon, se c'è; i suoi membri decidono soltanto quando il suo taxon non cade in
nessun figlio che conta (un contenitore di OTT, come Pinopsida). Un figlio OTT
che contiene soltanto membri del poster di figli già contati altrove è un
sinonimo di OTT, non un gruppo che manca: non conta e non manca
(`held_by_child_counted_elsewhere` fra gli esclusi, `sunkIntoCounted`
nell'audit). Così le Fabeae mostrano 1 dei 4 generi (Lathyrus), non 2 di 5,
benché OTT metta Lathyrus oleraceus in Pisum; e le Philodendroideae di OTT, che
contengono le Philodendreae che il poster tiene nelle Aroideae, non sono una
sottofamiglia delle Araceae che manca (Cusimano et al. 2011 le mettono nelle
Aroideae). Quando invece due o più figli locali contano per lo stesso figlio
OTT, OTT riunisce gruppi che il poster tiene distinti: il conto e i mancanti
seguono i suoi ranghi, non le schede. Il record nomina i figli riuniti
(`mergedChildIds`) e l'app non mostra né il rapporto né i mancanti, ma
comincia dal disaccordo. È il caso delle Araceae: OTT 3.7 non conosce né le
Zamioculcadoideae né le Monsteroideae, mette Zamioculcas nelle sue Aroideae
(che contano anche per le Aroideae del poster) e Monstera nelle Pothoideae,
così le tre sottofamiglie del poster contano per due delle otto di OTT.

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
contano 3 tribù e 3 generi), fino a cinque esempi di figli mancanti
(`missingExamples`: prima i taxa sopra la specie, i più grandi per punte nel
sintetico, poi le specie, prima quelle note anche fuori dalle liste di nomi; se
i ranghi sono misti, soltanto quelli del rango a cui OTT divide il genitore, il
più alto che hanno almeno due figli, così le Lamiaceae elencano sottofamiglie e
non gli 11 generi incertae sedis accanto a esse; esempi, mai un elenco completo)
e i figli locali che OTT colloca fuori dal nodo (`outsideChildIds`: Lathyrus
oleraceus, che per OTT è Pisum sativum, con il taxon OTT in cui li colloca,
`outsideIn`: Pisum) o solo fra figli che non contano (`excludedChildIds`:
Fragaria × ananassa, un ibrido). Fra le specie i totali non sono affidabili,
perché OTT elenca anche sinonimi, varianti e ibridi senza segno (Larix dahurica
accanto a L. gmelinii, Laburnum watereri, Strelitzia augusta che è S. alba;
1.640 Solanum contro circa 1.250 accettate): un conto che manca di specie porta
`countsReliable: false` e l'app non ne mostra né il rapporto né gli esempi, ma
lo stato resta `partial` e il segno resta. Quando nulla è rappresentato perché
OTT colloca altrove i figli del poster (Lathyrus, le Aroideae con le
Philodendreae, che OTT mette nelle Philodendroideae) il record porta
`representedElsewhere: true`: l'app comincia dal disaccordo e non scrive «0 di
N». Con opentree16.1 / ott3.7draft3 risultano 56 nodi completi (32 cladi
anonimi; Vitales lo è con le Leeaceae nelle Vitaceae), 167 parziali, 4 non
applicabili e 22 sconosciuti; 56 conti sono di specie. La tela disegna un segno
discreto soltanto sui nodi `partial` e l'Inspector ne mostra i numeri; la
copertura non tocca tratto e forma. La catena di Ginkgo resta senza segno:
Ginkgoaceae e Ginkgoales sono complete, Ginkgo è `unknown`. `branchCoverage`
della revisione scientifica resta com'è e non entra nel file.

### File di runtime e audit

Il file di runtime porta soltanto ciò che l'app legge (circa 100 KB, un record
per riga): per ogni nodo con più figli i bracci con stato, tratto, forma, figli
annidati, irrisolti o non collocabili, i taxa che si spostano con il loro gruppo
fratello nel sintetico (`moved`), i raggruppamenti respinti che lo snodo ha
assorbito (`dissolved`, con il clade che tutti gli studi contrari disegnano al
loro posto, `alternative`, quando lo condividono) e gli studi distinti a favore
e contro (più `unsampledUnits`, che la regola del tratto legge, e
`mixedStudies`, gli studi con risultati in entrambi i sensi), e l'integrità di
ogni figlio; per ogni taxon che si sposta la sua collocazione incerta
(`uncertainPlacements`); la copertura, con `outsideIn`, `countsReliable`,
`representedElsewhere` e `mergedChildIds`; per ogni clade anonimo lo stato e, se
il sintetico lo contraddice, il raggruppamento che propone o i taxa esterni che
vi mette dentro senza che uno spostamento lo spieghi (`mixedWith`); per ogni
studio citato etichetta, anno, DOI e link. L'etichetta nomina il primo autore
per cognome, i due autori se sono due («Tank & Donoghue 2010») e il primo
seguito da «et al.» se sono di più. Tutto il resto sta nell'audit
`data/opentree/branch-support.audit.json`: alberi sorgente e testimoni, nodi del
sintetico, ancore, nuclei e famiglie tipo (`children[*].anchoring` conta le
foglie locali di un figlio che hanno un'ancora), conteggi degli alberi
candidati, riferimenti bibliografici completi, per i cladi anonimi il verdetto
del solo contesto (`withinContext`) e le ancore esterne nel MRCA
(`outsideContext`), e lo stesso per gli snodi interni rispetto al genitore
(`withinParent`, `outsideParent`), ogni insieme minimo di taxa che si spostano
con quello scelto e la regola di un pareggio (`moves`) e le ancore del gruppo
fratello di ciascuno (`sisterAnchors`), e le prove della copertura (taxon OTT,
figli esclusi per motivo, gruppi espansi, figli che il poster mostra altrove,
posizione di ogni figlio, fonti dei mancanti più grandi e quanti mancanti sono
specie note soltanto alle liste di nomi). Il controllo verifica anche che il
file di runtime sia la riduzione esatta dell'audit. La tela disegna ogni
diramazione da questo file, al posto delle risoluzioni scritte a mano che lo
precedevano.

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
- **tratteggio**: una relazione o una posizione incerta. Sono tratteggiati i
  bracci delle biforcazioni che il generatore segna `dashed` (gli studi che la
  contestano sono almeno quanti quelli che la sostengono, oppure l'albero di
  sintesi di Open Tree la contraddice o non ha studi che la mettano alla prova)
  e il ramo entrante di ogni taxon che si sposta, cioè che l'albero di sintesi
  colloca altrove (`uncertainPlacements`, come Metteniusales accanto alle
  campanulidi principali), anche quando è il ramo di un figlio unico; la
  biforcazione dove quel taxon si sposta resta come la disegnano le sue prove,
  a meno che i suoi bracci siano mescolati oltre pochi taxa (`arms_mixed`, come
  fabidi e malvidi): allora è tratteggiata lei. Il tratteggio non dice mai che
  mancano figli;
- **rastrello**: quando l'ordine di divergenza non è noto, tutti i rami partono
  dalla stessa barra, senza annidamenti inventati; anche quando gli studi
  respingono un raggruppamento, che quindi non è disegnato. Un rastrello può
  essere tratteggiato, con un solo ritmo sulla barra e sui bracci.

Il tratto entrante da sinistra resta continuo. Se una vista nasconde alcuni
figli, il piano è potato ai figli visibili; se i figli del genitore cambiano
dopo la verifica (un taxon aggiunto o spostato lì), la diramazione non afferma
alcun ordine: una biforcazione o un rastrello continui, non verificati; da
vicino un rastrello non verificato ha un piccolo anello sullo snodo, che lo
distingue da un ordine di divergenza non noto e, se una selezione passa per il
rastrello, si accende con il suo percorso.
Se nella tassonomia di Open Tree il gruppo ha altri membri che il poster non
mostra (copertura `partial`), la barra della sua diramazione prosegue oltre il
braccio più basso in tre punti in colonna; per un genitore con un solo figlio i
punti stanno sotto il suo ramo e compaiono da zoom 0,6 circa. È un segno a
parte, mai un tratteggio. I rami che un filtro di rango lascia fuori sotto un
blocco (i figli nascosti, contati anche attraverso i cladi anonimi, non i taxa
sotto di loro) sono indicati da un imbuto e
da **+N** appena oltre la sua fascia di rango, sopra il suo ramo: nessun bordo
di fascia e nessun ramo li attraversa. Da lontano né i punti né **+N** sono
disegnati; con i colori forzati le tessere lontane hanno un colore proprio,
così la catena di blocchi con un solo figlio non si legge come un ramo
tratteggiato, e con una selezione quelle fuori dal percorso si attenuano più delle sue.
Per lo stesso motivo, da lontano nella vista compatta le tessere del percorso di
una selezione hanno il colore del percorso (e quella selezionata uno più
intenso): il percorso si legge come una linea continua, anche con i colori
forzati.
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
disegnato, cominciando dalla ragione del suo tratto: dove l'albero di sintesi
colloca il taxon, se è uno di quelli che si spostano («Posizione incerta di
Aquifoliales: l'albero di sintesi di Open Tree lo colloca accanto a Garryales»;
per un taxon che il sintetico non tiene insieme «Posizione incerta del clade
COM: l'albero di sintesi di Open Tree ne mescola i membri con Sapindales, …»),
mai un clade intero dentro un altro né uno spettatore; bracci che Open Tree
mescola oltre pochi taxa («Incerta la divisione tra le eurosidi I (fabidi) e le
eurosidi II (malvidi): l'albero di sintesi di Open Tree ne mescola i membri»);
un ordine di divergenza non noto, con i raggruppamenti che gli studi respingono
(«Gli studi respingono il raggruppamento Boraginales + Gentianales (1 studio a
favore, 7 contro) e non concordano su un'alternativa: il poster non ne disegna
l'ordine»; a un braccio che quei raggruppamenti lascerebbero fuori dice «…, che
escluderebbe Lamiales, …»; quando tutti gli studi contrari a un raggruppamento
disegnano lo stesso clade al suo posto, invece di dire che non concordano lo
nomina su una riga a sé, «Gli studi contrari raggruppano invece Bruniales,
Apiales, Paracryphiales e Dipsacales, senza Escalloniales», che il poster non
disegna perché nessuno studio verificato lo afferma), anche quando un filtro
ripiega il rastrello nella radice di un taxon nominato, che allora dà soltanto
l'appartenenza («Appartenenza data dalla classificazione»); quale raggruppamento
giudica (in un rastrello, con tutti i suoi bracci) e quanti studi lo sostengono
(i risultati filogenetici si sostengono, non si confermano) e quanti lo
contestano, fino a tre con il link alla loro pagina su Open Tree («Incerto il
raggruppamento con il gruppo di Commelinales e Zingiberales: …»); che cosa
l'albero di sintesi raggruppa invece, in una frase, e quali taxa di fuori mette
nel raggruppamento («… colloca in questo raggruppamento anche Oxalidales»; dopo
un'alternativa li colloca fra i taxa del raggruppamento disegnato, nominati,
perché «questo raggruppamento» si leggerebbe come la coppia appena detta: «…
raggruppa invece Berberidopsidales con le asteridi, e colloca le superrosidi tra
Caryophyllales e le asteridi»), senza ripetere ciò che dice già la riga del
taxon, e mai un'alternativa che la riga sulla posizione di un taxon smentisca;
in breve, i taxa che si spostano a quella biforcazione e che la vista
disegna («Posizioni incerte di Metteniusales e Aquifoliales per l'albero di
sintesi di Open Tree»; per un taxon esterno «… colloca in questo raggruppamento
anche il clade COM, di posizione incerta»); gli studi con risultati in entrambi
i sensi, che non contano da nessuna parte; figli che Open Tree non separa («Open
Tree non separa Crassula da Kalanchoe»); un figlio non collocabile, un ordine
non verificato (senza la riga della verifica, se è il solo verdetto) o, per i
figli di un taxon nominato, una posizione data dalla classificazione. Per un
genitore dice quanti dei membri che la tassonomia di Open Tree gli attribuisce
mostra il poster («Nel poster 1 dei 6 generi che la tassonomia di Open Tree
attribuisce a Ebenaceae»), con il rango delle sue schede quando lo condividono e
Open Tree lo conferma (altrimenti «sottogruppi»), e alcuni di quelli che
mancano, mai come elenco completo («Tra i mancanti: …»), oppure che ci sono
tutti; per le specie, i cui elenchi in OTT contengono sinonimi e ibridi,
soltanto «Nel poster una sola specie di Larix» o «solo alcune specie», senza
numeri né esempi; quando non conta nulla perché OTT colloca altrove i figli del
poster comincia da questo («Open Tree colloca Philodendreae in Philodendroideae,
non in Aroideae»). Accanto a un conteggio, e soltanto lì, dice i figli esclusi
dal conteggio (un ibrido, senza darne la colpa a Open Tree) e avverte se i figli
sono cambiati dopo la verifica; accanto, l'albero di sintesi e la tassonomia di
Open Tree usati e la data della verifica. I nomi volgari dei cladi prendono
l'articolo («le commelinidi», «il clade COM», «delle Gimnosperme»), ripetuto con
la preposizione («il gruppo di Austrobaileyales e delle mesangiosperme»), e un
ibrido scritto con una x nei dati si legge col suo segno («Fragaria ×
ananassa»), che la ricerca trova anche con la x. Dice anche quanti rami
nascondono i filtri («2 rami nascosti dai filtri») e, per un ramo compresso,
quanti taxa nasconde.
Una specie da identificare (`???` nei dati) è mostrata come «Spathiphyllum sp.»,
anche nel percorso e nelle proposte, e la ricerca la trova con quel nome. La
legenda spiega soltanto le codifiche visibili nella tela: relazioni sostenute (o
date dalla classificazione), relazioni o posizioni incerte, rastrelli, rami
compressi e collocazioni locali e, da vicino, rastrelli non verificati (un
gruppo modificato dopo la verifica, con l'anello sullo snodo; da lontano
l'anello non è disegnato e il rastrello è spiegato come gli altri; una
biforcazione non verificata si disegna come le altre), altri membri del gruppo
non nel poster e rami nascosti dai filtri.
