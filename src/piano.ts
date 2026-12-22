// La logica senza editor: come si compila un file C, che cosa dicono i messaggi del compilatore, quale programma è nato,
// e le righe in italiano che lo studente legge nel terminale. Nessun import dell'editor: le prove la chiamano da sole.

import { mkdtempSync, rmdirSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, extname, isAbsolute, join } from "node:path";

export type Gravita = "errore" | "avviso" | "nota";
export type Segnalazione = { file: string; riga: number; colonna: number; gravita: Gravita; messaggio: string };
export type Riga = { testo: string; grigio?: boolean };

/** Il nome del programma che nasce da un file C compilato da solo: accanto al file, `.exe` solo su Windows. */
export function nomeDelProgramma(file: string, sistema: string): string {
  return basename(file, extname(file)) + (sistema === "win32" ? ".exe" : "");
}

/** Il compilatore: quello scritto nelle impostazioni, se c'è; se no il primo che si trova fra clang, gcc, cc. */
export function scegliCompilatore(scritto: string, esiste: (nome: string) => boolean): string | undefined {
  if (scritto.trim() !== "") return scritto.trim();
  return ["clang", "gcc", "cc"].find(esiste);
}

/** Le frasi di quando manca uno strumento: che cosa manca e che cosa fare. */
export const MANCA_MAKE = "Questo programma ha un Makefile, ma il comando make non c'è (non è nel PATH dell'editor): il programma non parte. Installa make, oppure, se usi un ambiente portabile, apri l'editor dal suo collegamento, che aggiunge gli strumenti al PATH.";
export const MANCA_IL_COMPILATORE = "Non trovo un compilatore C (clang, gcc o cc) nel PATH dell'editor: il programma non parte. Installane uno, o scrivi quale usare nell'impostazione «c-run.compilatore»; se usi un ambiente portabile, apri l'editor dal suo collegamento.";
export const mancaLEstensioneDelDebug = (id: string) => `Per andare passo passo serve l'estensione «LLDB DAP» (${id}): installala dal pannello Estensioni.`;
export const MANCA_LLDB_DAP = "Per andare passo passo serve il programma lldb-dap, che non trovo: scrivi dove sta nell'impostazione «lldb-dap.executable-path», o mettilo nel PATH dell'editor; se usi un ambiente portabile, apri l'editor dal suo collegamento.";

/** «Esegui» o «Esegui con debug» chiesti mentre un programma è in debug (dal menu o dalla vista del debug dell'editor). */
export const GIA_IN_DEBUG = "Un programma è già in debug: F5 continua, Maiusc+F5 lo ferma. Poi puoi eseguirlo di nuovo.";

export type Piano = { come: "makefile" | "file";cartella: string; comando: string[]; descrizione: string; programma?: string };

/** Come si compila il file: col Makefile della sua cartella, se c'è, o il file da solo. Per il passo passo il Makefile
 *  riceve il compilatore scelto (`CC=`), perché il debugger ferma solo i programmi che sa leggere. `-B` rifà tutto: i
 *  file oggetto di due compilatori non si collegano fra loro. */
export function pianoDiCompilazione(a: { file: string; haMakefile: boolean; sistema: string; compilatore: string | undefined; perPassoPasso: boolean }): Piano {
  const cartella = dirname(a.file);
  const nome = basename(a.file);
  if (a.haMakefile) {
    const comando = ["make", "-s", "-B", ...(a.perPassoPasso && a.compilatore !== undefined ? [`CC=${a.compilatore}`] : [])];
    return { come: "makefile", cartella, comando, descrizione: `Compilo ${nome} col Makefile…` };
  }
  const compilatore = a.compilatore ?? "cc";
  const programma = nomeDelProgramma(a.file, a.sistema);
  return { come: "file", cartella, comando: [compilatore, "-std=c11", "-Wall", "-Wextra", "-g", "-O0", nome, "-o", programma], descrizione: `Compilo ${nome} con ${basename(compilatore)}…`, programma };
}

const MESSAGGIO = /^(.+?):(\d+):(?:(\d+):)?\s+(fatal error|error|warning|note):\s+(.*)$/;

/** I messaggi del compilatore (gcc e clang hanno la stessa forma): file, riga, colonna, gravità, testo. Il file relativo si
 *  legge rispetto alla cartella in cui il compilatore è partito. */
export function segnalazioniDi(testo: string, cartella: string): Segnalazione[] {
  const fuori: Segnalazione[] = [];
  for (const r of testo.split(/\r?\n/)) {
    const m = MESSAGGIO.exec(r);
    if (m === null) continue;
    const [, file, riga, colonna, tipo, messaggio] = m as unknown as [string, string, string, string | undefined, string, string];
    // Una riga del linker o di make («make: *** ... Error 1») non ha un numero di riga e non entra qui.
    const gravita: Gravita = tipo === "warning" ? "avviso" : tipo === "note" ? "nota" : "errore";
    fuori.push({ file: isAbsolute(file) ? file : join(cartella, file), riga: Number(riga), colonna: colonna === undefined ? 1 : Number(colonna), gravita, messaggio });
  }
  return fuori;
}

/** La riga che dice perché il programma non parte. */
export function rigaDelRifiuto(segnalazioni: Segnalazione[], fileAperto: string): string {
  const errori = segnalazioni.filter((s) => s.gravita === "errore");
  const primo = errori[0];
  if (primo === undefined) return "La compilazione non è riuscita, il programma non parte: il motivo è nelle righe qui sopra.";
  const dove = primo.file.toLowerCase() === fileAperto.toLowerCase() ? `riga ${primo.riga}` : `riga ${primo.riga} di ${basename(primo.file)}`;
  return errori.length === 1
    ? `1 errore, il programma non parte: lo trovi in «Problemi» (${dove}).`
    : `${errori.length} errori, il programma non parte: li trovi in «Problemi» (il primo alla ${dove}).`;
}

/** La riga del passo passo quando il programma si compila col suo compilatore ma non con quello del debugger, e non c'è un
 *  ripiego (su Windows: un programma che usa fork o altre funzioni che ci sono solo con il gcc di MSYS2 o Cygwin, e gcc non
 *  si trova). */
export function rigaDelPassoPassoImpossibile(compilatore: string): string {
  return `Questo programma si compila e si esegue senza fermarsi (Ctrl+F5), ma non con ${compilatore}, che serve per fermarsi sui punti di interruzione: usa funzioni che ${compilatore} qui non ha. Gli errori di ${compilatore} sono in «Problemi». Per fermarsi serve gcc con il suo debugger, gdb.`;
}

/** Il compilatore di ripiego quando quello scelto da solo non compila il programma: gcc, se c'è e non è già lui. Solo se
 *  nessuno ha scritto il compilatore nelle impostazioni: chi lo sceglie vuole quello. Su Windows clang di llvm-mingw non
 *  ha `fork`, `<sys/wait.h>` e le altre funzioni POSIX che ha il gcc di MSYS2 o Cygwin; altrove clang le ha, e il ripiego
 *  non serve. */
export function compilatoreDiRipiego(scritto: string, scelto: string | undefined, esiste: (nome: string) => boolean): string | undefined {
  if (scritto.trim() !== "" || scelto === undefined) return undefined;
  if (/^gcc(\.exe)?$/i.test(basename(scelto))) return undefined;
  return esiste("gcc") ? "gcc" : undefined;
}

/** La riga che dice perché si compila con un altro compilatore. */
export const rigaDelRipiego = (primo: string, secondo: string) => `${primo} non compila questo programma: usa funzioni che qui ha solo ${secondo} (per esempio fork). Lo compilo con ${secondo}.`;

/** Il debugger per il programma: su Windows quello di gcc (MSYS2, Cygwin) è gdb, perché lldb non ferma i suoi programmi;
 *  altrimenti lldb-dap, che legge i programmi di clang e, fuori da Windows, anche quelli di gcc. */
export function debuggerPer(compilatore: string | undefined, sistema: string): "gdb" | "lldb-dap" {
  return sistema === "win32" && compilatore !== undefined && /^gcc(\.exe)?$/i.test(basename(compilatore)) ? "gdb" : "lldb-dap";
}

/** Vero se il testo chiama fork (o vfork). */
export const usaFork = (testo: string): boolean => /\bv?fork\s*\(/.test(testo);

/** La riga del passo passo su un programma che crea altri processi: dove si ferma e dove no, e perché. */
export const RIGA_DEL_FIGLIO = "Questo programma crea altri processi con fork: il passo passo segue solo il processo che parte, il padre. Un punto di interruzione nel codice del figlio non ferma (il debugger non segue i processi figli): per vedere che cosa fa il figlio, guarda che cosa scrive nel terminale.";

/** Quando manca l'estensione del gdb. */
export const mancaLEstensioneDelGdb = (id: string) => `Per fermarti sui punti di interruzione di un programma compilato con gcc serve l'estensione «C/C++ GDB» (${id}): installala dal pannello Estensioni. Per eseguirlo senza fermarti: Ctrl+F5.`;

/** Quando il terminale del gdb non dice il suo dispositivo. */
export const TTY_NON_ARRIVATO = "Il terminale «Programma C» non ha detto il suo dispositivo, quindi il passo passo non parte. Riprova con F5; se non parte ancora, chiudi e riapri l'editor.";

/** Un percorso di Windows con le barre in avanti: la forma che i programmi di MSYS2 e Cygwin leggono sempre, anche in sh. */
export const conBarreInAvanti = (p: string) => p.replace(/\\/g, "/");

/** Il terminale «Programma C» del passo passo col gdb, su Windows: `script` di MSYS2 o Cygwin apre una pseudo-console
 *  (/dev/ptyN), scrive le righe della compilazione, scrive il nome del dispositivo nel file indicato e resta fermo; il gdb
 *  manda lì ingresso e uscita del programma (`set inferior-tty`). Senza, il programma di gcc scriverebbe nella console di
 *  debug e non leggerebbe dalla tastiera. I percorsi stanno nel comando fra apici singoli, con le barre in avanti: le variabili
 *  d'ambiente del terminale a `script` non arrivano (misurato con MSYS2: vuote nella sua shell). */
export function comandoDelTerminaleDelGdb(a: { script: string; motore: string; scrittore: string; fileDelleRighe: string; fileDelDispositivo: string; pidDellEditor: number }): { shellPath: string; shellArgs: string[] } {
  const q = (p: string) => `'${conBarreInAvanti(p).replace(/'/g, "'\\''")}'`;
  // Chi tiene aperta la pseudo-console resta finché vive il processo dell'editor che l'ha chiesta (il PID di Windows, che
  // `ps -W` di MSYS2 e Cygwin elenca nella quarta colonna): i programmi di MSYS2 non escono quando l'editor chiude il
  // terminale (misurato: script, sh e sleep vivi dopo la chiusura della finestra). Senza `ps -W`, il sonno di prima.
  const resta = `if ps -W >/dev/null 2>&1; then while ps -W | awk -v p=${Math.trunc(a.pidDellEditor)} '$4==p{f=1} END{exit !f}'; do sleep 3; done; else exec sleep 2147483647; fi`;
  return {
    shellPath: a.script,
    // `| cat`: un programma di Windows che scrive su una pseudo-console di MSYS2 viene ricodificato (misurato: «…» diventava
    // due segni a caso); attraverso cat, che è di MSYS2, i byte UTF-8 arrivano come sono.
    shellArgs: ["-qfc", `ELECTRON_RUN_AS_NODE=1 ${q(a.motore)} ${q(a.scrittore)} testa ${q(a.fileDelleRighe)} | cat; tty > ${q(a.fileDelDispositivo)}; ${resta}`, "/dev/null"],
  };
}

/** Il comando che chiude l'albero dei processi del terminale del gdb, dalla radice (`script`): i programmi di MSYS2 e Cygwin
 *  non escono quando l'editor chiude il terminale (misurato: `script`, `sh` e `sleep` vivi dopo la chiusura della finestra),
 *  quindi l'estensione li chiude per PID, coi figli. */
export const comandoPerChiudereLAlbero = (pid: number): [string, string[]] => ["taskkill", ["/T", "/F", "/PID", String(pid)]];

/** La configurazione del passo passo col gdb (estensione «C/C++ GDB», tipo `gdb`): il programma, la cartella, quale gdb
 *  usare, e dove vanno ingresso e uscita del programma: il dispositivo del terminale, o, senza, una console a parte. */
export function configurazioneDelGdb(a: { programma: string; cartella: string; gdb: string; dispositivo: string | undefined }): { type: string; request: string; name: string; [chiave: string]: unknown } {
  return {
    type: "gdb",
    request: "launch",
    name: "Passo passo",
    program: a.programma,
    cwd: a.cartella,
    gdb: a.gdb,
    initCommands: [a.dispositivo !== undefined ? `set inferior-tty ${a.dispositivo}` : "set new-console on"],
    internalConsoleOptions: "neverOpen",
  };
}

/** Su Linux, quando il terminale «Passo passo» non si apre: che cosa è successo e che cosa fare. */
export const PASSO_PASSO_SENZA_TERMINALE = "Il terminale «Passo passo» non si è aperto, quindi il passo passo non parte. Riprova con F5; se non si apre ancora, chiudi e riapri l'editor.";

/** I due comandi sopra il codice: un solo triangolo (quello di «Esegui»); il comando col debug ha l'icona del bug. Fra i due
 *  quattro spazi «em» oltre al separatore dell'editor: distanziati (l'editor non dà né sfondo né margine ai CodeLens). Gli
 *  spazi stanno dietro uno spazio a larghezza zero: in testa al titolo l'editor li toglie (misurato). Anche
 *  «Esegui» parte più a destra (quindici spazi «em»): dopo la fine di `#include <stdio.h>`, con un po' di luce, perché
 *  l'editor non lascia staccare i comandi dal codice in verticale. */
const SENZA_LARGHEZZA = String.fromCharCode(0x200b);
const SPAZIO_EM = String.fromCharCode(0x2003);
const SPAZIO_EN = String.fromCharCode(0x2002);
export const ESEGUI = SENZA_LARGHEZZA + SPAZIO_EM.repeat(15) + "$(play)" + SPAZIO_EN + "Esegui";
export const ESEGUI_CON_DEBUG = SENZA_LARGHEZZA + SPAZIO_EM.repeat(4) + "$(bug)" + SPAZIO_EN + "Esegui con debug: si ferma ai punti di interruzione";

/** La riga in fondo: come ci si ferma su una riga. Senza triangoli: il solo triangolo di esecuzione è quello di «▷ Esegui»,
 *  sopra il codice. */
export const RIGA_DEL_PUNTO_D_ARRESTO = "Per fermarti su una riga: clic a sinistra del suo numero, poi «Esegui con debug»";

/** Quando il file temporaneo delle righe non si scrive: il motivo e che cosa fare. */
export const righeNonScritte = (motivo: string, cartella: string) => `Il file temporaneo per il terminale non si scrive (${motivo}): il programma non parte. Controlla che la cartella temporanea del sistema (${cartella}) esista e che si possa scrivere.`;

/** Quando l'editor non apre il terminale «Programma C». */
export const terminaleNonAperto = (motivo: string) => `Il terminale «Programma C» non si è aperto (${motivo}): il programma non parte. Riprova; se non si apre ancora, chiudi e riapri l'editor.`;

/** Il file delle righe per il terminale «Programma C»: in una cartella nuova a ogni esecuzione, col nome che non si indovina, e
 *  scritto solo se non c'è già (`wx`). Se non si scrive, la cartella si toglie e torna il motivo. */
export function scriviLeRighe(righe: Riga[], radice: string): { file: string } | { errore: string } {
  let cartella: string | undefined;
  try {
    cartella = mkdtempSync(join(radice, "c-run-"));
    const file = join(cartella, "righe.json");
    writeFileSync(file, JSON.stringify(righe), { encoding: "utf8", flag: "wx" });
    return { file };
  } catch (e) {
    if (cartella !== undefined) rmSync(cartella, { recursive: true, force: true });
    return { errore: e instanceof Error ? e.message : String(e) };
  }
}

/** Toglie il file delle righe e la sua cartella, se è vuota (il terminale l'ha già letto e tolto, o non è mai partito). */
export function togliLeRighe(file: string): void {
  try {
    rmSync(file, { force: true });
    rmdirSync(dirname(file));
  } catch {
    // Già tolta, o non vuota: non è più nostra.
  }
}

export type Voce = { nome: string; modificato: number; eseguibile: boolean };

/** Il programma che il Makefile ha prodotto: l'unico eseguibile della cartella scritto dopo l'inizio della compilazione.
 *  Su Windows conta l'estensione `.exe`; altrove il permesso di esecuzione. */
export function programmaNato(voci: Voce[], inizio: number, sistema: string): { programma?: string; motivo?: string } {
  const nuovi = voci.filter((v) => v.modificato >= inizio && (sistema === "win32" ? v.nome.toLowerCase().endsWith(".exe") : v.eseguibile)).map((v) => v.nome).sort();
  if (nuovi.length === 1) return { programma: nuovi[0] };
  if (nuovi.length === 0) return { motivo: "Il Makefile non ha prodotto un programma da eseguire: controlla che la sua prima regola costruisca l'eseguibile." };
  return { motivo: `Il Makefile ha prodotto più programmi (${nuovi.join(", ")}): non so quale eseguire. Fai in modo che ne produca uno solo, o eseguilo dal terminale.` };
}

/** Il limite della riga di comando di cmd su Windows (misurato con CreateProcess: 8.147 caratteri passano, 8.347 danno «La
 *  riga di comando è troppo lunga.» e non esegue nulla). */
export const LIMITE_DELLA_RIGA_DI_CMD = 8191;

/** Come si avvia il terminale «Programma C». Le righe da scrivere stanno in un file (`fileDelleRighe`), non sulla riga di
 *  comando: l'uscita del compilatore non ha un tetto, la riga di comando di cmd sì, e oltre il tetto il programma non partirebbe.
 *  Su Windows i percorsi non stanno nemmeno sulla riga: stanno in variabili d'ambiente del terminale, lette con !nome! (/v:on).
 *  Scritti sulla riga, cmd li rileggerebbe (misurato con cmd: una cartella che si chiama `%OS%` diventa il valore della
 *  variabile e non parte nulla; un `^` sparisce dal comando che contiene `!errorlevel!`, e la coda non parte; `&`, `'`, un `%`
 *  solo e `!x!` passavano già). Il valore di una variabile espansa così non si rilegge (prove/logica.test.ts). Il codice d'uscita si legge con !errorlevel!: %errorlevel% varrebbe quello di prima del programma.
 *  ELECTRON_RUN_AS_NODE la imposta la shell subito prima: l'editor la toglie dall'ambiente dei suoi terminali. Altrove i
 *  percorsi sono argomenti di sh, che non li rilegge. */
export function comandoDelTerminale(a: { sistema: string; comSpec?: string; motore: string; scrittore: string; fileDelleRighe: string; programma?: string; argomenti?: string[] }): { shellPath: string; shellArgs: string | string[]; env: Record<string, string> } {
  const argomenti = a.programma === undefined ? [] : (a.argomenti ?? []);
  if (a.sistema === "win32") {
    // Gli argomenti del programma (il lanciatore del debugger ne ha) come i percorsi: uno per variabile, mai sulla riga.
    const sullaRiga = argomenti.map((_, i) => ` "!CRUN_ARGOMENTO_${i + 1}!"`).join("");
    return {
      shellPath: a.comSpec ?? "cmd.exe",
      shellArgs:
        a.programma === undefined
          ? `/d /v:on /s /c "set ELECTRON_RUN_AS_NODE=1&& "!CRUN_MOTORE!" "!CRUN_SCRITTORE!" solo "!CRUN_RIGHE!""`
          : `/d /v:on /s /c "set ELECTRON_RUN_AS_NODE=1&& "!CRUN_MOTORE!" "!CRUN_SCRITTORE!" testa "!CRUN_RIGHE!" & "!CRUN_PROGRAMMA!"${sullaRiga} & "!CRUN_MOTORE!" "!CRUN_SCRITTORE!" coda !errorlevel!"`,
      env: {
        CRUN_MOTORE: a.motore,
        CRUN_SCRITTORE: a.scrittore,
        CRUN_RIGHE: a.fileDelleRighe,
        ...(a.programma === undefined ? {} : { CRUN_PROGRAMMA: a.programma }),
        ...Object.fromEntries(argomenti.map((v, i) => [`CRUN_ARGOMENTO_${i + 1}`, v])),
      },
    };
  }
  if (argomenti.length > 0) {
    // Lo scrittore resta in $0 e $1; dopo `shift 2` restano il programma e i suoi argomenti.
    return {
      env: {},
      shellPath: "/bin/sh",
      shellArgs: ["-c", 'ELECTRON_RUN_AS_NODE=1 "$0" "$1" testa "$2"; s="$1"; shift 2; "$@"; c=$?; ELECTRON_RUN_AS_NODE=1 exec "$0" "$s" coda "$c"', a.motore, a.scrittore, a.fileDelleRighe, a.programma!, ...argomenti],
    };
  }
  return {
    env: {},
    shellPath: "/bin/sh",
    shellArgs:
      a.programma === undefined
        ? ["-c", 'ELECTRON_RUN_AS_NODE=1 exec "$0" "$1" solo "$2"', a.motore, a.scrittore, a.fileDelleRighe]
        : ["-c", 'ELECTRON_RUN_AS_NODE=1 "$0" "$1" testa "$2"; "$3"; c=$?; ELECTRON_RUN_AS_NODE=1 exec "$0" "$1" coda "$c"', a.motore, a.scrittore, a.fileDelleRighe, a.programma],
  };
}

/** Un messaggio del protocollo del debugger nella sua cornice: l'intestazione con la lunghezza in byte, poi il JSON. */
export const inCornice = (messaggio: unknown): Buffer => {
  const corpo = Buffer.from(JSON.stringify(messaggio), "utf8");
  return Buffer.concat([Buffer.from(`Content-Length: ${corpo.length}\r\n\r\n`, "ascii"), corpo]);
};

/** I messaggi interi arrivati dal debugger e ciò che resta di uno a metà. Un'intestazione senza lunghezza si salta. */
export function fuoriDalleCornici(dati: Buffer): { messaggi: unknown[]; resto: Buffer } {
  const messaggi: unknown[] = [];
  let resto = dati;
  for (;;) {
    const fine = resto.indexOf("\r\n\r\n");
    if (fine < 0) break;
    const lunghezza = /Content-Length:\s*(\d+)/i.exec(resto.subarray(0, fine).toString("ascii"));
    if (lunghezza === null) {
      resto = resto.subarray(fine + 4);
      continue;
    }
    const inizio = fine + 4;
    const n = Number(lunghezza[1]);
    if (resto.length < inizio + n) break;
    messaggi.push(JSON.parse(resto.subarray(inizio, inizio + n).toString("utf8")));
    resto = resto.subarray(inizio + n);
  }
  return { messaggi, resto };
}

/** La riga che avvia il programma del passo passo, nel terminale «Programma C». */
export const RIGA_DEL_PASSO_PASSO = "Eseguo il programma: si ferma sui punti di interruzione (se legge qualcosa, scrivilo qui e premi Invio):";

/** Nella barra durante la fermata: dove si è fermo e i due tasti per andare avanti. */
export const rigaDellaFermata = (riga: number | undefined): string => `${riga === undefined ? "Fermo" : `Fermo alla riga ${riga}`}: F10 riga dopo, F5 continua`;

/** Le righe del terminale prima del programma: che cosa si fa, il comando vero in grigio, ciò che il compilatore ha scritto. */
export function righeDellaCompilazione(piano: Piano, uscitaDelCompilatore: string): Riga[] {
  const righe: Riga[] = [{ testo: piano.descrizione }, { testo: `  ${piano.comando.map((p) => (/\s/.test(p) ? `"${p}"` : p)).join(" ")}`, grigio: true }];
  for (const r of uscitaDelCompilatore.split(/\r?\n/)) if (r.trim() !== "") righe.push({ testo: r });
  return righe;
}
