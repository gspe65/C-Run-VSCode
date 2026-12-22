// Il collegamento con l'editor: sopra il codice di un file C i due comandi «▷ Esegui» (senza fermarsi) ed «Esegui con debug:
// si ferma ai punti di interruzione»; gli stessi da F5 e Ctrl+F5 e dal menu «Esegui» dell'editor (il tipo di debug «c-run», che
// dal menu non lancia un debugger suo: avvia questi comandi e annulla l'avvio dell'editor); la riga del punto di interruzione nella
// barra di stato e, durante la fermata, la riga della fermata; il pannello «Problemi», il terminale «Programma C» e l'avvio
// del passo passo (con lldb, fuori da Linux, attraverso il ponte: lo stesso tipo «c-run», con `passoPasso`). La logica sta
// in piano.ts.

import { spawn, spawnSync, type ChildProcessWithoutNullStreams } from "node:child_process";
import { existsSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, delimiter, dirname, extname, isAbsolute, join } from "node:path";
import * as vscode from "vscode";
import { ESEGUI, ESEGUI_CON_DEBUG, GIA_IN_DEBUG, inCornice, fuoriDalleCornici, MANCA_LLDB_DAP, RIGA_DEL_PASSO_PASSO, rigaDellaFermata, comandoDelTerminale, comandoDelTerminaleDelGdb, comandoPerChiudereLAlbero, compilatoreDiRipiego, configurazioneDelGdb, debuggerPer, MANCA_IL_COMPILATORE, MANCA_MAKE, mancaLEstensioneDelDebug, mancaLEstensioneDelGdb, PASSO_PASSO_SENZA_TERMINALE, pianoDiCompilazione, programmaNato, RIGA_DEL_FIGLIO, RIGA_DEL_PUNTO_D_ARRESTO, rigaDelRipiego, righeDellaCompilazione, righeNonScritte, rigaDelPassoPassoImpossibile, rigaDelRifiuto, scegliCompilatore, scriviLeRighe, segnalazioniDi, terminaleNonAperto, togliLeRighe, TTY_NON_ARRIVATO, usaFork, type Piano, type Riga, type Segnalazione } from "./piano";

const NOME_DEL_TERMINALE = "Programma C";
const ESTENSIONE_DEL_DEBUG = "llvm-vs-code-extensions.lldb-dap";
const ESTENSIONE_DEL_GDB = "eclipse-cdt.cdt-gdb-vscode";
/** Il contesto delle scorciatoie: vero quando un file C del disco è visibile e i comandi della barra ci sono. */
const CONTESTO = "c-run.fileCVisibile";

let problemi: vscode.DiagnosticCollection;
let terminale: vscode.Terminal | undefined;
let cartellaDellEstensione: string;

/** Un eseguibile nel PATH, come lo cercherebbe il sistema (su Windows con le estensioni di PATHEXT): il percorso intero. */
function percorsoDi(nome: string): string | undefined {
  const estensioni = process.platform === "win32" ? (process.env.PATHEXT ?? ".EXE").split(";").filter((e) => e !== "") : [""];
  for (const d of (process.env.PATH ?? "").split(delimiter)) {
    if (d === "") continue;
    for (const e of estensioni) if (existsSync(join(d, nome + e))) return join(d, nome + e);
  }
  return undefined;
}
const esiste = (nome: string): boolean => percorsoDi(nome) !== undefined;

function compila(piano: Piano): Promise<{ uscita: number | null; testo: string; errore?: string }> {
  return new Promise((risolvi) => {
    let testo = "";
    const p = spawn(piano.comando[0]!, piano.comando.slice(1), { cwd: piano.cartella });
    p.stdout.on("data", (d: Buffer) => (testo += d.toString()));
    p.stderr.on("data", (d: Buffer) => (testo += d.toString()));
    p.on("error", (e) => risolvi({ uscita: null, testo, errore: e.message }));
    p.on("close", (uscita) => risolvi({ uscita, testo }));
  });
}

function mostraNelPannello(segnalazioni: Segnalazione[], fonte: string): void {
  problemi.clear();
  const perFile = new Map<string, vscode.Diagnostic[]>();
  for (const s of segnalazioni) {
    const posto = new vscode.Position(Math.max(0, s.riga - 1), Math.max(0, s.colonna - 1));
    const d = new vscode.Diagnostic(new vscode.Range(posto, posto), s.messaggio, s.gravita === "errore" ? vscode.DiagnosticSeverity.Error : s.gravita === "avviso" ? vscode.DiagnosticSeverity.Warning : vscode.DiagnosticSeverity.Information);
    d.source = fonte;
    perFile.set(s.file, [...(perFile.get(s.file) ?? []), d]);
  }
  for (const [file, d] of perFile) problemi.set(vscode.Uri.file(file), d);
}

/** Il terminale «Programma C»: sempre uno, rifatto a ogni avvio. Il processo è il motore dell'editor usato come Node
 *  (misurato: senza ELECTRON_RUN_AS_NODE il motore parte come una seconda finestra dell'editor, passa il file a quella aperta
 *  ed esce). Le righe vanno in un file temporaneo, che lo scrittore legge e toglie: sulla riga di comando di cmd non ci
 *  starebbero (comandoDelTerminale in piano.ts). L'icona è quella del terminale, non un triangolo: il solo triangolo di
 *  esecuzione è «▷ Esegui», sopra il codice. */
function apriIlTerminale(righe: Riga[], cartella: string, programma: string | undefined, prendeIlFuoco: boolean, delPasso?: { argomenti: string[]; ambiente: Record<string, string> }): vscode.Terminal | undefined {
  chiudiIlTerminale();
  const tutte = programma === undefined ? righe : [...righe, { testo: delPasso !== undefined ? RIGA_DEL_PASSO_PASSO : `Eseguo ${programma} (se legge qualcosa, scrivilo qui e premi Invio):` }];
  // Il file è nuovo a ogni esecuzione; se il terminale non lo legge (non parte, o si chiude prima), lo toglie la sua chiusura.
  const scritte = scriviLeRighe(tutte, tmpdir());
  if ("errore" in scritte) {
    void vscode.window.showErrorMessage(righeNonScritte(scritte.errore, tmpdir()));
    return undefined;
  }
  const comando = comandoDelTerminale({
    sistema: process.platform,
    comSpec: process.env.ComSpec,
    motore: process.execPath,
    scrittore: join(cartellaDellEstensione, "dist", "terminale.cjs"),
    fileDelleRighe: scritte.file,
    programma: programma === undefined ? undefined : isAbsolute(programma) ? programma : join(cartella, programma),
    argomenti: delPasso?.argomenti,
  });
  try {
    terminale = vscode.window.createTerminal({ name: NOME_DEL_TERMINALE, ...comando, env: { ...delPasso?.ambiente, ...comando.env }, cwd: cartella, iconPath: new vscode.ThemeIcon(ICONA_DEL_TERMINALE), isTransient: true });
  } catch (e) {
    togliLeRighe(scritte.file);
    terminale = undefined;
    void vscode.window.showErrorMessage(terminaleNonAperto(e instanceof Error ? e.message : String(e)));
    return undefined;
  }
  righeDelTerminale.set(terminale, scritte.file);
  terminale.show(!prendeIlFuoco);
  return terminale;
}

/** Il programma lldb-dap: quello dell'impostazione dell'estensione «LLDB DAP», se no quello nel PATH, se no (macOS) quello
 *  degli strumenti di Xcode. Come lo cerca quell'estensione. */
function eseguibileDiLldbDap(): string | undefined {
  const scritto = vscode.workspace.getConfiguration("lldb-dap").get<string>("executable-path", "").trim();
  if (scritto !== "") return scritto;
  const nelPath = percorsoDi("lldb-dap");
  if (nelPath !== undefined || process.platform !== "darwin") return nelPath;
  const x = spawnSync("xcrun", ["-f", "lldb-dap"], { encoding: "utf8" });
  return x.status === 0 && x.stdout.trim() !== "" ? x.stdout.trim() : undefined;
}

/** Il passo passo con lldb fuori da Linux passa da qui: il ponte avvia lldb-dap e gli passa i messaggi dell'editor e i suoi,
 *  tranne la richiesta di lanciare il programma in un terminale. Quella la esegue il ponte, nel terminale «Programma C»: le
 *  righe della compilazione, il programma, «Il programma è finito». Lasciata all'editor, il terminale sarebbe quello della
 *  shell predefinita, con la sua riga che aspetta un comando e la riga di comando del lanciatore di lldb prima del
 *  programma, e la shell di nuovo alla fine (misurato con la shell di MSYS2 e con cmd). */
class Ponte implements vscode.DebugAdapter {
  private readonly uscita = new vscode.EventEmitter<vscode.DebugProtocolMessage>();
  readonly onDidSendMessage = this.uscita.event;
  private resto: Buffer = Buffer.alloc(0);
  private finito = false;
  private readonly lldb: ChildProcessWithoutNullStreams;

  constructor(eseguibile: string, private readonly righe: Riga[], private readonly cartella: string) {
    this.lldb = spawn(eseguibile, [], { cwd: cartella, windowsHide: true });
    this.lldb.stdout.on("data", (d: Buffer) => this.arrivati(d));
    this.lldb.stderr.on("data", () => {});
    // Un messaggio scritto mentre lldb-dap si chiude: la fine la dice «exit», qui l'errore non deve fermare l'estensione.
    this.lldb.stdin.on("error", () => {});
    this.lldb.on("error", (e) => this.chiudi(`lldb-dap non parte: ${e.message}`));
    this.lldb.on("exit", () => this.chiudi());
  }

  private chiudi(motivo?: string): void {
    if (this.finito) return;
    this.finito = true;
    if (motivo !== undefined) this.uscita.fire({ type: "event", seq: 0, event: "output", body: { category: "stderr", output: `${motivo}\n` } } as vscode.DebugProtocolMessage);
    this.uscita.fire({ type: "event", seq: 0, event: "terminated" } as vscode.DebugProtocolMessage);
  }

  private arrivati(d: Buffer): void {
    const { messaggi, resto } = fuoriDalleCornici(Buffer.concat([this.resto, d]));
    this.resto = resto;
    for (const m of messaggi as { type?: string; command?: string; event?: string; seq?: number; arguments?: { cwd?: string; args?: string[]; env?: Record<string, string | null> } }[]) {
      if (m.type === "request" && m.command === "runInTerminal") void this.nelTerminale(m.seq ?? 0, m.arguments ?? {});
      else {
        if (m.type === "event" && m.event === "terminated") this.finito = true;
        this.uscita.fire(m as vscode.DebugProtocolMessage);
      }
    }
  }

  private async nelTerminale(seq: number, a: { cwd?: string; args?: string[]; env?: Record<string, string | null> }): Promise<void> {
    const [lanciatore, ...argomenti] = a.args ?? [];
    const ambiente = Object.fromEntries(Object.entries(a.env ?? {}).filter((v): v is [string, string] => typeof v[1] === "string"));
    const t = lanciatore === undefined ? undefined : apriIlTerminale(this.righe, a.cwd || this.cartella, lanciatore, true, { argomenti, ambiente });
    const pid = t === undefined ? undefined : await t.processId;
    this.handleMessage({ type: "response", seq: 0, request_seq: seq, command: "runInTerminal", success: t !== undefined, ...(t === undefined ? { message: "il terminale non si è aperto" } : { body: { shellProcessId: pid } }) } as vscode.DebugProtocolMessage);
  }

  handleMessage(m: vscode.DebugProtocolMessage): void {
    if (!this.lldb.stdin.destroyed) this.lldb.stdin.write(inCornice(m));
  }

  dispose(): void {
    this.lldb.kill();
    this.uscita.dispose();
  }
}

/** Le righe della compilazione del passo passo in partenza, per il ponte (le prende quando l'editor lo crea). */
let righeDelPassoInPartenza: Riga[] = [];

/** I terminali «Programma C» del gdb (Windows) col PID della loro radice (`script`): i programmi di MSYS2 e Cygwin non escono
 *  quando l'editor chiude il terminale, quindi l'albero si chiude per PID (comandoPerChiudereLAlbero). */
const alberi = new Map<vscode.Terminal, number>();

/** Chiude l'albero dei processi di un terminale del gdb, se ce n'è uno: in modo sincrono quando l'estensione si spegne. */
function chiudiLAlbero(t: vscode.Terminal, sincrono = false): void {
  const pid = alberi.get(t);
  alberi.delete(t);
  if (pid === undefined || process.platform !== "win32") return;
  const [comando, argomenti] = comandoPerChiudereLAlbero(pid);
  try {
    if (sincrono) spawnSync(comando, argomenti, { stdio: "ignore", windowsHide: true, timeout: 5000 });
    else spawn(comando, argomenti, { stdio: "ignore", windowsHide: true }).on("error", () => {});
  } catch {
    // Già chiuso.
  }
}

/** Il terminale «Programma C» si rifà a ogni avvio: quello di prima si chiude, col suo albero. */
function chiudiIlTerminale(): void {
  if (terminale === undefined) return;
  chiudiLAlbero(terminale);
  terminale.dispose();
  terminale = undefined;
}
/** Il file delle righe di ciascun terminale «Programma C», da togliere quando il terminale si chiude. */
const righeDelTerminale = new Map<vscode.Terminal, string>();
const ICONA_DEL_TERMINALE = "terminal";

/** Il file C che i comandi della barra nominano: quello attivo, se no il primo C visibile (per esempio accanto a una pagina
 *  che non è un file di testo). Solo un file del disco: un documento senza nome o di un'altra estensione non si compila. */
function fileCVisibile(): vscode.TextDocument | undefined {
  const eC = (d: vscode.TextDocument | undefined) => d?.languageId === "c" && d.uri.scheme === "file";
  const attivo = vscode.window.activeTextEditor?.document;
  return eC(attivo) ? attivo : vscode.window.visibleTextEditors.find((e) => eC(e.document))?.document;
}

/** Il file C su cui lavorare, salvato con gli altri file del programma aperti e modificati: i C e gli .h della sua cartella e il
 *  suo Makefile. Il compilatore legge il disco: un file lasciato da salvare farebbe eseguire il programma di prima. */
async function fileC(uri?: vscode.Uri): Promise<vscode.TextDocument | undefined> {
  const doc = uri !== undefined ? await vscode.workspace.openTextDocument(uri) : fileCVisibile();
  if (doc === undefined || doc.languageId !== "c" || doc.uri.scheme !== "file") {
    void vscode.window.showWarningMessage("Apri un file .c: i comandi compilano il programma del file aperto.");
    return undefined;
  }
  const cartella = dirname(doc.uri.fsPath).toLowerCase();
  const delProgramma = (d: vscode.TextDocument): boolean =>
    d.uri.scheme === "file" && dirname(d.uri.fsPath).toLowerCase() === cartella && ([".c", ".h"].includes(extname(d.uri.fsPath).toLowerCase()) || MAKEFILE.includes(basename(d.uri.fsPath)));
  for (const d of vscode.workspace.textDocuments.filter((d) => d.isDirty && (d === doc || delProgramma(d)))) await d.save();
  return doc;
}

const MAKEFILE = ["Makefile", "makefile", "GNUmakefile"];
const haUnMakefile = (file: string): boolean => MAKEFILE.some((n) => existsSync(join(file, "..", n)));

/** Un avvio alla volta: un secondo clic mentre si compila non fa nulla, e durante una sessione di debug non se ne avvia un
 *  altro sopra (il menu «Esegui» e la vista del debug dell'editor lo chiederebbero): si dice come andare avanti. */
let avvioInCorso = false;
async function unAvvioAllaVolta<T>(avvia: () => Promise<T>, senzaAvvio: T): Promise<T> {
  if (avvioInCorso) return senzaAvvio;
  if (vscode.debug.activeDebugSession !== undefined) {
    void vscode.window.showInformationMessage(GIA_IN_DEBUG);
    return senzaAvvio;
  }
  avvioInCorso = true;
  try {
    return await avvia();
  } finally {
    avvioInCorso = false;
  }
}

/** I file del programma: il file da solo, o, col Makefile, i sorgenti C della sua cartella. */
function fileDelProgramma(file: string): string[] {
  if (!haUnMakefile(file)) return [file];
  const cartella = dirname(file);
  return readdirSync(cartella).filter((n) => [".c", ".h"].includes(extname(n).toLowerCase())).map((n) => join(cartella, n));
}

/** Vero se nei file del programma c'è un punto di interruzione acceso: allora «Esegui con debug» si ferma lì. */
function conPuntiDArresto(file: string): boolean {
  const nomi = new Set(fileDelProgramma(file).map((f) => f.toLowerCase()));
  return vscode.debug.breakpoints.some((b) => b.enabled && b instanceof vscode.SourceBreakpoint && nomi.has(b.location.uri.fsPath.toLowerCase()));
}

/** Compila; se il compilatore scelto non ci riesce e gcc sì (su Windows: un programma che usa fork), compila con gcc; se non
 *  riesce lo dice nel terminale e nel pannello e porta il cursore sul primo errore. `compilatore` è quello usato davvero
 *  (indefinito quando il Makefile sceglie da sé). */
async function compilaIlFile(doc: vscode.TextDocument, perPassoPasso: boolean): Promise<{ piano: Piano; righe: Riga[]; programma: string; compilatore: string | undefined } | undefined> {
  const file = doc.uri.fsPath;
  const haMakefile = haUnMakefile(file);
  const scritto = vscode.workspace.getConfiguration("c-run", doc.uri).get<string>("compilatore", "");
  const compilatore = scegliCompilatore(scritto, esiste);
  const piano = pianoDiCompilazione({ file, haMakefile, sistema: process.platform, compilatore, perPassoPasso });
  if (piano.come === "makefile" && !esiste("make")) {
    apriIlTerminale([{ testo: MANCA_MAKE }], piano.cartella, undefined, false);
    return undefined;
  }
  if (piano.come === "file" && compilatore === undefined) {
    apriIlTerminale([{ testo: MANCA_IL_COMPILATORE }], piano.cartella, undefined, false);
    return undefined;
  }
  const inizio = Date.now() - 1000;
  let esito = await compila(piano);
  let usato = piano;
  let compilatoreUsato = piano.come === "makefile" && !perPassoPasso ? undefined : compilatore;
  const righeDelRipiego: Riga[] = [];
  // Il ripiego vale dove il compilatore lo sceglie l'estensione: il file da solo, o il Makefile del passo passo (CC=).
  if (esito.uscita !== 0 && (piano.come === "file" || perPassoPasso)) {
    const ripiego = compilatoreDiRipiego(scritto, compilatore, esiste);
    if (ripiego !== undefined) {
      const secondo = pianoDiCompilazione({ file, haMakefile, sistema: process.platform, compilatore: ripiego, perPassoPasso });
      const esitoSecondo = await compila(secondo);
      if (esitoSecondo.uscita === 0) {
        righeDelRipiego.push({ testo: rigaDelRipiego(basename(compilatore!), ripiego) });
        usato = secondo;
        esito = esitoSecondo;
        compilatoreUsato = ripiego;
      }
    }
  }
  const segnalazioni = segnalazioniDi(esito.testo, usato.cartella);
  mostraNelPannello(segnalazioni, usato.come === "makefile" ? "make" : (compilatoreUsato ?? "cc"));
  const righe = [...righeDelRipiego, ...righeDellaCompilazione(usato, esito.errore !== undefined ? `${esito.testo}\n${esito.errore}` : esito.testo)];
  if (esito.uscita !== 0) {
    // Per il passo passo: se il programma si compila nel modo normale, il difetto non è del programma ma del compilatore.
    const normale = perPassoPasso && compilatore !== undefined ? await compila(pianoDiCompilazione({ file, haMakefile, sistema: process.platform, compilatore, perPassoPasso: false })) : undefined;
    righe.push({ testo: "" }, { testo: normale?.uscita === 0 ? rigaDelPassoPassoImpossibile(basename(compilatore!)) : rigaDelRifiuto(segnalazioni, file) });
    apriIlTerminale(righe, usato.cartella, undefined, false);
    const primo = segnalazioni.find((s) => s.gravita === "errore");
    if (primo !== undefined) {
      const ed = await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(primo.file), { preview: false });
      const p = new vscode.Position(primo.riga - 1, Math.max(0, primo.colonna - 1));
      ed.selection = new vscode.Selection(p, p);
      ed.revealRange(new vscode.Range(p, p), vscode.TextEditorRevealType.InCenterIfOutsideViewport);
    }
    await vscode.commands.executeCommand("workbench.actions.view.problems");
    return undefined;
  }
  let programma = usato.programma;
  if (programma === undefined) {
    const voci = readdirSync(usato.cartella).flatMap((nome) => {
      const s = statSync(join(usato.cartella, nome));
      return s.isFile() ? [{ nome, modificato: s.mtimeMs, eseguibile: (s.mode & 0o111) !== 0 && !/\.(o|a|so|sh|dylib)$/.test(nome) }] : [];
    });
    const scelta = programmaNato(voci, inizio, process.platform);
    if (scelta.programma === undefined) {
      righe.push({ testo: "" }, { testo: scelta.motivo ?? "" });
      apriIlTerminale(righe, usato.cartella, undefined, false);
      return undefined;
    }
    programma = scelta.programma;
  }
  return { piano: usato, righe, programma, compilatore: compilatoreUsato };
}

/** Compila ed esegue nel terminale «Programma C», senza fermarsi. */
async function esegui(doc: vscode.TextDocument): Promise<void> {
  const c = await compilaIlFile(doc, false);
  if (c === undefined) return;
  apriIlTerminale(c.righe, c.piano.cartella, c.programma, true);
}

/** «Esegui con debug» (sopra il codice, F5, «Avvia debug» del menu): con un punto di interruzione nei file del programma si ferma
 *  lì, se no esegue e basta. Vero se è partito il passo passo. */
function compilaEdEsegui(uri?: vscode.Uri): Promise<boolean> {
  return unAvvioAllaVolta(async () => {
    const doc = await fileC(uri);
    if (doc === undefined) return false;
    if (conPuntiDArresto(doc.uri.fsPath)) return passoPasso(doc);
    await esegui(doc);
    return false;
  }, false);
}

/** «▷ Esegui» (sopra il codice, Ctrl+F5, «Esegui senza debug» del menu): compila ed esegue senza fermarsi, anche coi punti
 *  di interruzione. */
function eseguiSenzaFermarti(uri?: vscode.Uri): Promise<void> {
  return unAvvioAllaVolta(async () => {
    const doc = await fileC(uri);
    if (doc !== undefined) await esegui(doc);
  }, undefined);
}

/** Vero se il debug è partito. Il programma si ferma sui punti di interruzione; il debugger dipende dal compilatore usato. */
async function passoPasso(doc: vscode.TextDocument): Promise<boolean> {
  const c = await compilaIlFile(doc, true);
  if (c === undefined) return false;
  if (debuggerPer(c.compilatore, process.platform) === "gdb") {
    const conFork = fileDelProgramma(doc.uri.fsPath).some((f) => existsSync(f) && usaFork(readFileSync(f, "utf8")));
    return passoPassoColGdb(doc, c, conFork ? [...c.righe, { testo: "" }, { testo: RIGA_DEL_FIGLIO }] : c.righe);
  }
  if (vscode.extensions.getExtension(ESTENSIONE_DEL_DEBUG) === undefined) {
    void vscode.window.showErrorMessage(mancaLEstensioneDelDebug(ESTENSIONE_DEL_DEBUG));
    return false;
  }
  if (process.platform !== "linux") {
    // Il programma nel terminale «Programma C», lanciato dal ponte (classe Ponte): il tipo «c-run» con `passoPasso`.
    if (eseguibileDiLldbDap() === undefined) {
      void vscode.window.showErrorMessage(MANCA_LLDB_DAP);
      return false;
    }
    righeDelPassoInPartenza = c.righe;
    return vscode.debug.startDebugging(vscode.workspace.getWorkspaceFolder(doc.uri), {
      type: "c-run",
      request: "launch",
      name: "Passo passo",
      passoPasso: true,
      program: join(c.piano.cartella, c.programma),
      cwd: c.piano.cartella,
      internalConsoleOptions: "neverOpen",
      console: "integratedTerminal",
      runInTerminal: true,
    });
  }
  // Su Linux il debugger non può agganciarsi a un programma lanciato dal terminale (il kernel lascia tracciare solo i figli:
  // misurato, «process exited during launch or attach»): lldb lo lancia come figlio suo, con ingresso e uscita sul terminale
  // «Passo passo», che dice il suo dispositivo.
  const dispositivo = await terminaleDelPassoPasso(c.piano.cartella);
  if (dispositivo === undefined) {
    void vscode.window.showErrorMessage(PASSO_PASSO_SENZA_TERMINALE);
    return false;
  }
  return vscode.debug.startDebugging(vscode.workspace.getWorkspaceFolder(doc.uri), {
    type: "lldb-dap",
    request: "launch",
    name: "Passo passo",
    program: join(c.piano.cartella, c.programma),
    cwd: c.piano.cartella,
    // La console di debug non viene davanti da sola: davanti resta il terminale dove il programma legge.
    internalConsoleOptions: "neverOpen",
    // Misurato con lldb-dap 21: l'attributo `stdio` non collega il programma al terminale. Le impostazioni del bersaglio sì:
    // le legge il lancio che lldb fa da sé.
    console: "internalConsole",
    stdio: [dispositivo, dispositivo, dispositivo],
    preRunCommands: [`settings set target.input-path ${dispositivo}`, `settings set target.output-path ${dispositivo}`, `settings set target.error-path ${dispositivo}`],
  });
}

/** Il passo passo col gdb (su Windows, un programma di gcc): il terminale «Programma C» con la pseudo-console di `script`, se
 *  c'è; se no il programma ha una console a parte, e il terminale lo dice. */
async function passoPassoColGdb(doc: vscode.TextDocument, c: { piano: Piano; programma: string }, righe: Riga[]): Promise<boolean> {
  if (vscode.extensions.getExtension(ESTENSIONE_DEL_GDB) === undefined) {
    apriIlTerminale([...righe, { testo: "" }, { testo: mancaLEstensioneDelGdb(ESTENSIONE_DEL_GDB) }], c.piano.cartella, undefined, false);
    return false;
  }
  const gdb = vscode.workspace.getConfiguration("c-run", doc.uri).get<string>("gdb", "gdb").trim() || "gdb";
  const script = percorsoDi("script");
  let dispositivo: string | undefined;
  if (script !== undefined) {
    dispositivo = await terminaleDelGdb(righe, c.piano.cartella, script);
    if (dispositivo === undefined) {
      void vscode.window.showErrorMessage(TTY_NON_ARRIVATO);
      return false;
    }
  } else {
    apriIlTerminale([...righe, { testo: "" }, { testo: "Il programma si apre in una finestra a parte: scrivi lì ciò che legge." }], c.piano.cartella, undefined, false);
  }
  return vscode.debug.startDebugging(vscode.workspace.getWorkspaceFolder(doc.uri), configurazioneDelGdb({ programma: join(c.piano.cartella, c.programma), cartella: c.piano.cartella, gdb, dispositivo }));
}

/** Il terminale «Programma C» per il gdb: scrive le righe, poi il nome della sua pseudo-console in un file, e resta fermo. Il
 *  dispositivo, o nulla se non arriva entro 10 secondi. */
async function terminaleDelGdb(righe: Riga[], cartella: string, script: string): Promise<string | undefined> {
  chiudiIlTerminale();
  const scritte = scriviLeRighe([...righe, { testo: "Eseguo il programma: si ferma sui punti di interruzione (se legge qualcosa, scrivilo qui e premi Invio):" }], tmpdir());
  if ("errore" in scritte) {
    void vscode.window.showErrorMessage(righeNonScritte(scritte.errore, tmpdir()));
    return undefined;
  }
  // Fuori dalla cartella delle righe: lo scrittore la toglie appena le ha scritte.
  const file = join(tmpdir(), `c-run-tty-${process.pid}-${Date.now()}`);
  const comando = comandoDelTerminaleDelGdb({ script, motore: process.execPath, scrittore: join(cartellaDellEstensione, "dist", "terminale.cjs"), fileDelleRighe: scritte.file, fileDelDispositivo: file, pidDellEditor: process.pid });
  try {
    terminale = vscode.window.createTerminal({ name: NOME_DEL_TERMINALE, ...comando, cwd: cartella, iconPath: new vscode.ThemeIcon(ICONA_DEL_TERMINALE), isTransient: true });
  } catch (e) {
    togliLeRighe(scritte.file);
    terminale = undefined;
    void vscode.window.showErrorMessage(terminaleNonAperto(e instanceof Error ? e.message : String(e)));
    return undefined;
  }
  righeDelTerminale.set(terminale, scritte.file);
  const questo = terminale;
  void Promise.resolve(questo.processId).then((pid) => {
    if (pid !== undefined) alberi.set(questo, pid);
  });
  terminale.show(false);
  for (let i = 0; i < 100; i++) {
    if (existsSync(file)) {
      const d = readFileSync(file, "utf8").trim();
      if (d.startsWith("/dev/")) {
        rmSync(file, { force: true });
        return d;
      }
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  rmSync(file, { force: true });
  return undefined;
}

let terminaleDelPasso: vscode.Terminal | undefined;

/** Su Linux: il terminale «Passo passo», che scrive il nome del suo dispositivo in un file e poi resta fermo; il programma
 *  in debug legge e scrive lì. Il dispositivo, o nulla se non arriva entro 10 secondi. */
async function terminaleDelPassoPasso(cartella: string): Promise<string | undefined> {
  terminaleDelPasso?.dispose();
  const file = join(tmpdir(), `c-run-tty-${process.pid}-${Date.now()}`);
  terminaleDelPasso = vscode.window.createTerminal({
    name: "Passo passo",
    shellPath: "/bin/sh",
    shellArgs: ["-c", 'printf "\\033]0;Passo passo\\007"; tty > "$0"; exec sleep 2147483647', file],
    cwd: cartella,
    // Non si ripristina alla riapertura dell'editor: rilancerebbe il comando.
    isTransient: true,
    // Il bug, non il triangolo col bug: durante il passo passo il triangolo è «Continua» della barra del debug.
    iconPath: new vscode.ThemeIcon("bug"),
  });
  terminaleDelPasso.show(false);
  for (let i = 0; i < 100; i++) {
    if (existsSync(file)) {
      const d = readFileSync(file, "utf8").trim();
      if (d.startsWith("/dev/")) {
        rmSync(file, { force: true });
        return d;
      }
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  return undefined;
}

/** Quando cambia la presenza di una sessione di debug: l'editor richiede i comandi sopra il codice. */
const cambianoICodeLens = new vscode.EventEmitter<void>();

/** I due comandi sopra il codice, sulla prima riga di ogni file C del disco (ESEGUI ed ESEGUI_CON_DEBUG in piano.ts). Con
 *  una sessione di debug attiva non ci sono: durante la fermata l'unico triangolo è «Continua» della barra del debug, e
 *  «▷ Esegui» avvierebbe un'altra esecuzione. */
const sopraIlCodice: vscode.CodeLensProvider = {
  onDidChangeCodeLenses: cambianoICodeLens.event,
  provideCodeLenses(doc) {
    if (doc.uri.scheme !== "file" || vscode.debug.activeDebugSession !== undefined) return [];
    const inCima = new vscode.Range(0, 0, 0, 0);
    return [
      new vscode.CodeLens(inCima, { title: ESEGUI, tooltip: `Compila ed esegue il programma nel terminale «${NOME_DEL_TERMINALE}», senza fermarsi (Ctrl+F5)`, command: "c-run.eseguiSenzaFermarti", arguments: [doc.uri] }),
      new vscode.CodeLens(inCima, { title: ESEGUI_CON_DEBUG, tooltip: "Compila ed esegue; si ferma sulle righe col pallino rosso e mostra le variabili (F5)", command: "c-run.compilaEdEsegui", arguments: [doc.uri] }),
    ];
  },
};

/** Il menu «Esegui» dell'editor: «Avvia debug» ed «Esegui senza debug» con la configurazione di tipo «c-run» (scritta nelle
 *  impostazioni, `launch`) avviano i due comandi sul file C visibile e annullano l'avvio dell'editor: nessuna scelta fra i
 *  debugger, nessun launch.json. Senza un file C visibile lo dice. */
const dalMenu: vscode.DebugConfigurationProvider = {
  resolveDebugConfiguration(_cartella, config) {
    // Il passo passo con lldb avviato da passoPasso: passa, e lo prende il ponte.
    if (config.passoPasso === true) return config;
    const doc = fileCVisibile();
    if (doc === undefined) {
      void vscode.window.showWarningMessage("Apri un file .c: «Esegui» compila ed esegue il programma del file aperto.");
      return undefined;
    }
    // Fuori dall'avvio in corso: il passo passo ne avvia uno suo.
    setTimeout(() => void (config.noDebug === true ? eseguiSenzaFermarti(doc.uri) : compilaEdEsegui(doc.uri)), 0);
    return undefined;
  },
};

export function activate(context: vscode.ExtensionContext): void {
  cartellaDellEstensione = context.extensionPath;
  problemi = vscode.languages.createDiagnosticCollection("c-run");
  // Nella barra la sola riga che dice come ci si ferma su una riga, senza triangolo: i comandi stanno sopra il codice.
  // Durante una sessione di debug sparisce.
  const riga = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 99);
  // Lo stato delle voci, per le prove: l'editor non dice che cosa mostra la barra di stato.
  let visibili = false;
  const aggiorna = () => {
    const doc = fileCVisibile();
    if (doc === undefined || vscode.debug.activeDebugSession !== undefined) {
      riga.hide();
      visibili = false;
      void vscode.commands.executeCommand("setContext", CONTESTO, false);
      return;
    }
    visibili = true;
    riga.text = RIGA_DEL_PUNTO_D_ARRESTO;
    riga.tooltip = "Il punto di interruzione è il pallino rosso a sinistra del numero di riga: «Esegui con debug» si ferma lì e mostra le variabili; F5 continua.";
    riga.show();
    void vscode.commands.executeCommand("setContext", CONTESTO, true);
  };
  aggiorna();
  // Il terminale del programma davanti e col cursore quando il programma riparte, perché lo studente scrive lì.
  const terminaleDelProgramma = () => (process.platform === "linux" ? terminaleDelPasso : terminale)?.show(false);
  // Durante la fermata: dove si è fermi e i tasti per andare avanti. La riga la dice la prima pila chiesta dall'editor dopo
  // l'evento «stopped»; sparisce quando il programma riparte o la sessione finisce.
  const fermata = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 98);
  fermata.tooltip = "F10 va alla riga dopo; F11 entra nella funzione della riga; F5 continua fino al prossimo punto di interruzione o alla fine.";
  let fermataVisibile = false;
  const mostraLaFermata = (riga: number | undefined) => {
    fermata.text = rigaDellaFermata(riga);
    fermata.show();
    fermataVisibile = true;
  };
  const togliLaFermata = () => {
    fermata.hide();
    fermataVisibile = false;
  };
  const quandoParte = (s: vscode.DebugSession): vscode.DebugAdapterTracker | undefined =>
    s.name !== "Passo passo"
      ? undefined
      : {
          onDidSendMessage: (m: { type?: string; event?: string }) => {
            if (m.type === "event" && m.event === "process") {
              terminaleDelProgramma();
              setTimeout(terminaleDelProgramma, 1000);
            }
          },
        };
  const RIPARTENZE = new Set(["continue", "next", "stepIn", "stepOut", "stepBack", "reverseContinue", "goto", "restartFrame", "disconnect", "terminate", "restart"]);
  context.subscriptions.push(
    problemi,
    riga,
    fermata,
    vscode.debug.registerDebugAdapterTrackerFactory("*", {
      createDebugAdapterTracker: (s) => {
        if (s.name !== "Passo passo") return undefined;
        let attesa = false;
        return {
          onWillReceiveMessage: (m: { type?: string; command?: string }) => {
            if (m.type === "request" && m.command !== undefined && RIPARTENZE.has(m.command)) {
              attesa = false;
              togliLaFermata();
            }
          },
          onDidSendMessage: (m: { type?: string; event?: string; command?: string; success?: boolean; body?: { stackFrames?: { line?: number }[] } }) => {
            if (m.type === "event" && m.event === "stopped") {
              attesa = true;
              mostraLaFermata(undefined);
            } else if (m.type === "event" && (m.event === "continued" || m.event === "exited" || m.event === "terminated")) {
              attesa = false;
              togliLaFermata();
            } else if (attesa && m.type === "response" && m.command === "stackTrace" && m.success === true) {
              attesa = false;
              mostraLaFermata(m.body?.stackFrames?.[0]?.line);
            }
          },
          onExit: togliLaFermata,
        };
      },
    }),
    vscode.debug.onDidTerminateDebugSession(togliLaFermata),
    vscode.debug.registerDebugAdapterDescriptorFactory("c-run", {
      createDebugAdapterDescriptor: (s) => {
        const eseguibile = eseguibileDiLldbDap();
        if (s.configuration.passoPasso !== true || eseguibile === undefined) return undefined;
        return new vscode.DebugAdapterInlineImplementation(new Ponte(eseguibile, righeDelPassoInPartenza, String(s.configuration.cwd ?? tmpdir())));
      },
    }),
    vscode.languages.registerCodeLensProvider({ language: "c", scheme: "file" }, sopraIlCodice),
    vscode.debug.registerDebugConfigurationProvider("c-run", dalMenu),
    vscode.window.onDidChangeActiveTextEditor(aggiorna),
    vscode.window.onDidChangeVisibleTextEditors(aggiorna),
    vscode.debug.onDidChangeActiveDebugSession(aggiorna),
    cambianoICodeLens,
    vscode.debug.onDidChangeActiveDebugSession(() => cambianoICodeLens.fire()),
    vscode.debug.onDidStartDebugSession(() => cambianoICodeLens.fire()),
    vscode.debug.onDidTerminateDebugSession(() => cambianoICodeLens.fire()),
    // Quando il programma del passo passo con lldb è partito, il suo terminale davanti e col cursore: all'evento «process» (il
    // debugger è agganciato), e di nuovo poco dopo. Su Linux la sessione è di lldb-dap, altrove del ponte (tipo «c-run»).
    ...["lldb-dap", "c-run"].map((tipo) => vscode.debug.registerDebugAdapterTrackerFactory(tipo, { createDebugAdapterTracker: quandoParte })),
    // Col gdb il programma scrive e legge nel terminale «Programma C»: davanti quando la sessione è pronta e ogni volta che
    // il programma riparte (fermo su un punto di interruzione, il cursore lo porta l'editor sulla riga).
    vscode.debug.registerDebugAdapterTrackerFactory("gdb", {
      createDebugAdapterTracker: (s) => {
        if (s.name !== "Passo passo") return undefined;
        return {
          onDidSendMessage: (m: { type?: string; event?: string }) => {
            if (m.type === "event" && (m.event === "initialized" || m.event === "continued")) setTimeout(() => terminale?.show(false), 300);
          },
        };
      },
    }),
    vscode.window.onDidCloseTerminal((t) => {
      chiudiLAlbero(t);
      if (t === terminale) terminale = undefined;
      const file = righeDelTerminale.get(t);
      if (file !== undefined) {
        togliLeRighe(file);
        righeDelTerminale.delete(t);
      }
    }),
    vscode.commands.registerCommand("c-run.compilaEdEsegui", compilaEdEsegui),
    vscode.commands.registerCommand("c-run.eseguiSenzaFermarti", eseguiSenzaFermarti),
    // Non nel manifesto, quindi non nella tavolozza dei comandi: le voci della barra come le vede chi usa l'editor.
    vscode.commands.registerCommand("c-run.statoDellaBarra", () => ({ voci: [...(visibili ? [riga.text] : []), ...(fermataVisibile ? [fermata.text] : [])] })),
  );
}

export function deactivate(): void {
  // L'editor si chiude: gli alberi dei terminali del gdb non escono da soli.
  for (const t of [...alberi.keys()]) chiudiLAlbero(t, true);
  for (const file of righeDelTerminale.values()) togliLeRighe(file);
  righeDelTerminale.clear();
}
