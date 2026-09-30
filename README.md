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
La staffa di una diramazione è continua quando il gruppo di figli è completo;
diventa tratteggiata quando nell'albero sono rappresentati solo alcuni figli o
la copertura non è dimostrata, mentre il tratto entrante da sinistra resta
continuo. Una topologia indotta da OpenTree dimostra la relazione fra i taxa
consultati, non l'esaustività del child-set: per questo i rami nominati restano
tratteggiati finché una fonte non ne certifica esplicitamente la copertura.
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
descrive la diramazione così come è disegnata: parziale o completa, politomia
irrisolta o risoluzione OpenTree con il numero di studi che la sostengono. La
legenda spiega soltanto le codifiche presenti nella tela, rami parziali e
collocazioni locali.
