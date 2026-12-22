// Gira dentro l'editor: fa ciò che fa lo studente e scrive che cosa ha visto. Non giudica nulla: i confronti stanno in
// `prova.ts`. Il testo del terminale si legge come lo vede lo studente: selezionato tutto e copiato.
//
// I passi: il progetto col Makefile; il file da solo con l'ingresso 21; un errore messo apposta; F5 con un punto di interruzione e
// l'ingresso (il passo passo); F5 senza punti di interruzione e Ctrl+F5 col punto (nessun debugger); di nuovo F5 col punto, nel
// terminale riusato; trenta avvisi del compilatore; un programma di due file con uno da salvare, e due clic insieme; un documento C senza nome; un file C accanto a una pagina. Lo stato delle
// voci della barra lo dà il comando c-run.statoDellaBarra. I comandi si chiamano per nome: le scorciatoie F5 e Ctrl+F5 le
// guarda prova.ts nel manifesto.

const { existsSync, readFileSync, writeFileSync } = require("node:fs");
const { join } = require("node:path");
const vscode = require("vscode");

const { CRUN_CARTELLA, CRUN_USCITA, CRUN_PROGRAMMA_ERRORE } = process.env;
const pausa = (ms) => new Promise((r) => setTimeout(r, ms));
const NOME = "Programma C";

async function attendi(cond, ms) {
  const t = Date.now();
  while (Date.now() - t < ms) {
    if (await cond()) return true;
    await pausa(200);
  }
  return Boolean(await cond());
}

async function testoDel(terminale) {
  if (terminale === undefined) return "";
  // Un terminale appena sostituito dall'estensione può essere già chiuso: allora non c'è niente da leggere.
  try {
    terminale.show(false);
  } catch {
    return "";
  }
  await pausa(150);
  await vscode.commands.executeCommand("workbench.action.terminal.selectAll");
  await vscode.commands.executeCommand("workbench.action.terminal.copySelection");
  await vscode.commands.executeCommand("workbench.action.terminal.clearSelection");
  return vscode.env.clipboard.readText();
}
// Il terminale come l'ha creato l'estensione; il titolo che si vede (t.name) si registra a parte.
const programmaC = () => vscode.window.terminals.filter((t) => t.creationOptions?.name === NOME && t.exitStatus === undefined).at(-1);
const titoli = () => vscode.window.terminals.map((t) => t.name);
// Il terminale del programma del passo passo con lldb: «Programma C» (lo apre l'estensione quando il debugger chiede di lanciare
// il programma), su Linux «Passo passo».
const delPassoPasso = (t) => (process.platform === "linux" ? t.creationOptions?.name === "Passo passo" : t.creationOptions?.name === NOME);

async function apri(...parti) {
  const doc = await vscode.workspace.openTextDocument(join(CRUN_CARTELLA, ...parti));
  return vscode.window.showTextDocument(doc, { preview: false });
}

// Il debugger: gli eventi «stopped» e la fine delle sessioni.
const eventi = [];
// I messaggi del debugger (risposte fallite, uscite che non sono del programma) si registrano per capire un rosso.
const messaggi = [];
vscode.debug.registerDebugAdapterTrackerFactory("*", {
  createDebugAdapterTracker: () => ({
    onDidSendMessage: (m) => {
      if (m.type === "event") eventi.push({ evento: m.event, corpo: m.body });
      if (m.type === "response" && m.success === false) messaggi.push(`risposta fallita a ${m.command}: ${m.message ?? ""} ${JSON.stringify(m.body ?? {}).slice(0, 300)}`);
      // Anche stdout: se il programma scrive nella console di debug invece che nel terminale, lo si vede qui.
      if (m.type === "event" && m.event === "output" && m.body?.category !== "telemetry") messaggi.push(`${m.body?.category}: ${String(m.body?.output).slice(0, 300)}`);
      if (m.type === "request") messaggi.push(`richiesta al editor: ${m.command}`);
    },
    onError: (e) => messaggi.push(`errore: ${String(e)}`),
    onExit: (codice, segnale) => messaggi.push(`il debugger è uscito: ${codice} ${segnale ?? ""}`),
  }),
});
const aperti = [];
vscode.window.onDidOpenTerminal((t) => aperti.push(t));

async function fermoSu(sessione) {
  const ev = eventi.find((e) => e.evento === "stopped");
  const st = await sessione.customRequest("stackTrace", { threadId: ev.corpo.threadId, startFrame: 0, levels: 1 });
  const f = st.stackFrames[0];
  let n = null;
  try {
    n = (await sessione.customRequest("evaluate", { expression: "n", frameId: f.id, context: "watch" })).result;
  } catch (e) {
    n = `errore: ${e.message}`;
  }
  return { riga: f.line, file: f.source?.name, n, threadId: ev.corpo.threadId };
}

exports.run = async () => {
  const esiti = {};
  const salva = () => writeFileSync(CRUN_USCITA, JSON.stringify(esiti, null, 2));
  await vscode.workspace.getConfiguration("terminal.integrated").update("enablePersistentSessions", false, vscode.ConfigurationTarget.Global);

  // 1. Il progetto col Makefile.
  await apri("ciao", "main.c");
  esiti.terminalePrima = await testoDel(programmaC());
  await vscode.commands.executeCommand("c-run.compilaEdEsegui");
  await attendi(async () => (await testoDel(programmaC())).includes("(finito:"), 30000);
  esiti.ciao = { testo: await testoDel(programmaC()), titoli: titoli(), icona: programmaC()?.creationOptions?.iconPath?.id ?? null };
  esiti.comandiNelTitolo = (await vscode.commands.getCommands(true)).filter((c) => c.startsWith("c-run.")).sort();
  esiti.barraConUnFile = await vscode.commands.executeCommand("c-run.statoDellaBarra");
  // I comandi sopra il codice di main.c: i titoli e i comandi, come li dà il fornitore all'editor.
  const lenti = (await vscode.commands.executeCommand("vscode.executeCodeLensProvider", vscode.window.activeTextEditor.document.uri, 100)) ?? [];
  esiti.lenti = lenti.filter((l) => l.command).map((l) => ({ titolo: l.command.title, comando: l.command.command, riga: l.range.start.line + 1 }));
  salva();

  // 2. Il file da solo, con l'ingresso.
  await apri("leggi", "leggi.c");
  await vscode.commands.executeCommand("c-run.compilaEdEsegui");
  const domanda = await attendi(async () => (await testoDel(programmaC())).includes("Scrivi un numero"), 30000);
  esiti.leggi = { domandaVista: domanda, terminaleAttivo: vscode.window.activeTerminal?.creationOptions?.name, titoloAttivo: vscode.window.activeTerminal?.name };
  programmaC()?.sendText("21", true);
  await attendi(async () => (await testoDel(programmaC())).includes("(finito:"), 15000);
  esiti.leggi.testo = await testoDel(programmaC());
  salva();

  // 3. L'errore messo apposta (riga 5 senza il punto e virgola).
  const ed = await apri("errore", "errore.c");
  await vscode.commands.executeCommand("c-run.compilaEdEsegui");
  await attendi(async () => (await testoDel(programmaC())).includes("non parte"), 30000);
  const diagnostiche = vscode.languages.getDiagnostics(ed.document.uri);
  esiti.errore = {
    testo: await testoDel(programmaC()),
    problemi: diagnostiche.map((d) => ({ riga: d.range.start.line + 1, gravita: d.severity, fonte: d.source, messaggio: d.message })),
    cursore: vscode.window.activeTextEditor?.document.uri.fsPath === ed.document.uri.fsPath ? vscode.window.activeTextEditor.selection.active.line + 1 : null,
    programmaNato: existsSync(join(CRUN_CARTELLA, "errore", CRUN_PROGRAMMA_ERRORE)),
  };
  salva();

  // 4. Il passo passo con un punto di interruzione sulla riga 8 e l'ingresso nel terminale del debugger.
  const leggi = await apri("leggi", "leggi.c");
  vscode.debug.addBreakpoints([new vscode.SourceBreakpoint(new vscode.Location(leggi.document.uri, new vscode.Position(7, 0)))]);
  eventi.length = 0;
  aperti.length = 0;
  messaggi.length = 0;
  let sessione;
  const s1 = vscode.debug.onDidStartDebugSession((s) => (sessione = s));
  const fine1 = new Promise((r) => vscode.debug.onDidTerminateDebugSession(r));
  const partito = await vscode.commands.executeCommand("c-run.compilaEdEsegui");
  const t0 = Date.now();
  await attendi(() => aperti.some(delPassoPasso), 45000);
  const msAlTerminale = Date.now() - t0;
  const delDebug = aperti.find(delPassoPasso);
  esiti.passo = { partito, terminale: delDebug?.name ?? null, msAlTerminale, fermoPrima: eventi.some((e) => e.evento === "stopped") };
  // Le icone dei terminali aperti dal passo passo (dall'estensione o dal debugger): nessuna dev'essere un triangolo.
  esiti.passo.icone = aperti.map((t) => ({ nome: t.creationOptions?.name ?? t.name, icona: t.creationOptions?.iconPath?.id ?? null }));
  await pausa(1500);
  delDebug?.sendText("21", true);
  esiti.passo.fermo = await attendi(() => eventi.some((e) => e.evento === "stopped"), 20000);
  if (esiti.passo.fermo && sessione) {
    esiti.passo.barra = await vscode.commands.executeCommand("c-run.statoDellaBarra");
    // I comandi sopra il codice durante la fermata, come li dà l'estensione all'editor.
    esiti.passo.lentiFermo = ((await vscode.commands.executeCommand("vscode.executeCodeLensProvider", leggi.document.uri, 100)) ?? []).filter((l) => l.command).length;
    Object.assign(esiti.passo, await fermoSu(sessione));
    // «Esegui» chiesto durante la fermata (dal menu o dalla vista del debug): nessun avvio sopra quello fermo.
    const primaDellAvvio = aperti.length;
    await vscode.commands.executeCommand("c-run.eseguiSenzaFermarti");
    await pausa(1500);
    esiti.passo.avvioInDebug = { terminaliNuovi: aperti.length - primaDellAvvio, sessioneAttiva: vscode.debug.activeDebugSession !== undefined, terminaleVivo: delDebug?.exitStatus === undefined };
    await sessione.customRequest("continue", { threadId: esiti.passo.threadId });
  }
  esiti.passo.finito = await Promise.race([fine1.then(() => true), pausa(15000).then(() => false)]);
  // La fine scritta dal terminale arriva dopo la fine della sessione.
  await attendi(async () => (await testoDel(delDebug)).includes("(finito:"), process.platform === "linux" ? 1000 : 10000);
  esiti.passo.testo = await testoDel(delDebug);
  await apri("leggi", "leggi.c");
  await pausa(500);
  esiti.passo.barraDopo = await vscode.commands.executeCommand("c-run.statoDellaBarra");
  esiti.passo.lentiDopo = ((await vscode.commands.executeCommand("vscode.executeCodeLensProvider", leggi.document.uri, 100)) ?? []).filter((l) => l.command).length;
  esiti.passo.messaggi = [...messaggi];
  s1.dispose();
  salva();

  // 5. F5 senza punti di interruzione: nessun debugger, il programma nel terminale «Programma C». Poi Ctrl+F5 col punto di interruzione
  // sulla riga 8: nessun debugger, e il programma non si ferma.
  vscode.debug.removeBreakpoints(vscode.debug.breakpoints);
  await apri("leggi", "leggi.c");
  sessione = undefined;
  const s2 = vscode.debug.onDidStartDebugSession((s) => (sessione = s));
  await vscode.commands.executeCommand("c-run.compilaEdEsegui");
  await attendi(async () => (await testoDel(programmaC())).includes("Scrivi un numero"), 30000);
  programmaC()?.sendText("21", true);
  await attendi(async () => (await testoDel(programmaC())).includes("(finito:"), 15000);
  esiti.inizio = { sessione: sessione !== undefined, testo: await testoDel(programmaC()) };
  salva();
  const leggi5 = await apri("leggi", "leggi.c");
  vscode.debug.addBreakpoints([new vscode.SourceBreakpoint(new vscode.Location(leggi5.document.uri, new vscode.Position(7, 0)))]);
  eventi.length = 0;
  sessione = undefined;
  await vscode.commands.executeCommand("c-run.eseguiSenzaFermarti");
  await attendi(async () => (await testoDel(programmaC())).includes("Scrivi un numero"), 30000);
  programmaC()?.sendText("21", true);
  await attendi(async () => (await testoDel(programmaC())).includes("(finito:"), 15000);
  esiti.senzaFermarti = { sessione: sessione !== undefined, fermo: eventi.some((e) => e.evento === "stopped"), testo: await testoDel(programmaC()) };
  // Il menu «Esegui → Esegui senza debug» con la configurazione di tipo c-run, col punto di interruzione: nessuna sessione del
  // debugger, il programma nel terminale «Programma C», non si ferma.
  eventi.length = 0;
  sessione = undefined;
  const avvioDalMenu = await vscode.debug.startDebugging(undefined, { type: "c-run", request: "launch", name: "Programma C" }, { noDebug: true });
  await attendi(async () => (await testoDel(programmaC())).split("Eseguo").length > 1 && (await testoDel(programmaC())).includes("Scrivi un numero"), 30000);
  programmaC()?.sendText("21", true);
  await attendi(async () => (await testoDel(programmaC())).includes("(finito:"), 15000);
  esiti.dalMenu = { avvioDellEditor: avvioDalMenu, sessione: sessione !== undefined && sessione.type !== "c-run", fermo: eventi.some((e) => e.evento === "stopped"), testo: await testoDel(programmaC()) };
  vscode.debug.removeBreakpoints(vscode.debug.breakpoints);
  if (vscode.debug.activeDebugSession) await vscode.debug.stopDebugging();
  s2.dispose();
  await pausa(1000);
  salva();

  // 6. Di nuovo il passo passo col punto di interruzione: l'editor riusa il terminale del debugger, che non si apre di nuovo. Il
  // cursore deve andare lì: si «digita» con il comando dell'editor, che scrive nel file solo se il fuoco è nel file. Prima, il
  // controllo: col fuoco nel file la stessa digitazione lo sporca (e si annulla).
  const ed6 = await apri("leggi", "leggi.c");
  await vscode.window.showTextDocument(ed6.document, { preview: false });
  await vscode.commands.executeCommand("type", { text: "x" });
  const controllo = ed6.document.isDirty;
  if (controllo) await vscode.commands.executeCommand("workbench.action.files.revert");
  vscode.debug.addBreakpoints([new vscode.SourceBreakpoint(new vscode.Location(ed6.document.uri, new vscode.Position(7, 0)))]);
  eventi.length = 0;
  aperti.length = 0;
  sessione = undefined;
  const s3 = vscode.debug.onDidStartDebugSession((s) => (sessione = s));
  await vscode.commands.executeCommand("c-run.compilaEdEsegui");
  await attendi(() => eventi.some((e) => e.evento === "process"), 45000);
  await pausa(2000);
  await vscode.commands.executeCommand("type", { text: "x" });
  await pausa(300);
  const sporco = ed6.document.isDirty;
  if (sporco) await vscode.commands.executeCommand("workbench.action.files.revert");
  // Il terminale del programma: quello nuovo se si è aperto, se no l'ultimo del passo passo ancora aperto.
  const delDebug6 = aperti.find(delPassoPasso) ?? vscode.window.terminals.filter((t) => delPassoPasso(t) && t.exitStatus === undefined).at(-1);
  esiti.riuso = { controllo, sporco, nuovoTerminale: aperti.length > 0 };
  delDebug6?.sendText("21", true);
  esiti.riuso.fermo = await attendi(() => eventi.some((e) => e.evento === "stopped"), 20000);
  if (esiti.riuso.fermo && sessione) Object.assign(esiti.riuso, await fermoSu(sessione));
  if (vscode.debug.activeDebugSession) await vscode.debug.stopDebugging();
  vscode.debug.removeBreakpoints(vscode.debug.breakpoints);
  s3.dispose();
  await pausa(1000);
  salva();

  // 7. Trenta avvisi del compilatore: le loro righe non stanno sulla riga di comando di cmd, e il programma deve partire.
  await apri("avvisi", "avvisi.c");
  await vscode.commands.executeCommand("c-run.compilaEdEsegui");
  await attendi(async () => (await testoDel(programmaC())).includes("(finito:"), 30000);
  esiti.avvisi = { testo: await testoDel(programmaC()) };
  salva();

  // 8. Un programma di due file: utils.c cambiato e non salvato, «Esegui» da main.c. Il programma deve fare ciò che si legge
  // nell'editor (7 per 3 al posto di 7 per 2). Poi due clic insieme su «Esegui»: un terminale solo.
  const utils = await apri("due", "utils.c");
  const riga8 = utils.document.getText().split("\n").findIndex((r) => r.includes("* 2"));
  const colonna8 = utils.document.lineAt(riga8).text.indexOf("* 2") + 2;
  await utils.edit((b) => b.replace(new vscode.Range(riga8, colonna8, riga8, colonna8 + 1), "3"));
  const sporcoPrima = utils.document.isDirty;
  await apri("due", "main.c");
  await vscode.commands.executeCommand("c-run.eseguiSenzaFermarti");
  await attendi(async () => (await testoDel(programmaC())).includes("(finito:"), 30000);
  esiti.dueFile = { sporcoPrima, sporcoDopo: utils.document.isDirty, testo: await testoDel(programmaC()) };
  await apri("due", "main.c");
  aperti.length = 0;
  await Promise.all([vscode.commands.executeCommand("c-run.eseguiSenzaFermarti"), vscode.commands.executeCommand("c-run.eseguiSenzaFermarti")]);
  await attendi(async () => (await testoDel(programmaC())).includes("(finito:"), 30000);
  esiti.dueClic = { terminali: aperti.length, testo: await testoDel(programmaC()) };
  salva();

  // 9. Un documento C senza nome (non sul disco): i comandi della barra non ci sono.
  await vscode.commands.executeCommand("workbench.action.closeAllEditors");
  await vscode.window.showTextDocument(await vscode.workspace.openTextDocument({ language: "c", content: "int main(void) { return 0; }\n" }));
  await pausa(500);
  esiti.senzaNome = { schema: vscode.window.activeTextEditor?.document.uri.scheme, barra: await vscode.commands.executeCommand("c-run.statoDellaBarra") };
  // Chiuso senza salvare: un documento senza nome modificato fermerebbe la chiusura dell'editor con una domanda.
  await vscode.commands.executeCommand("workbench.action.revertAndCloseActiveEditor");
  salva();

  // 10. Un file C aperto accanto a una pagina che non è un file di testo, con la pagina davanti: le voci della barra nominano
  // il file C. Il controllo: chiuso il file C, con la sola pagina, le voci non ci sono.
  await vscode.commands.executeCommand("workbench.action.closeAllEditors");
  const ed9 = await apri("ciao", "main.c");
  const pagina = vscode.window.createWebviewPanel("c-run-prova", "Una pagina", { viewColumn: vscode.ViewColumn.Beside, preserveFocus: false }, {});
  pagina.webview.html = "<p>Una pagina</p>";
  // La premessa: la pagina davanti e nessun editor di testo attivo. Su macOS la sola apertura lascia il fuoco al file C
  // (misurato nelle Actions): si porta davanti la pagina e il suo gruppo, finché la premessa si realizza o scade il tempo.
  let tentativi = 0;
  const premessa = await attendi(async () => {
    if (vscode.window.activeTextEditor === undefined && pagina.active) return true;
    tentativi++;
    pagina.reveal(pagina.viewColumn, false);
    await pausa(300);
    if (vscode.window.activeTextEditor !== undefined) await vscode.commands.executeCommand("workbench.action.focusSecondEditorGroup");
    return false;
  }, 15000);
  await pausa(500);
  esiti.pagina = { premessa: premessa && vscode.window.activeTextEditor === undefined, tentativi, paginaAttiva: pagina.active, attivoUnTesto: vscode.window.activeTextEditor !== undefined, visibili: vscode.window.visibleTextEditors.map((e) => e.document.uri.scheme), barra: await vscode.commands.executeCommand("c-run.statoDellaBarra") };
  const scheda = vscode.window.tabGroups.all.flatMap((g) => g.tabs).find((t) => t.input instanceof vscode.TabInputText && t.input.uri.fsPath === ed9.document.uri.fsPath);
  if (scheda !== undefined) await vscode.window.tabGroups.close(scheda);
  await pausa(500);
  esiti.pagina.soloLaPagina = { visibili: vscode.window.visibleTextEditors.length, barra: await vscode.commands.executeCommand("c-run.statoDellaBarra") };
  pagina.dispose();
  // La versione di VSCodium è quella del suo package.json (vscode.version è la versione di Code da cui viene, più corta).
  esiti.versione = JSON.parse(readFileSync(join(vscode.env.appRoot, "package.json"), "utf8")).version;
  salva();
};
