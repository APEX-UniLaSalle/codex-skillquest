/* Mode arène du Codex — côté navigateur.

   Une arène : un groupe fait le même exercice, avec un chrono commun. Chacun soumet sa
   solution, une fois ; le classement montre ceux qui ont réussi, le lanceur
   voit toutes les solutions, et chacun voit celles des autres après la sienne.
   Le serveur est serveur/api/codex/arene.py sur le serveur UniLaSalle, ou
   netlify/functions/session.mjs sur Netlify, joint sur /api/session : c'est lui
   qui tient l'horloge et les soumissions.

   Arène simplifiée, demande de Julien du 12 décembre 2026 : un seul mode,
   l'entraînement, sans plein écran, note, médaille, adresse ni fichier d'import.
   Le lanceur choisit le niveau à la création ; un exercice de ce niveau est tiré
   au hasard. À la fin de chaque manche, le podium propose de garder le niveau ou
   d'en choisir un autre ; un exercice déjà joué dans la partie ne revient pas.
   Le niveau de la manche reste affiché aux participants.

   Ce fichier ne connaît pas la page qui l'accueille. Chaque page l'appelle
   avec quatre accroches :
     Session.init({          // et un bouton par exercice qui appelle Session.lancer()
       page:    'python',                               // python, r ou sql
       courant: () => ({niveau, exo, titre, duree}) ou null,   // l'exercice ouvert
       ouvrir:  async (niveau, exo) => {...},           // ouvre l'exercice de la session
       tester:  async () => ({ok, total, source}),      // joue tous les tests sur le code en cours
       pret:    () => true,                              // facultatif : le moteur est chargé
       catalogue: async () => [{ cle, niveau, libelle, tous, exercices: [{ exo, titre, theme, duree, points, notions }] }],
                                                          // les niveaux (chapitres pour R) et leurs exercices : le lanceur
                                                          // choisit un niveau, l'exercice y est tiré au hasard (12 décembre 2026)
   ouvrir() reçoit depart vrai au départ d'une manche et pour qui arrive en cours de
   manche : l'éditeur repart de l'amorce. À la reprise après rechargement, le code
   en cours reste.
       deverrouiller: () => {...},                       // facultatif : réaffiche indices et solutions, code en place
     });
   Pendant le verrou, la classe arene-verrou est posée sur body : la page marque
   arene-cache ce qui doit disparaître (liste, filtres, retour) et arene-fige ce qui
   doit rester visible sans répondre (lien vers l'accueil).
   Elle demande Session.verrouille() avant d'afficher un indice ou une solution :
   vrai pendant l'arène, jusqu'à sa fin, sauf pour le lanceur qui a gardé l'accès.
   ouvrir() reçoit un troisième argument, depart : vrai au départ de l'arène,
   pour repartir de l'amorce de l'exercice ; faux à la reprise après rechargement.

   Ce que le navigateur retient : sessionStorage garde le code, le nom, le
   jeton et, pour le lanceur, sa clé. Un rechargement de la page reprend la
   session ; fermer l'onglet l'oublie ; « Quitter » retire de la session.

   Registre : c'est de l'entraînement. Les tests sont joués par le navigateur,
   le serveur ne les rejoue pas ; seul le temps est mesuré chez lui. L'évaluation
   du Codex est ailleurs : evaluation.js. */

window.Session = (() => {
  const API = '/api/session';
  const CLE = 'codex_arene';
  const H = {};                 // accroches de la page
  let S = null;                 // {code, nom, jeton, cle, indices, groupe} — la session suivie ; groupe : le niveau choisi par le lanceur
  let vue = null;               // dernière vue serveur
  let decalage = 0;             // horloge serveur − horloge locale
  let minuterie = null, horloge = null;
  let maSoumission = null;      // la réponse du serveur à ma soumission de la manche en cours
  let avis = '';                // message qui reste affiché dans la barre malgré les rendus
  let verrouPrec = false;
  let manchePrec = null;        // pour remettre à zéro ce qui dépend de la manche
  let mancheSol = null;         // manche affichée dans les solutions du lanceur ; null : la manche en cours

  const $ = s => document.querySelector(s);
  const esc = s => String(s).replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
  const mmss = ms => { const t = Math.max(0, Math.round(ms / 1000));
    return String(Math.floor(t / 60)).padStart(2, '0') + ':' + String(t % 60).padStart(2, '0'); };
  const maintenant = () => Date.now() + decalage;
  const meme = (a, b) => a && b && a.localeCompare(b, 'fr', { sensitivity: 'base' }) === 0;
  const moiSoumis = () => !!(S && S.nom && vue && vue.soumis.some(n => meme(n, S.nom)));
  const enEpreuve = e => e === 'en_cours' || e === 'pause';

  const lireStock = () => { try { return JSON.parse(sessionStorage.getItem(CLE)) || null; } catch { return null; } };
  const stocker = () => { try { S ? sessionStorage.setItem(CLE, JSON.stringify(S)) : sessionStorage.removeItem(CLE); } catch {} };

  async function appel(methode, corps) {
    const url = methode === 'GET'
      ? `${API}?code=${encodeURIComponent(S.code)}${S.cle ? '&cle=' + encodeURIComponent(S.cle) : ''}`
        + (S.nom && S.jeton ? `&nom=${encodeURIComponent(S.nom)}&jeton=${encodeURIComponent(S.jeton)}` : '')
      : API;
    const rep = await fetch(url, {
      method: methode, cache: 'no-store',
      headers: methode === 'GET' ? {} : { 'content-type': 'application/json' },
      body: methode === 'GET' ? undefined : JSON.stringify(corps),
    });
    let d = {};
    try { d = await rep.json(); } catch {}
    if (!rep.ok) throw new Error(d.erreur || `Erreur ${rep.status}`);
    if (d.maintenant) decalage = d.maintenant - Date.now();
    if (d.session) vue = d.session;
    return d;
  }

  /* ───── style et gabarits ───── */
  const STYLE = `
  #sessBar{background:var(--panel2);border-bottom:1px solid var(--line);padding:9px 18px;
    display:none;gap:12px 22px;align-items:center;flex-wrap:wrap;font-size:15px;position:sticky;top:0;z-index:19}
  #sessBar.on{display:flex}
  #sessBar .code{font-size:24px;font-weight:700;letter-spacing:3px;color:var(--accent);font-family:ui-monospace,Menlo,monospace}
  #sessBar .chrono{font-size:27.5px;font-weight:700;font-variant-numeric:tabular-nums;font-family:ui-monospace,Menlo,monospace;min-width:84px}
  #sessBar .chrono.fin{color:var(--ko)}
  #sessBar .titre{color:var(--muted)}
  #sessBar .titre b{color:var(--ink);font-weight:600}
  #sessBar .moi{padding:3px 10px;border-radius:14px;background:var(--code);font-weight:600}
  #sessBar .moi.ok{background:var(--ok-soft);color:var(--ok)}
  #sessBar .moi.ko{background:var(--ko-soft);color:var(--ko)}
  #sessBar .liste{display:flex;gap:6px 10px;flex-wrap:wrap;align-items:center}
  #sessBar .liste span{background:var(--code);border-radius:4px;padding:2px 8px;font-variant-numeric:tabular-nums}
  #sessBar .liste span.ok{background:var(--ok-soft);color:var(--ok)}
  #sessBar .liste span.soumis{opacity:.6}
  #sessBar .liste em{color:var(--muted);font-style:normal}
  #sessBar .actions{margin-left:auto;display:flex;gap:8px;align-items:center;flex-wrap:wrap}
  #sessBar .msg{color:var(--muted);font-size:14px}
  #sessBtn{font-size:14px;padding:5px 11px}
  body.arene-verrou .arene-cache{display:none !important}
  body.arene-verrou .arene-fige{pointer-events:none;opacity:.45}
  #sessGrand2{position:fixed;inset:0;z-index:40;background:var(--bg);display:none;flex-direction:column;
    align-items:center;justify-content:center;gap:4vh;padding:4vh 6vw;text-align:center}
  #sessGrand2.on{display:flex}
  #sessGrand2 .g-titre{font-size:clamp(18px,3vw,34px);color:var(--muted)}
  #sessGrand2 .g-titre b{color:var(--ink);font-weight:650}
  #sessGrand2 .g-code{font-size:clamp(72px,22vw,300px);line-height:1;font-weight:800;letter-spacing:.12em;
    color:var(--accent);font-family:ui-monospace,Menlo,monospace}
  #sessGrand2 .g-lien{font-size:clamp(16px,2.6vw,30px);color:var(--ink)}
  #sessGrand2 .g-parts{display:flex;flex-wrap:wrap;gap:8px 12px;justify-content:center;max-width:90vw;font-size:clamp(14px,2vw,22px)}
  #sessGrand2 .g-parts em{width:100%;color:var(--muted);font-style:normal;font-size:.8em}
  #sessGrand2 .g-parts span{background:var(--code);border-radius:6px;padding:4px 12px}
  #sessGrand2 .g-podium{width:min(92vw,900px);max-height:62vh;overflow:auto}
  #sessGrand2 .g-podium table{width:100%;border-collapse:collapse;font-size:clamp(16px,2.4vw,28px)}
  #sessGrand2 .g-podium th,#sessGrand2 .g-podium td{text-align:left;padding:.35em .6em;border-bottom:1px solid var(--line)}
  #sessGrand2 .g-podium th{color:var(--muted);font-size:.65em;text-transform:uppercase;letter-spacing:.3px}
  #sessGrand2 .g-podium tr.ok td{color:var(--ok);font-weight:600}
  #sessGrand2 .g-podium small{font-size:.6em;color:var(--muted);font-weight:400}
  #sessGrand2 .g-suite{font-size:clamp(14px,1.8vw,20px);color:var(--muted);margin:.8em 0 0}
  #sessGrand2 .g-actions{display:flex;gap:12px;flex-wrap:wrap;justify-content:center}
  #sessGrand2 .g-suivante{display:flex;flex-wrap:wrap;gap:10px 12px;align-items:center;justify-content:center;
    font-size:clamp(14px,1.8vw,20px);background:var(--panel2);border:1px solid var(--line);border-radius:8px;padding:12px 16px;max-width:min(92vw,900px)}
  #sessGrand2 .g-suivante:empty{display:none}
  #sessGrand2 .g-suivante label{font-weight:600}
  #sessGrand2 .g-suivante select,#sessGrand2 .g-suivante input{font:inherit;padding:6px 8px;border:1px solid var(--line);border-radius:5px;background:var(--bg);color:var(--ink);max-width:100%}
  #sessGrand2 .g-suivante input{width:4.5em}
  #sessGrand2 .g-suivante button{font-size:inherit;padding:8px 18px}
  #sessGrand2 .g-suivante .g-etat{width:100%;color:var(--ko);font-size:.8em}
  #sessGrand2 .g-suivante .g-etat:empty{display:none}

  #sessFin .bilan{font-size:17px;line-height:1.6}
  #sessFin .bilan b{font-weight:650}
  #sessFin .bilan .ok{color:var(--ok)} #sessFin .bilan .ko{color:var(--ko)}
  #sessGrand2 .g-actions button{font-size:clamp(15px,1.8vw,20px);padding:10px 22px}
  dialog.sessDlg{border:1px solid var(--line);border-radius:6px;padding:0;max-width:460px;
    width:calc(100% - 32px);background:var(--panel);color:var(--ink);font:inherit}
  dialog.sessDlg::backdrop{background:rgba(60,56,54,.45)}
  dialog.sessDlg h3{margin:0;padding:13px 18px;border-bottom:1px solid var(--line);font-size:17px;color:var(--accent)}
  dialog.sessDlg .corps{padding:14px 18px}
  dialog.sessDlg label{display:block;font-size:14.5px;font-weight:600;margin:10px 0 5px}
  dialog.sessDlg label:first-child{margin-top:0}
  dialog.sessDlg input{width:100%;padding:8px 10px;border:1px solid var(--line);border-radius:5px;font:inherit;background:var(--bg);color:var(--ink)}
  dialog.sessDlg input.code{font-family:ui-monospace,Menlo,monospace;font-size:22px;letter-spacing:4px;text-transform:uppercase;text-align:center}
  dialog.sessDlg .deux{display:flex;gap:10px}
  dialog.sessDlg .deux>div{flex:1}
  dialog.sessDlg .aide{margin:6px 0 0;font-size:14px;color:var(--muted)}
  dialog.sessDlg .bascule{margin:0 0 12px;font-size:14.5px;color:var(--muted)}
  dialog.sessDlg .bascule a{color:var(--link-txt)}
  dialog.sessDlg .aide-arene{margin-left:auto;font-size:14px;color:var(--link-txt);white-space:nowrap}
  dialog.sessDlg .pied{padding:12px 18px;border-top:1px solid var(--line);display:flex;gap:8px;align-items:center}
  dialog.sessDlg .etat{font-size:14px;color:var(--ko);margin-left:auto}
  dialog.sessDlg .sess-exo{background:var(--code);border-radius:5px;padding:8px 10px;font-size:14.5px}
  dialog.sessDlg .sess-exo b{font-weight:600}
  dialog.sessDlg input[type=checkbox]{accent-color:var(--accent)}
  dialog.sessDlg select{width:100%;padding:8px 10px;border:1px solid var(--line);border-radius:5px;font:inherit;background:var(--bg);color:var(--ink)}
  dialog.sessDlg .sess-liste{max-height:220px;overflow:auto;border:1px solid var(--line);border-radius:5px;padding:4px 8px;margin-top:6px;font-size:14px}
  dialog.sessDlg .sess-liste label{display:flex;gap:8px;align-items:center;font-weight:400;margin:0;padding:3px 0}
  dialog.sessDlg .sess-liste input{width:auto;margin:0}
  dialog.sessDlg .sess-liste .th{color:var(--muted);font-size:12.5px;margin-left:auto;white-space:nowrap}
  dialog.sessDlg .sess-nb{width:64px!important;display:inline-block;margin:0 6px}
  dialog#sessSol{max-width:960px}
  #sessSol .corps{max-height:70vh;overflow:auto}
  #sessSol table{width:100%;border-collapse:collapse;font-size:14.5px}
  #sessSol th,#sessSol td{text-align:left;padding:6px 8px;border-bottom:1px solid var(--line);vertical-align:top}
  #sessSol th{color:var(--muted);font-weight:600;font-size:13.5px;text-transform:uppercase;letter-spacing:.3px}
  #sessSol td.etat.ok{color:var(--ok);font-weight:600}
  #sessSol td.etat.ko{color:var(--ko)}
  #sessSol pre{margin:0;font:14px/1.45 ui-monospace,Menlo,monospace;white-space:pre-wrap;word-break:break-word;
    background:var(--bg);border-radius:4px;padding:6px 8px;max-height:260px;overflow:auto}
  #sessSol .vide{color:var(--muted)}`;

  const BARRE = `<div id="sessBar">
    <span class="code" id="sessCode"></span>
    <span class="chrono" id="sessChrono">--:--</span>
    <span class="titre" id="sessTitre"></span>
    <span id="sessMoi"></span>
    <span class="liste" id="sessListe"></span>
    <span class="actions">
      <span class="msg" id="sessMsg" aria-live="polite"></span>
      <button class="primary" id="sessSoumettre" style="display:none">✔ Soumettre ma solution</button>
      <button id="sessVoir" style="display:none">📋 Solutions</button>
      <button id="sessGrand" style="display:none" title="Le code en grand, pour le vidéoprojecteur">🖥 Code en grand</button>
      <button id="sessLien" title="Copier le lien de l'arène">🔗 Copier le lien</button>
      <button class="primary" id="sessGo" style="display:none">▶ Démarrer</button>
      <button id="sessPause" style="display:none" title="Arrêter le chrono pour tout le monde">⏸ Pause</button>
      <button class="primary" id="sessReprendre" style="display:none" title="Le chrono repart, la fin recule d'autant">▶ Reprendre</button>
      <button id="sessPlus1" style="display:none" title="Prolonger le chrono d'une minute">+1 min</button>
      <button id="sessPlus2" style="display:none" title="Prolonger le chrono de deux minutes">+2 min</button>
      <button id="sessPodium" style="display:none" title="Le classement en grand, pour le vidéoprojecteur">🏆 Podium</button>
      <button id="sessRelance" style="display:none" title="Manche suivante : garder le niveau ou en choisir un autre">⚔️ Nouvelle manche</button>
      <button id="sessQuit">Quitter l'arène</button>
    </span>
  </div>`;

  const DLG = `<dialog class="sessDlg" id="sessDlg">
    <h3 id="sessDlgTitre">Mode arène</h3>
    <div class="corps" id="sessPanJ">
      <label for="sessInCode">Code de l'arène</label>
      <input class="code" id="sessInCode" maxlength="6" autocomplete="off" spellcheck="false" placeholder="ABC234">
      <div><label for="sessInPrenom">Pseudo</label><input id="sessInPrenom" maxlength="24" autocomplete="nickname" placeholder="affiché au classement"></div>
      <p class="aide">Le pseudo s'affiche au classement. L'arène s'efface au bout de 24 heures.</p>
    </div>
    <div class="corps" id="sessPanL" style="display:none">
      <p class="bascule" id="sessVersJ"><a href="#" id="sessVersJLien">← Rejoindre une arène avec un code</a></p>
      <div class="sess-exo" id="sessExo"></div>
      <div id="sessChoix">
        <label for="sessCGroupe" id="sessCGroupeLbl">Niveau</label>
        <select id="sessCGroupe"></select>
        <p class="aide" id="sessCAide">Un exercice de ce niveau est tiré au hasard, avec une notion nouvelle au plus par rapport aux niveaux précédents et aux manches jouées. Après chaque manche, vous gardez le niveau ou vous en choisissez un autre ; un exercice déjà joué dans la partie ne revient pas.</p>
      </div>
      <label for="sessInDuree">Durée de la manche, en minutes <span style="font-weight:400;color:var(--muted)">préremplie avec la durée conseillée du niveau</span></label>
      <input id="sessInDuree" type="number" min="1" max="180" step="1">
      <div id="sessLanceur">
        <div><label for="sessInPrenomL">Pseudo</label><input id="sessInPrenomL" maxlength="24" autocomplete="nickname"></div>
        <label style="font-weight:400;margin-top:8px"><input type="checkbox" id="sessInJoue" checked style="width:auto;margin-right:6px">Je participe aussi</label>
        <label style="font-weight:400;margin-top:4px"><input type="checkbox" id="sessInIndices" checked style="width:auto;margin-right:6px">Je garde l'accès aux indices et aux solutions</label>
        <p class="aide">Ceux qui rejoignent n'ont ni indice ni solution pendant la manche et ne peuvent pas parcourir le Codex. Après leur soumission, ils retrouvent indices et solution, et voient les solutions des autres.</p>
        <p class="aide">Vous recevez un code à afficher au groupe. Le chrono démarre quand vous le décidez, après un compte à rebours de 10 secondes. Vous verrez qui a rejoint, puis les solutions soumises.</p>
      </div>
    </div>
    <div class="pied">
      <button class="primary" id="sessOk">Rejoindre</button>
      <button id="sessCreer" title="Choisir un niveau et des exercices, puis ouvrir une arène">⚔️ Créer une arène</button>
      <button id="sessAnnul">Annuler</button>
      <span class="etat" id="sessEtat" aria-live="polite"></span>
      <a class="aide-arene" href="arene.html" target="_blank" rel="noopener">Comment fonctionne l'arène ?</a>
    </div>
  </dialog>
  <dialog class="sessDlg" id="sessSol">
    <h3 id="sessSolTitre">Solutions soumises</h3>
    <div class="corps" id="sessSolCorps"></div>
    <div class="pied"><button id="sessSolFermer">Fermer</button>
      <button id="sessExpMd" title="Toutes les manches, un fichier lisible">⤓ Markdown</button>
      <button id="sessExpJson" title="Toutes les manches, données brutes">⤓ JSON</button>
      <span class="msg" id="sessSolMsg" style="margin-left:auto;font-size:14px;color:var(--muted)"></span></div>
  </dialog>
  <dialog class="sessDlg" id="sessFin">
    <h3 id="sessFinTitre">Manche terminée</h3>
    <div class="corps" id="sessFinCorps"></div>
    <div class="pied"><button class="primary" id="sessFinFermer">Fermer</button></div>
  </dialog>`;

  /* ───── le code en grand, pour le vidéoprojecteur ─────
     Plein écran chez le lanceur, tant que l'arène attend. Le code, le lien,
     la liste de ceux qui ont rejoint, le bouton de départ. Se ferme au départ.
     À la fin d'une manche : le podium, et le choix du niveau de la suivante. */
  const GRAND = `<div id="sessGrand2" role="dialog" aria-label="Arène, affichage pour le vidéoprojecteur">
    <div class="g-titre" id="sessGrandTitre"></div>
    <div class="g-code" id="sessGrandCode"></div>
    <div class="g-lien" id="sessGrandLien"></div>
    <div class="g-parts" id="sessGrandParts"></div>
    <div class="g-podium" id="sessGrandPodium"></div>
    <div class="g-suivante" id="sessGrandSuite"></div>
    <div class="g-actions">
      <button class="primary" id="sessGrandGo">▶ Démarrer</button>
      <button id="sessGrandFermer">Réduire</button>
    </div>
  </div>`;

  /* Classement d'une manche : taux de réussite décroissant, puis temps croissant.
     Ceux qui n'ont rien soumis ferment la marche. */
  /* Soupçons de réponse écrite en dur, décision de Julien du 21 octobre 2026.
     Une alerte pour le lanceur, jamais une note : c'est lui qui invalide.
     Calculés dans le navigateur du participant, qui a sous la main les sorties
     attendues ; le serveur ne garde que les trois codes connus. */
  const MOTIFS = {
    sans_entree: 'ne lit pas l’entrée',
    sortie_ecrite: 'écrit en dur une sortie attendue',
    sans_table: 'n’interroge aucune table',
  };
  function litterauxDe(src, page) {
    const lits = [];
    let c = String(src || '').replace(/'''[\s\S]*?'''|"""[\s\S]*?"""|'(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*"/g,
      m => { lits.push(m.replace(/^('''|"""|'|")/, '').replace(/('''|"""|'|")$/, '')); return ' '; });
    c = page === 'sql' ? c.replace(/--[^\n]*/g, ' ').replace(/\/\*[\s\S]*?\*\//g, ' ') : c.replace(/#[^\n]*/g, ' ');
    const nums = c.match(/(?<![\w.])\d+(?:\.\d+)?(?![\w.])/g) || [];
    return { code: c, lits: [...lits, ...nums].map(x => x.trim()).filter(Boolean) };
  }
  function soupcons({ page, source, entrees = [], sorties = [], references = [] }) {
    const out = [];
    const { code, lits } = litterauxDe(source, page);
    if (page === 'python' && entrees.some(e => String(e || '').trim()) && !/\binput\s*\(|sys\.stdin/.test(code)) out.push('sans_entree');
    if (page === 'sql' && code.trim() && !/\bFROM\b/i.test(code)) out.push('sans_table');
    const refs = new Set(references.flatMap(r => litterauxDe(r, page).lits));
    const ent = new Set(entrees.flatMap(e => String(e == null ? '' : e).split(/\s+/)).filter(Boolean));
    const cibles = new Set();
    for (const x of sorties) {
      const t = String(x == null ? '' : x).trim();
      if (!t) continue;
      cibles.add(t);
      for (const k of t.split(/[\s,;|]+/)) {
        if (/^\[\d+\]$/.test(k)) continue;           // l'indice [1] d'un affichage R
        const u = k.replace(/^[\[("']+/, '').replace(/[\])"']+$/, '');
        if (u.length >= 2) cibles.add(u);
      }
    }
    if (lits.some(l => l.length >= 2 && cibles.has(l) && !refs.has(l) && !ent.has(l))) out.push('sortie_ecrite');
    return out;
  }
  const motifs = s => (s && s.suspect || []).map(k => MOTIFS[k]).filter(Boolean);
  const etiquette = s => s && s.invalide ? 'invalidée' : '';
  const boutonInvalider = (s, manche) => `<button class="mini" data-invalider="${esc(s.nom)}" data-manche="${manche}" data-valeur="${s.invalide ? '0' : '1'}" title="${s.invalide ? 'Remettre cette soumission au classement' : 'La soumission sort du classement, par exemple une réponse écrite en dur'}">${s.invalide ? 'Rétablir' : 'Invalider'}</button>`;
  const brancherInvalidation = (racine, msg, apres) => racine.querySelectorAll('button[data-invalider]').forEach(b => b.onclick = async () => {
    b.disabled = true;
    try { await appel('POST', { action: 'invalider', code: S.code, cle: S.cle, nom: b.dataset.invalider, manche: Number(b.dataset.manche), invalide: b.dataset.valeur === '1' }); }
    catch (e) { $(msg).textContent = e.message; }
    apres();
  });

  /* Classement d'une manche : taux de réussite décroissant, puis temps croissant.
     Ceux qui n'ont rien soumis ferment la marche. */
  function classement() {
    const so = vue.soumissions || [];
    const noms = [...new Set([...(vue.tousParticipants || vue.participants), ...so.map(x => x.nom)])];
    const lignes = noms.map(p => {
      const s = so.find(x => meme(x.nom, p));
      return { nom: p, s, taux: s && s.total && !s.invalide ? s.ok / s.total : 0, temps: s && s.temps != null ? s.temps : Infinity };
    });
    lignes.sort((a, b) => b.taux - a.taux || a.temps - b.temps || a.nom.localeCompare(b.nom, 'fr'));
    return lignes;
  }
  const niveauTxt = () => vue && vue.libelle ? `${H.page === 'r' ? 'chapitre' : 'niveau'} ${vue.libelle}` : '';

  function rendreGrand() {
    const g = $('#sessGrand2');
    if (!g.classList.contains('on') || !vue) return;
    const podium = vue.etat === 'fini';
    const manche = vue.manche > 1 ? ` · manche ${vue.manche}` : '';
    $('#sessGrandTitre').innerHTML = `Mode arène${manche} · <b>${esc(vue.titre || 'Exercice ' + vue.exo)}</b>${vue.libelle ? ` · ${esc(niveauTxt())}` : ''} · ${Math.round(vue.duree / 60)} min`
      + (avis && S.cle && !podium ? `<br><small style="color:var(--ko)">${esc(avis)}</small>` : '');
    for (const id of ['sessGrandCode', 'sessGrandLien', 'sessGrandParts']) $('#' + id).style.display = podium ? 'none' : '';
    $('#sessGrandPodium').style.display = podium ? '' : 'none';
    $('#sessGrandGo').style.display = S.cle && !podium ? '' : 'none';
    if (podium) {
      const l = classement();
      const reussites = l.filter(x => x.s && x.s.reussi && !x.s.invalide).length;
      $('#sessGrandPodium').innerHTML = `<table>
        <tr><th></th><th>Nom</th><th>Tests</th><th>Temps</th></tr>
        ${l.map((x, i) => `<tr class="${x.s && x.s.reussi && !x.s.invalide ? 'ok' : ''}">
          <td>${i + 1}</td><td>${esc(x.nom)}</td>
          <td>${x.s ? `${x.s.ok}/${x.s.total}` : '—'}${x.s && x.s.auto ? ' <small>remis à la fin</small>' : ''}${etiquette(x.s) ? ` <small>${etiquette(x.s)}</small>` : ''}${motifs(x.s).length ? ` <small style="color:var(--ko)">⚠ code suspect</small>` : ''}
            ${S.cle && x.s ? `<br>${boutonInvalider(x.s, vue.manche)}` : ''}</td>
          <td>${x.s && x.s.temps != null ? mmss(x.s.temps) : '—'}</td></tr>`).join('')}
      </table>
      <p class="g-suite">${l.length ? `${reussites} réussite${reussites > 1 ? 's' : ''} sur ${l.length}.` : 'Personne n’a joué cette manche.'}</p>`;
      brancherInvalidation($('#sessGrandPodium'), '#sessMsg', rendre);
      dessinerSuite();
      return;
    }
    $('#sessGrandSuite').innerHTML = ''; delete $('#sessGrandSuite').dataset.manche;
    $('#sessGrandCode').textContent = vue.code;
    $('#sessGrandLien').textContent = `${location.host}${location.pathname} → ⚔️ Arène`;
    const n = vue.participants.length;
    $('#sessGrandParts').innerHTML = (n ? `<em>${n} dans l’arène</em>` : '<em>Personne n’a encore rejoint.</em>')
      + vue.participants.map(p => `<span>${esc(p)}</span>`).join('');
  }
  function montrerGrand(oui) {
    $('#sessGrand2').classList.toggle('on', oui);
    if (oui) rendreGrand();
  }

  /* Fin de manche, chez le lanceur : le niveau de la manche suivante, le courant
     présélectionné, et sa durée. Dessiné une fois par manche : le rafraîchissement
     de la vue ne défait pas le choix en cours. */
  async function dessinerSuite() {
    const z = $('#sessGrandSuite');
    if (!S || !S.cle || !peutRelancer()) { z.innerHTML = ''; delete z.dataset.manche; return; }
    if (z.dataset.manche === String(vue.manche)) return;
    z.dataset.manche = String(vue.manche);
    if (H.catalogue) catalogue = catalogue || await H.catalogue();
    const g = groupeCourant();
    z.innerHTML = (catalogue ? `<label for="sessSuiteNiveau">${H.page === 'r' ? 'Chapitre' : 'Niveau'} de la manche suivante</label>
      <select id="sessSuiteNiveau">${optionsNiveaux(g)}</select>` : '<span>Manche suivante sur l’exercice ouvert</span>')
      + `<label for="sessSuiteDuree">Durée</label><span><input id="sessSuiteDuree" type="number" min="1" max="180" step="1" value="${Math.round(vue.duree / 60) || dureeConseillee(g)}"> min</span>
      <button class="primary" id="sessSuiteGo">⚔️ Manche suivante</button>
      <span class="g-etat" id="sessSuiteEtat" aria-live="polite"></span>`;
    const sel = $('#sessSuiteNiveau');
    if (sel) sel.onchange = () => { $('#sessSuiteDuree').value = dureeConseillee(groupeDe(sel.value)); };
    $('#sessSuiteGo').onclick = async () => {
      const b = $('#sessSuiteGo'); b.disabled = true; $('#sessSuiteEtat').textContent = '';
      try { await relancerSur(sel ? sel.value : null, Number($('#sessSuiteDuree').value)); }
      catch (e) { $('#sessSuiteEtat').textContent = e.message; b.disabled = false; }
    };
  }

  /* ───── rendu de la barre ───── */
  function rendre() {
    const bar = $('#sessBar');
    $('#sessBtn').style.display = S ? 'none' : '';
    $('#sessRelance').style.display = S && H.relanceDansBarre && peutRelancer() && (H.catalogue || H.courant()) ? '' : 'none';
    if (!S || !vue) { bar.classList.remove('on'); document.body.classList.remove('arene-verrou'); return; }
    bar.classList.add('on');
    const n = vue.participants.length, ns = vue.soumis.length;
    $('#sessCode').textContent = vue.code;
    // le niveau est montré à tous, même avant le départ ; l'exercice, au départ seulement
    $('#sessTitre').innerHTML = `<b>${esc(vue.titre || (vue.exo ? 'Exercice ' + vue.exo : 'Exercice révélé au départ'))}</b>${vue.libelle ? ` · ${esc(niveauTxt())}` : ''}${vue.manche > 1 ? ` · manche ${vue.manche}` : ''} · ${Math.round(vue.duree / 60)} min · ${n} participant${n > 1 ? 's' : ''}`
      + (vue.etat === 'attente' ? '' : ` · ${ns} soumis`);

    // moi
    const moi = S.nom ? vue.resultats.findIndex(r => meme(r.nom, S.nom)) : -1;
    $('#sessMoi').innerHTML = !S.nom ? (S.cle ? '<span class="titre">Lanceur</span>' : '')
      : moi >= 0 ? `<span class="moi ok">${esc(S.nom)} · ${moi + 1}${moi === 0 ? 'er' : 'e'} en ${mmss(vue.resultats[moi].temps)}</span>`
      : moiSoumis() && vue.etat !== 'attente' ? `<span class="moi ko">${esc(S.nom)} · soumis, non réussi</span>`
      : `<span class="moi">${esc(S.nom)}</span>`;

    // liste : les participants en attente ; ensuite le classement, puis les autres
    const li = $('#sessListe');
    if (vue.etat === 'attente') {
      li.innerHTML = vue.participants.map(p => `<span>${esc(p)}</span>`).join('') || '<em>Personne n’a encore rejoint.</em>';
    } else {
      const classes = vue.resultats.map((r, i) => `<span class="ok">${i + 1}. ${esc(r.nom)} ${mmss(r.temps)}</span>`);
      if (S.cle) {
        const reste = vue.participants.filter(p => !vue.resultats.some(r => meme(r.nom, p)));
        classes.push(...reste.map(p => `<span class="${vue.soumis.some(s => meme(s, p)) ? 'soumis' : ''}">${esc(p)}${vue.soumis.some(s => meme(s, p)) ? ' · soumis' : ''}</span>`));
      }
      li.innerHTML = classes.join('') || (vue.etat === 'fini' ? '<em>Personne n’a réussi dans le temps.</em>' : '<em>Aucune réussite pour l’instant.</em>');
    }

    if (vue.manche !== manchePrec) { maSoumission = null; manchePrec = vue.manche; }
    if (moiSoumis()) soumisDans = vue.manche; else if (maSoumission && maSoumission.auto) maSoumission = null;   // remise rouverte par une prolongation

    $('#sessGo').style.display = S.cle && vue.etat === 'attente' ? '' : 'none';
    for (const id of ['sessPlus1', 'sessPlus2']) $('#' + id).style.display = S.cle && enEpreuve(vue.etat) ? '' : 'none';
    $('#sessPause').style.display = S.cle && vue.etat === 'en_cours' ? '' : 'none';
    $('#sessReprendre').style.display = S.cle && vue.etat === 'pause' ? '' : 'none';
    $('#sessPodium').style.display = S.cle && vue.etat === 'fini' ? '' : 'none';
    $('#sessGrand').style.display = S.cle && vue.etat === 'attente' ? '' : 'none';   // le lanceur seul
    const v = verrouille();
    document.body.classList.toggle('arene-verrou', v);
    if (verrouPrec && !v && H.deverrouiller) H.deverrouiller();   // indices et solutions reviennent
    verrouPrec = v;
    if (vue.etat === 'attente' || vue.etat === 'fini') rendreGrand(); else montrerGrand(false);
    const autres = !S.cle && moiSoumis();
    $('#sessVoir').style.display = (S.cle && vue.etat !== 'attente') || autres ? '' : 'none';
    $('#sessVoir').textContent = autres ? `📋 Solutions des autres (${Math.max(0, ns - 1)})` : `📋 Solutions (${ns})`;
    $('#sessSoumettre').style.display = S.nom && vue.etat === 'en_cours' && !moiSoumis() ? '' : 'none';
    $('#sessMsg').textContent = vue.etat === 'attente'
      ? (S.cle ? 'Affichez le code au groupe, puis démarrez.' : (vue.manche > 1 ? `Manche ${vue.manche} : en attente du départ…` : 'En attente du départ…'))
      : vue.etat === 'compte_a_rebours' ? 'Départ imminent…'
      : vue.etat === 'pause' ? 'Chrono en pause.'
      : vue.etat === 'fini' ? (S.cle ? 'Manche terminée. Choisissez le niveau de la suivante.' : 'Manche terminée. Le lanceur choisit la suivante.') : '';
    if (avis) $('#sessMsg').textContent = avis;
    tic();
  }

  function tic() {
    const el = $('#sessChrono');
    if (!vue || !vue.debut) { el.textContent = mmss(vue ? vue.duree * 1000 : 0); el.classList.remove('fin'); return; }
    if (vue.pause) { el.textContent = '⏸ ' + mmss(vue.fin - vue.pause); el.classList.remove('fin'); return; }
    const t = maintenant();
    if (t < vue.debut) { el.textContent = '− ' + Math.ceil((vue.debut - t) / 1000); el.classList.remove('fin'); return; }
    if (vue.etat === 'compte_a_rebours') { vue.etat = 'en_cours'; rendre(); return; }   // sans attendre le prochain appel
    const reste = vue.fin - t;
    el.textContent = mmss(reste);
    el.classList.toggle('fin', reste <= 0);
    if (reste <= 0 && vue.etat !== 'fini') { vue.etat = 'fini'; rendre(); finDuTemps(); }
  }

  /* À la fin du temps, le code de ceux qui n'ont pas soumis part de lui-même :
     le lanceur le voit, mais il ne compte pas comme réussite. */
  async function finDuTemps() {
    // quatre secondes : une prolongation ou une pause décidée au dernier moment arrive avant la remise
    await new Promise(r => setTimeout(r, 4000));
    try { await appel('GET'); } catch {}
    if (!S || !vue) return;
    if (vue.etat === 'pause' || (vue.fin && maintenant() < vue.fin)) { rendre(); return; }   // prolongée ou en pause entre deux appels
    if (S.nom && !moiSoumis()) await soumettre(true);
    await rafraichir();
    arriveeFin();
  }

  /* Ce que chacun voit à la fin : le podium en grand chez le lanceur, avec le
     choix du niveau suivant ; un bilan personnel chez le participant. */
  let finVue = null;
  function arriveeFin() {
    if (!S || !vue || vue.etat !== 'fini' || finVue === vue.manche) return;
    finVue = vue.manche;
    if (S.cle) { montrerGrand(true); return; }
    if (!S.nom) return;
    const rang = vue.resultats.findIndex(r => meme(r.nom, S.nom));
    const m = maSoumission;
    const corps = m
      ? (m.reussi
          ? `<p class="ok"><b>Réussi</b> en ${mmss(m.temps)}${rang >= 0 ? `, ${rang + 1}${rang === 0 ? 'er' : 'e'} sur ${vue.resultats.length} réussite${vue.resultats.length > 1 ? 's' : ''}` : ''}.</p>`
          : `<p class="ko"><b>Non réussi</b> : ${m.ok} test${m.ok > 1 ? 's' : ''} sur ${m.total}${m.auto ? '. Votre code a été remis à la fin du temps' : m.temps != null ? `, soumis en ${mmss(m.temps)}` : ''}.</p>`)
      : (rang >= 0 ? `<p class="ok"><b>Réussi</b>, ${rang + 1}${rang === 0 ? 'er' : 'e'} sur ${vue.resultats.length}.</p>` : `<p>Votre solution a été remise au lanceur.</p>`);
    $('#sessFinTitre').textContent = `Manche ${vue.manche} terminée`;
    $('#sessFinCorps').innerHTML = `<div class="bilan">${corps}
      <p>Les indices, la solution et la liste des exercices sont de nouveau accessibles. « 📋 Solutions des autres » montre le code des autres participants.</p>
      <p style="color:var(--muted);font-size:14.5px">Restez dans l’arène : le lanceur choisit le niveau de la manche suivante${vue.libelle ? `, ${esc(niveauTxt())} pour celle-ci` : ''}.</p></div>`;
    const d = $('#sessFin'); if (!d.open) d.showModal();
  }

  /* ───── suivi ───── */
  let dernierEtat = null, enCoursDeRafraichissement = false, mancheVue = null, soumisDans = null;
  async function rafraichir() {
    if (!S || enCoursDeRafraichissement) return;
    enCoursDeRafraichissement = true;
    try { await rafraichirVraiment(); } finally { enCoursDeRafraichissement = false; }
  }
  async function rafraichirVraiment() {
    try {
      await appel('GET');
    } catch (e) {
      if (/inconnue|expirée/.test(e.message)) { quitter(false); return; }
      $('#sessMsg').textContent = 'Connexion perdue, nouvel essai…';
      return;
    }
    if (allerSurSaPage(vue.page)) return;
    if (vue.etat !== dernierEtat) {
      const demarre = vue.etat === 'compte_a_rebours' || enEpreuve(vue.etat);
      const arrive = dernierEtat !== 'compte_a_rebours' && !enEpreuve(dernierEtat);
      if (demarre && arrive) {
        const depart = dernierEtat === 'attente' || !!S.frais;   // arrivé en cours de manche : l'amorce aussi
        S.frais = false; stocker();
        try { await H.ouvrir(vue.niveau, vue.exo, depart); }
        catch (e) { $('#sessMsg').textContent = 'L’exercice de l’arène n’a pas pu être ouvert : ' + e.message; }
      }
      const finit = vue.etat === 'fini' && (enEpreuve(dernierEtat) || dernierEtat === 'compte_a_rebours');
      // relance avant que ce poste ait vu la fin : le code part vers la manche close
      const sautee = vue.etat === 'attente' && enEpreuve(dernierEtat) && mancheVue && vue.manche > mancheVue;
      if (sautee && S.nom && soumisDans !== mancheVue) { await soumettre(true, mancheVue); avis = `Manche ${mancheVue} terminée : votre code a été remis.`; }
      if (vue.etat === 'attente' || vue.etat === 'compte_a_rebours') { const f = $('#sessFin'); if (f.open) f.close(); }
      dernierEtat = vue.etat; mancheVue = vue.manche;
      programmer();
      rendre();
      if (finit) {
        // le serveur a annoncé la fin avant le chrono local, onglet en arrière-plan par exemple :
        // le code non soumis part quand même
        if (S.nom && !moiSoumis()) await soumettre(true);
        arriveeFin();
      }
      return;
    }
    rendre();
  }

  function programmer() {
    clearInterval(minuterie); minuterie = null;
    if (!S || !vue) return;
    const delai = vue.etat === 'attente' ? 3000 : vue.etat === 'compte_a_rebours' ? 2000
                : vue.etat === 'en_cours' ? 10000 : 5000;   // pause et fini : une reprise ou une manche peut suivre
    if (delai) minuterie = setInterval(rafraichir, delai);
  }

  function suivre(nouveau) {
    S = nouveau; stocker(); dernierEtat = null;
    clearInterval(horloge); horloge = setInterval(tic, 250);
    rafraichir();
  }

  async function quitter(prevenir = true) {
    const ancien = S; avis = '';
    clearInterval(minuterie); clearInterval(horloge); minuterie = horloge = null;
    S = null; vue = null; dernierEtat = null; stocker(); rendre();
    $('#sessGrand2').classList.remove('on');
    if (location.search.includes('arene=')) history.replaceState(null, '', location.pathname);
    if (prevenir && ancien && ancien.nom)
      fetch(API, { method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'quitter', code: ancien.code, nom: ancien.nom, jeton: ancien.jeton }) }).catch(() => {});
  }

  /* ───── soumission ───── */
  let envoi = false;
  async function soumettre(auto = false, manche = null) {
    if (!S || !S.nom || !vue || envoi) return;
    if (!manche && (!vue.debut || moiSoumis())) return;
    envoi = true;
    const b = $('#sessSoumettre'); b.disabled = true;
    try {
      const r = await H.tester();
      const d = await appel('POST', { action: 'soumettre', code: S.code, nom: S.nom, jeton: S.jeton,
        source: r.source, ok: r.ok, total: r.total, suspect: r.suspect || [], auto, manche: manche || vue.manche });
      if (!manche) maSoumission = d.soumission || null;
      $('#sessMsg').textContent = auto ? 'Temps écoulé : votre code a été remis.' : '';
    } catch (e) { $('#sessMsg').textContent = e.message; }
    finally { envoi = false; b.disabled = false; }
    rendre();
  }

  async function confirmerSoumission() {
    if (H.pret && !H.pret()) { $('#sessMsg').textContent = 'Le moteur n’est pas encore chargé : attendez quelques secondes.'; return; }
    if (!confirm('Soumettre votre solution ? C’est définitif : les tests sont joués une dernière fois et votre code est remis au lanceur.')) return;
    await soumettre(false);
  }

  /* ───── solutions : toutes pour le lanceur, celles des autres pour qui a soumis ───── */
  async function voirSolutions() {
    const d = $('#sessSol'); const corps = $('#sessSolCorps');
    corps.innerHTML = '<p class="vide">Chargement…</p>';
    if (!d.open) d.showModal();
    try { await appel('GET'); } catch (e) { corps.innerHTML = `<p class="vide">${esc(e.message)}</p>`; return; }
    rendre();
    if (!S.cle) {   // participant : les solutions des autres, sans export ni décision
      const so = (vue.solutions || []).filter(x => !meme(x.nom, S.nom));
      $('#sessSolTitre').textContent = `Solutions des autres — ${vue.titre || 'exercice ' + vue.exo}`;
      $('#sessSolMsg').textContent = ''; $('#sessExpMd').style.display = 'none'; $('#sessExpJson').style.display = 'none';
      corps.innerHTML = so.length ? `<table><tr><th>Nom</th><th>État</th><th>Temps</th><th>Code soumis</th></tr>
        ${so.map(x => `<tr><td>${esc(x.nom)}</td><td class="etat ${x.reussi ? 'ok' : 'ko'}">${x.reussi ? 'Réussi' : `${x.ok}/${x.total} tests`}</td>
          <td>${x.temps == null ? '—' : mmss(x.temps)}</td><td><pre>${esc(x.source || '(vide)')}</pre></td></tr>`).join('')}</table>`
        : '<p class="vide">Personne d’autre n’a encore soumis.</p>';
      return;
    }
    $('#sessExpMd').style.display = ''; $('#sessExpJson').style.display = '';
    const manches = vue.manches || [];
    const mv = manches.find(m => m.manche === mancheSol && m.manche !== vue.manche) || null;
    const numero = mv ? mv.manche : vue.manche;
    const so = mv ? (mv.soumissions || []) : (vue.soumissions || []);
    const lib = mv ? mv.libelle : vue.libelle;
    $('#sessSolTitre').textContent = `Solutions soumises — ${(mv ? mv.titre : vue.titre) || 'exercice ' + (mv ? mv.exo : vue.exo)}${lib ? ` · ${lib}` : ''}${manches.length > 1 ? ` · manche ${numero}` : ''}`;
    const choixManche = manches.length > 1 ? `<p class="vide" style="margin:0 0 10px">Manche : ${manches.map(m =>
      `<button class="mini" data-manche-vue="${m.manche}"${m.manche === numero ? ' disabled' : ''}>${m.manche}</button>`).join(' ')}</p>` : '';
    const brancherManches = () => corps.querySelectorAll('button[data-manche-vue]').forEach(b => b.onclick = () => { mancheSol = Number(b.dataset.mancheVue); voirSolutions(); });
    const manquent = vue.participants.filter(p => !so.some(s => meme(s.nom, p)));
    $('#sessSolMsg').textContent = `${so.length} soumise${so.length > 1 ? 's' : ''} sur ${vue.participants.length} participant${vue.participants.length > 1 ? 's' : ''}`
      + (manquent.length ? ` · sans soumission : ${manquent.join(', ')}` : '');
    const listeParts = `<p class="vide" style="margin:0 0 10px">Dans l’arène : ${vue.participants.map(p =>
      `<span style="white-space:nowrap">${esc(p)} <button class="mini" data-exclure="${esc(p)}" title="Retirer ce participant ; son pseudo ne revient plus">Exclure</button></span>`).join(' · ') || 'personne'}${(vue.exclus || []).length ? ` · exclus : ${vue.exclus.map(esc).join(', ')}` : ''}</p>`;
    const brancherExclusion = () => corps.querySelectorAll('button[data-exclure]').forEach(b => b.onclick = async () => {
      if (!confirm(`Exclure ${b.dataset.exclure} ? Définitif pour cette arène.`)) return;
      b.disabled = true;
      try { await appel('POST', { action: 'exclure', code: S.code, cle: S.cle, nom: b.dataset.exclure }); } catch (e) { $('#sessSolMsg').textContent = e.message; }
      voirSolutions();
    });
    if (!so.length) { corps.innerHTML = choixManche + listeParts + '<p class="vide">Aucune soumission pour l’instant.</p>'; brancherExclusion(); brancherManches(); return; }
    corps.innerHTML = choixManche + listeParts + `<table>
      <tr><th>Nom</th><th>État</th><th>Temps</th><th>Code soumis</th></tr>
      ${so.map(s => `<tr>
        <td>${esc(s.nom)}
          ${motifs(s).length ? `<br><small style="color:var(--ko)">⚠ code suspect : ${motifs(s).join(', ')}</small>` : ''}
          <br>${boutonInvalider(s, numero)}</td>
        <td class="etat ${s.reussi && !s.invalide ? 'ok' : 'ko'}">${s.reussi ? 'Réussi' : `${s.ok}/${s.total} tests`}${s.auto ? '<br><small>remis à la fin</small>' : ''}${etiquette(s) ? `<br><small>${etiquette(s)}</small>` : ''}</td>
        <td>${s.temps == null ? '—' : mmss(s.temps)}</td>
        <td><pre>${esc(s.source || '(vide)')}</pre></td>
      </tr>`).join('')}
    </table>`;
    brancherInvalidation(corps, '#sessSolMsg', voirSolutions);
    brancherExclusion();
    brancherManches();
  }

  /* ───── dialogue ───── */
  let onglet = 'J';
  const nomSaisi = suffixe => {
    if (connecte()) { const m = Compte.moi(); return (m.pseudo || m.nom || '').trim().slice(0, 24); }   // le pseudo du profil
    const p = $('#sessInPrenom' + suffixe).value.trim();
    if (p.length < 2) throw new Error('Un pseudo de deux caractères au moins.');
    return p;
  };
  // Sur le serveur du Codex, le pseudo vient du compte : connecté, on n'en saisit pas.
  const connecte = () => !!(window.Compte && Compte.connecte());

  function montrerOnglet(o) {
    onglet = o;
    // une seule fenêtre « Arène » : rejoindre avec un code, créer, ou lancer la manche suivante
    $('#sessDlgTitre').textContent = o === 'L' ? 'Créer une arène' : o === 'R' ? 'Nouvelle manche' : 'Rejoindre une arène';
    $('#sessCreer').style.display = o === 'J' ? '' : 'none';
    $('#sessVersJ').style.display = o === 'L' ? '' : 'none';
    $('#sessPanJ').style.display = o === 'J' ? '' : 'none'; $('#sessPanL').style.display = o === 'J' ? 'none' : '';
    $('#sessEtat').textContent = '';
    adapterCompte();
    // relance : seuls le niveau et la durée changent, le reste appartient à l'arène
    $('#sessLanceur').style.display = o === 'R' ? 'none' : '';
    $('#sessExo').style.display = o === 'R' ? '' : 'none';
    $('#sessCAide').style.display = o === 'R' ? 'none' : '';
    if (o === 'R') {
      $('#sessExo').innerHTML = `Manche ${vue.manche + (vue.debut ? 1 : 0)}. Un exercice du niveau choisi, pas encore joué dans la partie, est tiré au hasard.<br><span style="color:var(--muted)">Les participants restent dans l’arène. Le code ne change pas.</span>`;
      $('#sessOk').textContent = 'Lancer la manche'; $('#sessOk').disabled = true;
      preparerChoix().then(() => { $('#sessOk').disabled = false; });
      return;
    }
    if (o === 'L') {
      $('#sessOk').textContent = 'Ouvrir l’arène'; $('#sessOk').disabled = true;
      preparerChoix().then(() => { $('#sessOk').disabled = false; });
    } else {
      $('#sessOk').textContent = 'Rejoindre'; $('#sessOk').disabled = false;
    }
  }

  /* ───── niveau de chaque manche (12 décembre 2026) ─────
     Le lanceur choisit un niveau (un chapitre pour R) ; un exercice y est tiré au
     hasard, parmi ceux que la partie n'a pas encore joués. Le choix revient à
     chaque fin de manche, avec le niveau courant présélectionné. */
  let catalogue = null;
  const groupeDe = cle => catalogue && (catalogue.find(g => String(g.cle) === String(cle)) || catalogue[0]);
  const niveauDe = g => g.niveau !== undefined ? g.niveau : g.cle;
  // les exercices joués : manches closes et manche démarrée, vues par le lanceur
  const joues = () => new Set(((vue && vue.manches) || []).filter(m => m.debut).map(m => `${m.niveau}/${m.exo}`));
  const restants = (g, dejas) => g.exercices.filter(e => !dejas.has(`${niveauDe(g)}/${e.exo}`));
  function groupeCourant() {
    if (!catalogue) return null;
    if (S && S.groupe != null && catalogue.some(g => String(g.cle) === String(S.groupe))) return groupeDe(S.groupe);
    const c = H.courant();
    return (c && catalogue.find(g => g.exercices.some(e => String(e.exo) === String(c.exo)))) || catalogue[0];
  }
  /* Une notion nouvelle au plus d'un exercice à l'autre (demande de Julien du 12 décembre 2026).
     Notions d'un exercice : ses tags en Python et en R, ses notions clés en SQL (accroche
     catalogue). Sont « vues » les notions des niveaux précédents du catalogue (les chapitres
     précédents en R ; « Tous les chapitres » n'en a pas) et celles des exercices joués dans la
     partie. Un exercice est adapté s'il apporte au plus une notion hors de celles-là : à la
     manche 1 du premier niveau, un exercice d'une seule notion. Un niveau sans exercice adapté
     reste possible : le tirage prend alors l'exercice le plus proche, et le lanceur en est averti. */
  const notionsDe = e => new Set((e.notions || []).map(n => String(n).trim().toLowerCase()).filter(Boolean));
  function vues(g, dejas) {
    const s = new Set();
    if (!g.tous) for (const h of catalogue.slice(0, catalogue.indexOf(g))) if (!h.tous) for (const e of h.exercices) notionsDe(e).forEach(n => s.add(n));
    for (const h of catalogue) for (const e of h.exercices) if (dejas.has(`${niveauDe(h)}/${e.exo}`)) notionsDe(e).forEach(n => s.add(n));
    return s;
  }
  const nouvelles = (e, base) => [...notionsDe(e)].filter(n => !base.has(n));
  function adaptes(g, dejas) {
    const libres = restants(g, dejas), base = vues(g, dejas);
    return { libres, base, ok: libres.filter(e => nouvelles(e, base).length <= 1) };
  }
  function optionsNiveaux(choisi) {
    const dejas = joues();
    return catalogue.map(g => { const { libres, ok } = adaptes(g, dejas), n = libres.length;
      const txt = !n ? 'tous joués' : ok.length ? `${ok.length} exercice${ok.length > 1 ? 's' : ''} à une notion nouvelle au plus` : 'aucun exercice à une seule notion nouvelle : le plus proche sera tiré';
      return `<option value="${esc(String(g.cle))}"${choisi && g === choisi ? ' selected' : ''}${n ? '' : ' disabled'}>${esc(g.libelle)} · ${txt}</option>`; }).join('');
  }
  // la durée la plus fréquente du niveau
  function dureeConseillee(g) {
    if (!g) { const c = H.courant(); return (c && c.duree) || 10; }
    const n = {};
    for (const e of g.exercices) n[e.duree] = (n[e.duree] || 0) + 1;
    return Number(Object.keys(n).sort((a, b) => n[b] - n[a])[0]) || 10;
  }
  async function preparerChoix() {
    if (!H.catalogue) {   // page sans catalogue : l'exercice ouvert
      const c = H.courant();
      $('#sessChoix').style.display = 'none'; $('#sessExo').style.display = '';
      $('#sessExo').innerHTML = c ? `Exercice : <b>${esc(c.titre)}</b>` : 'Ouvrez d’abord un exercice.';
      if (c) $('#sessInDuree').value = c.duree || 10;
      return;
    }
    catalogue = catalogue || await H.catalogue();
    const sel = $('#sessCGroupe');
    $('#sessCGroupeLbl').textContent = onglet === 'R' ? (H.page === 'r' ? 'Chapitre de la manche' : 'Niveau de la manche') : (H.page === 'r' ? 'Chapitre' : 'Niveau');
    const g = groupeCourant();
    sel.innerHTML = optionsNiveaux(g);
    sel.onchange = () => { $('#sessInDuree').value = dureeConseillee(groupeDe(sel.value)); };
    $('#sessInDuree').value = onglet === 'R' && vue && vue.duree ? Math.round(vue.duree / 60) : dureeConseillee(g);
  }

  /* L'exercice de la manche : tiré au hasard dans le niveau, sans les exercices
     déjà joués ; sans catalogue, l'exercice ouvert. */
  async function tirer(cle, dejas) {
    if (!H.catalogue) {
      const c = H.courant();
      if (!c) throw new Error('Ouvrez d’abord un exercice.');
      if (dejas.has(`${c.niveau}/${c.exo}`)) throw new Error('Cet exercice a déjà été joué dans la partie : ouvrez-en un autre.');
      return { ...c, libelle: '', groupe: null };
    }
    catalogue = catalogue || await H.catalogue();
    const g = groupeDe(cle);
    const { libres, base, ok } = adaptes(g, dejas);
    if (!libres.length) throw new Error(`Tous les exercices de « ${g.libelle} » ont été joués dans la partie : choisissez un autre ${H.page === 'r' ? 'chapitre' : 'niveau'}.`);
    let tas = ok, avertir = '';
    if (!tas.length) {   // aucun exercice adapté : les plus proches, et le lanceur le sait
      const min = Math.min(...libres.map(e => nouvelles(e, base).length));
      tas = libres.filter(e => nouvelles(e, base).length === min);
      avertir = `Aucun exercice de « ${g.libelle} » n’apporte une seule notion nouvelle : exercice le plus proche, ${min} notions nouvelles.`;
    }
    // de préférence, un exercice après lequel la partie peut continuer dans le niveau
    const suite = e => { const b = new Set([...base, ...notionsDe(e)]); return libres.some(x => x !== e && nouvelles(x, b).length <= 1); };
    if (tas.some(suite)) tas = tas.filter(suite);
    const e = tas[Math.floor(Math.random() * tas.length)];
    return { niveau: niveauDe(g), libelle: g.libelle, groupe: String(g.cle), exo: e.exo, titre: e.titre, duree: e.duree, points: e.points || 0,
             nouvelles: nouvelles(e, base), avertir };
  }

  /* Manche suivante, sur le niveau choisi : depuis le podium ou depuis « Nouvelle manche ». */
  async function relancerSur(cle, min) {
    if (!(min >= 1 && min <= 180)) throw new Error('Durée entre 1 et 180 minutes.');
    // le serveur garde la manche ouverte trois secondes après la fin, pour les soumissions
    // cliquées au dernier moment : la relance attend ce délai
    const reste = vue && vue.debut && vue.fin ? vue.fin + 3500 - maintenant() : 0;
    if (reste > 0) await new Promise(r => setTimeout(r, reste));
    await appel('GET');   // les manches à jour : le tirage écarte tout ce qui a été joué
    const c = await tirer(cle, joues());
    await appel('POST', { action: 'relancer', code: S.code, cle: S.cle, niveau: c.niveau, libelle: c.libelle, exo: c.exo, titre: c.titre, duree: Math.round(min * 60), points: c.points || 0 });
    S.groupe = c.groupe; stocker();
    avis = c.avertir || '';
    finVue = null; dernierEtat = null;
    await rafraichir();
    montrerGrand(true);
  }

  /* Connecté : le champ du pseudo disparaît, il vient du profil.
     Sur le serveur sans être connecté : un mot dit que l'arène demande le compte. */
  function adapterCompte() {
    // la réponse de /api/moi peut arriver après l'ouverture de la fenêtre : on repasse alors
    if (window.Compte && !Compte.present()) Compte.qui().then(m => { if (m) adapterCompte(); });
    const surServeur = !!(window.Compte && Compte.present());
    const c = connecte();
    for (const id of ['sessInPrenom', 'sessInPrenomL']) { const el = $('#' + id); if (el) el.parentElement.style.display = c ? 'none' : ''; }
    let p = $('#sessCompteAide');
    if (!p) { p = document.createElement('p'); p.className = 'aide'; p.id = 'sessCompteAide'; $('#sessPanJ').appendChild(p); }
    const aideJ = $('#sessPanJ .aide'); if (aideJ && aideJ !== p) aideJ.style.display = c ? 'none' : '';
    if (c) { const m = Compte.moi(); p.innerHTML = `Vous jouez sous le pseudo <b>${esc(m.pseudo || m.nom)}</b>, celui de votre <a href="/compte">profil</a>. L’arène s’efface au bout de 24 heures.`; }
    else if (surServeur) p.innerHTML = 'Pour rejoindre ou lancer une arène, <a href="/auth/login?suite=' + encodeURIComponent(location.pathname) + '">connectez-vous avec le compte UniLaSalle</a>.';
    else p.textContent = '';
    p.style.display = p.textContent || p.innerHTML ? '' : 'none';
  }

  // vue publique d'une arène, sans s'y inscrire : sa page
  async function lireArene(code) {
    try {
      const rep = await fetch(`${API}?code=${code}`, { cache: 'no-store' });
      const d = await rep.json();
      return rep.ok && d.session ? d.session : null;
    } catch { return null; }
  }
  /* Une arène appartient à une page : Python, SQL ou R. Qui la rejoint depuis une
     autre page y est conduit ; l'arène suit par sessionStorage. */
  function allerSurSaPage(page) {
    if (!page || page === H.page) return false;
    S.versPage = true; stocker();
    location.replace(page + '.html');
    return true;
  }

  function ouvrirDialogue(codePrerempli, mode = 'J') {
    if (mode === 'R') { if (!peutRelancer() || !(H.catalogue || H.courant())) return; }
    else if (S) { $('#sessBar').scrollIntoView({ behavior: 'smooth' }); return; }
    if (mode === 'L' && !H.catalogue && !H.courant()) return;
    if (codePrerempli) $('#sessInCode').value = codePrerempli;
    montrerOnglet(mode);
    const d = $('#sessDlg'); if (!d.open) d.showModal();
    (codePrerempli ? $('#sessInPrenom') : mode === 'J' ? $('#sessInCode') : $('#sessCGroupe').offsetParent ? $('#sessCGroupe') : $('#sessInDuree')).focus();
  }
  const lancer = () => ouvrirDialogue(null, 'L');

  async function valider() {
    const etat = $('#sessEtat'); etat.textContent = '';
    const ok = $('#sessOk'); ok.disabled = true;
    try {
      if (onglet === 'R') {
        await relancerSur($('#sessCGroupe').value, Number($('#sessInDuree').value));
        $('#sessDlg').close();
        ok.disabled = false;
        return;
      }
      if (onglet === 'J') {
        const code = $('#sessInCode').value.trim().toUpperCase();
        if (!/^[A-HJ-NP-Z2-9]{6}$/.test(code)) throw new Error('Le code fait six lettres ou chiffres, sans O ni I.');
        const nom = nomSaisi('');
        S = { code };   // appel() lit S.code
        const d = await appel('POST', { action: 'rejoindre', code, nom });
        $('#sessDlg').close();
        const arene = await lireArene(code);
        if (arene && arene.page !== H.page) {
          S = { code, nom: d.nom || nom, jeton: d.jeton, frais: true };
          allerSurSaPage(arene.page); return;
        }
        suivre({ code, nom: d.nom || nom, jeton: d.jeton, frais: true });   // le serveur rend le pseudo connu
      } else {
        const min = Number($('#sessInDuree').value);
        if (!(min >= 1 && min <= 180)) throw new Error('Durée entre 1 et 180 minutes.');
        const joue = $('#sessInJoue').checked, indices = $('#sessInIndices').checked;
        const nom = joue ? nomSaisi('L') : null;
        const c = await tirer($('#sessCGroupe').value, new Set());
        const d = await appel('POST', { action: 'creer', page: H.page, niveau: c.niveau, libelle: c.libelle, exo: c.exo, titre: c.titre, duree: Math.round(min * 60), points: c.points || 0 });
        let jeton = null;
        if (joue) jeton = (await appel('POST', { action: 'rejoindre', code: d.code, nom })).jeton;
        $('#sessDlg').close();
        suivre({ code: d.code, cle: d.cle, nom: joue ? nom : null, jeton, indices, frais: true, groupe: c.groupe });
        avis = c.avertir || '';
        montrerGrand(true);
      }
    } catch (e) { if (onglet !== 'R') S = null; etat.textContent = e.message; }
    ok.disabled = false;
  }

  async function demarrer() {
    const b = $('#sessGo'); b.disabled = true; avis = '';
    try { await appel('POST', { action: 'demarrer', code: S.code, cle: S.cle }); await rafraichir(); }
    catch (e) { $('#sessMsg').textContent = e.message; }
    b.disabled = false;
  }

  async function pause(action) {
    try { await appel('POST', { action, code: S.code, cle: S.cle }); dernierEtat = vue.etat; programmer(); rendre(); }
    catch (e) { $('#sessMsg').textContent = e.message; }
  }

  async function prolonger(secondes) {
    try { await appel('POST', { action: 'prolonger', code: S.code, cle: S.cle, secondes }); rendre(); }
    catch (e) { $('#sessMsg').textContent = e.message; }
  }

  /* Nouvelle manche : le lanceur garde le niveau ou en choisit un autre. Les
     participants restent ; ils voient la nouvelle attente puis le départ. */
  const peutRelancer = () => !!(S && S.cle && vue && (vue.etat === 'fini' || vue.etat === 'attente'));
  const relancer = () => ouvrirDialogue(null, 'R');

  const nomFichier = ext => `arene-${vue.code}-${new Date().toISOString().slice(0, 10)}.${ext}`;
  function telecharger(nom, contenu, type) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([contenu], { type })); a.download = nom;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  async function exporter(format) {
    try { await appel('GET'); } catch (e) { $('#sessSolMsg').textContent = e.message; return; }
    const manches = vue.manches || [];
    if (format === 'json') {
      telecharger(nomFichier('json'), JSON.stringify({ code: vue.code, page: H.page, exporte: new Date().toISOString(),
        participants: vue.participants, manches }, null, 2), 'application/json');
      return;
    }
    const date = d => d ? new Date(d).toLocaleString('fr-FR') : '—';
    const md = [`# Arène ${vue.code} — ${H.page}`, '', `Exporté le ${date(Date.now())}. ${vue.participants.length} participant${vue.participants.length > 1 ? 's' : ''}.`, ''];
    for (const m of manches) {
      md.push(`## Manche ${m.manche} — ${m.titre || 'exercice ' + m.exo}`, '',
        `- Niveau : ${m.libelle || m.niveau}`, `- Exercice : ${m.exo}`, `- Durée : ${Math.round(m.duree / 60)} min`, `- Départ : ${date(m.debut)}`, '',
        '| Nom | État | Tests | Temps |', '|---|---|---|---|');
      const so = m.soumissions || [];
      const lignes = vue.participants.map(p => ({ nom: p, s: so.find(x => meme(x.nom, p)) }))
        .sort((a, b) => ((b.s && b.s.total ? b.s.ok / b.s.total : 0) - (a.s && a.s.total ? a.s.ok / a.s.total : 0))
          || ((a.s && a.s.temps != null ? a.s.temps : Infinity) - (b.s && b.s.temps != null ? b.s.temps : Infinity)));
      for (const { nom, s: x } of lignes)
        md.push(`| ${nom.replace(/\|/g, '\\|')} | ${!x ? 'non remis' : x.reussi ? 'réussi' : x.auto ? 'remis à la fin' : 'soumis'}${x && etiquette(x) ? ', ' + etiquette(x) : ''}${motifs(x).length ? ', code suspect : ' + motifs(x).join(', ') : ''} | ${x ? `${x.ok}/${x.total}` : '—'} | ${x && x.temps != null ? mmss(x.temps) : '—'} |`);
      md.push('');
      for (const x of so) md.push(`### ${x.nom.replace(/^#+/, '')}`, '', '```', (x.source || '').replace(/```/g, '` ` `'), '```', '');
    }
    telecharger(nomFichier('md'), md.join('\n'), 'text/markdown');
  }

  function lien() {
    const url = `${location.origin}${location.pathname}?arene=${S.code}`;
    const fait = () => { $('#sessMsg').textContent = 'Lien copié.'; setTimeout(rendre, 2500); };
    if (navigator.clipboard) navigator.clipboard.writeText(url).then(fait, () => prompt('Lien de l’arène', url));
    else prompt('Lien de l’arène', url);
  }

  /* ───── mise en place ───── */
  function init(accroches) {
    Object.assign(H, accroches);
    if (location.protocol === 'file:') return;   // pas de serveur en fichier local
    const st = document.createElement('style'); st.textContent = STYLE; document.head.appendChild(st);
    const entete = document.querySelector('header');
    entete.insertAdjacentHTML('afterend', BARRE);
    // la barre se colle sous l'en-tête, lui-même collant : le chrono reste visible pendant qu'on code
    const caler = () => { $('#sessBar').style.top = entete.offsetHeight + 'px'; };
    caler(); window.addEventListener('resize', caler);
    document.body.insertAdjacentHTML('beforeend', DLG);
    const btn = document.createElement('button');
    btn.id = 'sessBtn'; btn.textContent = '⚔️ Arène'; btn.title = 'Rejoindre une arène avec son code, ou en créer une';
    btn.onclick = () => ouvrirDialogue(null, 'J');
    const zone = document.getElementById('status') || entete;
    zone.insertBefore(btn, zone.firstChild);

    $('#sessOk').onclick = valider; $('#sessAnnul').onclick = () => $('#sessDlg').close();
    $('#sessCreer').onclick = () => { montrerOnglet('L'); $('#sessCGroupe').focus(); };
    $('#sessDlg').addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.tagName === 'INPUT' && e.target.type !== 'checkbox') { e.preventDefault(); valider(); } });
    $('#sessGo').onclick = demarrer; $('#sessLien').onclick = lien;
    $('#sessRelance').onclick = () => relancer();
    $('#sessDlg').addEventListener('click', ev => {
      if (ev.target.id === 'sessVersJLien') { ev.preventDefault(); montrerOnglet('J'); $('#sessInCode').focus(); }
    });
    document.body.insertAdjacentHTML('beforeend', GRAND);
    $('#sessGrand').onclick = () => montrerGrand(true);
    $('#sessGrandFermer').onclick = () => montrerGrand(false);
    $('#sessGrandGo').onclick = demarrer;
    $('#sessSoumettre').onclick = confirmerSoumission;
    $('#sessVoir').onclick = voirSolutions; $('#sessSolFermer').onclick = () => $('#sessSol').close();
    $('#sessExpMd').onclick = () => exporter('md'); $('#sessExpJson').onclick = () => exporter('json');
    $('#sessFinFermer').onclick = () => $('#sessFin').close();
    $('#sessPlus1').onclick = () => prolonger(60); $('#sessPlus2').onclick = () => prolonger(120);
    $('#sessPause').onclick = () => pause('pause'); $('#sessReprendre').onclick = () => pause('reprendre');
    $('#sessPodium').onclick = () => montrerGrand(true);
    $('#sessQuit').onclick = () => {
      if (S && S.cle) {
        if (confirm('Quitter l’arène ? Vous perdez la clé du lanceur, donc les solutions et les exports, sans retour possible. Exportez d’abord si besoin.')) quitter(true);
        return;
      }
      if (!vue || vue.etat === 'fini' || confirm('Quitter l’arène ? Vous en serez retiré ; vos résultats restent.')) quitter(true);
    };
    document.addEventListener('visibilitychange', () => { if (!document.hidden && S) rafraichir(); });

    const code = new URLSearchParams(location.search).get('arene');
    const st0 = lireStock();
    if (st0 && st0.code && (!code || st0.code === code.toUpperCase())) { delete st0.versPage; suivre(st0); }
    else if (code && st0 && st0.code) { avis = `Vous êtes déjà dans l’arène ${st0.code} : quittez-la pour rejoindre ${code.toUpperCase()}.`; suivre(st0); }
    else if (code && code.toLowerCase() === 'creer') { history.replaceState(null, '', location.pathname); ouvrirDialogue(null, 'L'); }
    else if (code) ouvrirDialogue(code.toUpperCase());
  }

  /* Vrai tant que la session cache indices et solutions : du compte à rebours à la
     fin de la manche, ou jusqu'à sa propre soumission. */
  const verrouille = () => !!(S && vue && !S.indices && (vue.etat === 'compte_a_rebours' || enEpreuve(vue.etat)) && !moiSoumis());

  return { init, verrouille, lancer, relancer, peutRelancer, ouvrirDialogue, soupcons, get active() { return !!S; } };
})();
