# C-Run-VSCode

Un'estensione per VSCodium e Visual Studio Code che compila ed esegue il programma C del file aperto, coi due comandi sopra il codice: «Esegui» senza fermarsi, «Esegui con debug» che si ferma ai punti di interruzione.

## Che cosa fa

Con un file `.c` aperto, sopra la prima riga del codice compaiono due comandi: **«▷ Esegui»** ed **«Esegui con debug: si ferma ai punti di interruzione»** (con l'icona del bug). È l'unico triangolo: chi impara a programmare non deve scegliere fra due triangoli. Durante il passo passo i due comandi non ci sono: l'unico triangolo è «Continua» della barra del debug. In basso nella barra di stato resta la riga che dice come fermarsi su una riga; durante il passo passo, quando il programma è fermo, al suo posto c'è **«Fermo alla riga N: F10 riga dopo, F5 continua»**.

- **Esegui con debug** (il comando sopra il codice, **F5**, o **Esegui → Avvia debug** con la configurazione descritta più sotto): salva il file, con gli altri file C e il `Makefile` della sua cartella aperti e modificati, e lo compila. Se nella sua cartella c'è un `Makefile`, usa quello (`make -B`); altrimenti compila il file da solo (`clang`, se no `gcc`, se no `cc`, con `-std=c11 -Wall -Wextra -g -O0`). Senza punti di interruzione esegue il programma nel terminale **«Programma C»**, dove si scrive ciò che il programma legge (la riga prima del programma lo dice). **Con un punto di interruzione** nei file del programma (il clic a sinistra del numero di riga) lo segue passo passo e si ferma lì, con le variabili; F5 di nuovo continua. Le righe della compilazione arrivano al terminale da un file temporaneo, non dalla riga di comando: anche con molti avvisi il programma parte. Alla fine il terminale dice che il programma è finito e come eseguirlo di nuovo. Se la compilazione non riesce, il programma non parte: gli errori sono nel pannello «Problemi» e il cursore va sulla riga del primo.
- **Esegui** (il comando sopra il codice, **Ctrl+F5**, o **Esegui → Esegui senza debug**): compila ed esegue anche se ci sono punti di interruzione, senza fermarsi.
- F5 e Ctrl+F5 sono di questa estensione solo con un file C visibile e fuori da una sessione di debug: durante il passo passo F5 è «Continua» dell'editor, e un altro avvio chiesto dal menu o dalla vista del debug non parte: un messaggio dice come andare avanti.
- **Il menu «Esegui» dell'editor**: con questa configurazione nelle impostazioni (`settings.json`), «Avvia debug» ed «Esegui senza debug» fanno come i due comandi, senza chiedere quale debugger usare e senza un `launch.json`: `"launch": { "version": "0.2.0", "configurations": [{ "type": "c-run", "request": "launch", "name": "Programma C" }] }`.
- **Se il compilatore scelto da solo non compila il programma e `gcc` sì**, compila con `gcc` e lo dice nel terminale (su Windows: un programma che usa `fork` o altre funzioni che ci sono solo con il gcc di MSYS2 o Cygwin, e clang di llvm-mingw no). Non succede se il compilatore è scritto nell'impostazione.

Come si collega il programma al terminale durante il passo passo:

- **Windows, programma di clang, e macOS**: il debug parte con `lldb-dap` (quello dell'impostazione `lldb-dap.executable-path` dell'estensione [LLDB DAP](https://open-vsx.org/extension/llvm-vs-code-extensions/lldb-dap), se no quello nel `PATH`, se no, su macOS, quello di Xcode). Quando lldb chiede di lanciare il programma in un terminale, lo lancia questa estensione nel terminale **«Programma C»**, come «Esegui»: le righe della compilazione, il programma che aspetta il debugger, e alla fine com'è finito. Prima del programma nessuna shell che aspetta un comando e nessuna riga di comando del debugger. La console di debug non si apre da sola e, quando il programma parte, il cursore va nel terminale dove legge (su macOS, dal secondo passo passo, il cursore può restare nel file: fai clic nel terminale «Programma C» prima di scrivere);
- **Windows, programma di gcc** (MSYS2 o Cygwin): lldb non ferma i suoi programmi, quindi il debug parte col gdb (impostazione `c-run.gdb`) e l'estensione [C/C++ GDB](https://open-vsx.org/extension/eclipse-cdt/cdt-gdb-vscode). Il terminale «Programma C» lo apre `script` di MSYS2 o Cygwin, che gli dà una pseudo-console: il gdb ci manda ingresso e uscita del programma (`set inferior-tty`). Senza `script` nel `PATH` il programma ha una console a parte. Un programma che crea processi con `fork` si ferma solo nel processo che parte, il padre: il gdb non segue i figli, e il terminale lo dice. I programmi di MSYS2 e Cygwin non escono quando l'editor chiude un terminale: l'estensione chiude `script` e i suoi figli per PID quando il terminale si rifà, si chiude o si chiude l'editor;
- **Linux** (⚠️ con un difetto noto: nelle prove su Ubuntu con lldb 21 il programma non si ferma ai punti di interruzione dopo aver letto un ingresso; «Esegui» funziona): l'estensione apre il terminale **«Passo passo»**, e lldb lancia il programma con ingresso e uscita su quel terminale. Il kernel di Linux non lascia agganciare il debugger a un programma che non ha lanciato lui, quindi la strada di Windows e macOS lì non funziona.

Il compilatore per il file da solo e per il passo passo si sceglie nell'impostazione `c-run.compilatore` (vuota: il primo che si trova fra `clang`, `gcc`, `cc`, con `gcc` di ripiego).

## Che cosa serve

- un compilatore C e, per i progetti col `Makefile`, `make`;
- per fermarsi sui punti di interruzione l'estensione LLDB DAP (`llvm-vs-code-extensions.lldb-dap`) e il programma `lldb-dap` (incluso in LLVM; su macOS negli strumenti di Xcode). Su Windows lldb ferma i programmi compilati con clang di [llvm-mingw](https://github.com/mstorsjo/llvm-mingw), non quelli del gcc di MSYS2 o Cygwin: per quelli servono l'estensione C/C++ GDB (`eclipse-cdt.cdt-gdb-vscode`) e un gdb che legga i percorsi di Windows dell'editor (il gdb di MSYS2 legge solo `/c/...`: serve un programma che traduca, scritto nell'impostazione `c-run.gdb`). Su Linux la prova usa `lldb-dap` 21 dai [pacchetti di LLVM](https://apt.llvm.org); quello di Ubuntu 24.04 (versione 18) con questa estensione non è provato. Il passo passo col gdb non è nella prova delle Actions: si prova in un ambiente con gdb e traduttore.

## Installarla

Dalla [pagina delle release](https://github.com/gilan65/C-Run-VSCode/releases) si scarica il file `C-Run-<versione>.vsix` dell'ultima release, poi nell'editor: «Estensioni», menu «···», «Installa da VSIX…». Da riga di comando:

```
codium --install-extension C-Run-<versione>.vsix
```

(`code` al posto di `codium` per Visual Studio Code.)

## Da dove viene il pacchetto

Il pacchetto lo costruisce la corsa delle GitHub Actions di questo repository, a ogni etichetta, **una volta sola**. Lo stesso file viene provato con VSCodium (la versione è scritta nella nota di ogni release) su Windows (clang e lldb di llvm-mingw, make e gcc di MSYS2), Ubuntu (con uno schermo virtuale, i compilatori del sistema e lldb 21 di LLVM) e macOS (gli strumenti di Xcode), facendo ciò che fa chi lo usa: un progetto col `Makefile`, un file da solo che legge un numero, un errore messo apposta, il passo passo (due volte: su macOS l'esito del cursore al secondo si scrive nel rapporto senza fermare la release, per il limite detto sopra; su Ubuntu allo stesso modo la fine nel terminale «Passo passo», che non la scrive), trenta avvisi del compilatore, un programma di due file con uno da salvare. La release si crea solo se le prove sono verdi su Windows, Ubuntu e macOS; su Ubuntu possono fallire le sole prove del difetto noto detto sopra, elencate una per una in `prove/conteggio.ts`, e la nota della release dice quante; se GitHub non dà la macchina di uno dei sistemi, la release può uscire senza quel sistema, e la sua nota lo dice. Il file porta un'attestazione della sua provenienza, che si verifica con:

```
gh attestation verify C-Run-<versione>.vsix -R gilan65/C-Run-VSCode
```

## Costruirla e provarla dai sorgenti

Servono [Bun](https://bun.sh) 1.4.2, git, un compilatore C, `make`, `lldb-dap` e la rete (la prima volta).

```
bun install --frozen-lockfile
bun run costruisci
bun prove/prova.ts
bun strumenti/strumenti.ts --cartella strumenti-scaricati --uscita strumenti-scaricati/strumenti.txt
bun prove/prova.ts --editor <percorso dell'eseguibile di VSCodium> --strumenti strumenti-scaricati/strumenti.txt
```

`bun run costruisci` scrive in `dist/` l'estensione e il pacchetto. `bun prove/prova.ts` prova il pacchetto e la logica senza aprire nulla. `strumenti/strumenti.ts` scarica, con l'impronta, l'estensione LLDB DAP e, su Windows, llvm-mingw; con `--editor` la prova apre l'editor indicato per qualche secondo, con un profilo temporaneo, e prova l'estensione dentro (su Windows `make` e `gcc` si cercano in `msys64\usr\bin` sul disco di sistema, dove li mette l'installazione di MSYS2, o nella cartella data con `--msys`).

## Licenza

MIT (`LICENSE`).
