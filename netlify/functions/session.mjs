/* Sessions chronométrées du Codex — fonction serveur.

   Pourquoi : un chrono commun à un groupe, un classement et la remise des
   solutions à l'enseignant ont besoin d'une horloge de référence et d'un
   endroit où chaque poste dépose son résultat. Le site est statique ; cette
   fonction est le seul code qui tourne côté serveur. Elle vit sur le même
   compte Netlify que le site, avec Netlify Blobs comme stockage. Aucun autre
   fournisseur.

   Ce qu'elle tient : une arène = un lanceur, des participants sous pseudo,
   et des manches successives, une par exercice, chacune avec son niveau, sa
   durée, son départ commun, ses pauses, et une soumission par participant
   (code, tests passés, temps). Une arène s'efface 24 h après sa création.
   Pseudos et codes soumis disparaissent avec elle.

   Arène simplifiée, demande de Julien du 12 décembre 2026 : un seul mode,
   l'entraînement. Ni plein écran, ni note, ni médaille, ni fichier d'import,
   ni adresse. Le lanceur choisit le niveau à la création, puis à chaque
   manche ; son libellé est montré à tous, même avant le départ. Un exercice
   déjà joué dans la partie est refusé à la relance.

   Ce qu'elle ne garantit pas : le nombre de tests passés est déclaré par le
   navigateur, qui exécute les tests. Seul le temps est mesuré ici, sur
   l'horloge du serveur. Entraînement en séance, pas évaluation.

   Chaque participant et chaque soumission est un blob distinct : deux postes
   qui écrivent en même temps ne s'écrasent pas. Deux requêtes simultanées du
   même participant, elles, peuvent se doubler : lecture puis écriture sans
   verrou. Un seul navigateur par participant, le cas n'a pas de portée.

   Quitter ne détruit rien : le participant est marqué parti, sa soumission
   reste. Le pseudo fait foi : revenir sous le même pseudo reprend son état
   avec un jeton neuf. Le lanceur peut exclure un participant : son pseudo ne
   revient plus.

   Appels, tous sur /api/session :
     POST {action:'creer', page, niveau, libelle, exo, titre, duree, points} → {code, cle, session}
       Ouverte à tous, sans mot de passe : décision du 28 septembre 2026, une
       arène coûte moins d'un crédit Netlify sur les 3 000 du mois.
       page : python, r ou sql — la page qui ouvrira l'exercice
       libelle : le nom du niveau, montré à tous
     GET  ?code=…&nom=…&jeton=…                               → vue d'un participant :
       les solutions déjà soumises, une fois la sienne soumise
     GET  ?code=ABC234[&cle=…]                                → {session, maintenant}
       avec la clé du lanceur, la vue porte aussi les soumissions et leur code
     POST {action:'rejoindre', code, nom[, jeton]}            → {jeton, session}
       nom : le pseudo, affiché à tous
     POST {action:'quitter', code, nom, jeton}                → {session}
     POST {action:'exclure', code, cle, nom}                  → {session}
     POST {action:'invalider', code, cle, nom, manche, invalide} → {session}
       le lanceur invalide une soumission, par exemple une réponse écrite en dur :
       elle sort du classement. invalide:false la rétablit. Décision de Julien du
       21 octobre 2026. La soumission porte aussi suspect, une liste de soupçons
       calculés par le navigateur du participant (sans_entree, sortie_ecrite,
       sans_table) : une alerte pour le lanceur.
     POST {action:'demarrer', code, cle}                      → {session}
     POST {action:'prolonger', code, cle, secondes}           → {session}
     POST {action:'pause', code, cle} / {action:'reprendre', code, cle} → {session}
       le chrono s'arrête ; à la reprise, la fin recule d'autant ; le temps des
       soumissions ne compte pas les pauses
     POST {action:'relancer', code, cle, niveau, libelle, exo, titre, duree} → {session}
       manche suivante, sur le niveau choisi : les participants restent, les
       soumissions de la manche close sont gardées pour l'export
     POST {action:'soumettre', code, nom, jeton, source, ok, total[, auto, manche]}
                                                              → {soumission, session}
*/

import { getStore } from '@netlify/blobs';

export const config = { path: '/api/session' };

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';   // ni 0/O, ni 1/I
const DUREE_VIE = 24 * 3600 * 1000;
const COMPTE_A_REBOURS = 10 * 1000;
const TOLERANCE_FIN = 3 * 1000;      // une soumission cliquée juste avant la fin peut arriver juste après
const TOLERANCE_PROLONGATION = 20 * 1000;   // le lanceur peut encore prolonger juste après la fin
const TOLERANCE_AUTO = 90 * 1000;    // la page envoie d'elle-même le code de ceux qui n'ont pas soumis
const MAX_PARTICIPANTS = 200;
const MAX_SOURCE = 20000;

const json = (corps, statut = 200) =>
  new Response(JSON.stringify(corps), {
    status: statut,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });
const erreur = (message, statut = 400) => json({ erreur: message }, statut);

const tirerCode = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(6)), o => ALPHABET[o % ALPHABET.length]).join('');
const tirerSecret = () => crypto.randomUUID();

// soupçons qu'un navigateur peut déclarer sur une soumission : une alerte, jamais une note
const SOUPCONS = ['sans_entree', 'sortie_ecrite', 'sans_table'];

const meme = (a, b) => String(a).localeCompare(String(b), 'fr', { sensitivity: 'base' }) === 0;

const nettoyerLibelle = l => String(l || '').slice(0, 80);
// un exercice déjà joué dans la partie : manches closes et manche démarrée
const dejaJoue = (meta, niveau, exo) => [...(meta.historique || []), ...(meta.debut ? [meta] : [])]
  .some(m => String(m.niveau) === String(niveau) && String(m.exo) === String(exo));

const nettoyerNom = n => String(n || '').replace(/\s+/g, ' ').trim().slice(0, 60);

/* « Léa Martin » et « léa martin » sont la même personne : la clé est en
   minuscules sans accents, le blob garde la graphie saisie. */
const cleId   = nom => encodeURIComponent(nom.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, ''));
const cleMeta = code => `sess/${code}/meta`;
const clePart = (code, nom) => `sess/${code}/p/${cleId(nom)}`;
const cleSoum = (code, manche, nom) => `sess/${code}/s/${manche}/${cleId(nom)}`;

async function lireMeta(store, code) {
  if (!/^[A-Z2-9]{6}$/.test(code || '')) return null;
  const meta = await store.get(cleMeta(code), { type: 'json' });
  if (!meta) return null;
  if (Date.now() > meta.expire) return null;
  return meta;
}

async function lireTous(store, prefix) {
  const { blobs } = await store.list({ prefix });
  return (await Promise.all(blobs.map(b => store.get(b.key, { type: 'json' })))).filter(Boolean);
}

/* Vue d'une session. Sans la clé du lanceur : ni jetons, ni code soumis.
   Avec elle : les soumissions complètes, pour l'enseignant. */
async function vue(store, meta, lanceur = false, participant = null) {
  const [parts, soums] = await Promise.all([
    lireTous(store, `sess/${meta.code}/p/`),
    lireTous(store, `sess/${meta.code}/s/${meta.manche}/`),
  ]);
  const tri = (a, b) => a.localeCompare(b, 'fr');
  const participants = parts.filter(p => !p.parti).map(p => p.nom).sort(tri);
  const tousParticipants = parts.filter(p => !p.exclu).map(p => p.nom).sort(tri);
  const soumis = soums.map(s => s.nom).sort(tri);
  // une soumission invalidée par le lanceur sort du classement
  const resultats = soums.filter(s => s.reussi && !s.invalide).sort((a, b) => a.temps - b.temps)
    .map(s => ({ nom: s.nom, temps: s.temps }));
  const maintenant = Date.now();
  const etat = !meta.debut ? 'attente'
             : maintenant < meta.debut ? 'compte_a_rebours'
             : meta.pause ? 'pause'
             : maintenant < meta.fin ? 'en_cours' : 'fini';
  // avant le départ, l'exercice n'est connu que du lanceur ; le niveau, lui, est montré à tous
  const cache = etat === 'attente' && !lanceur;
  const v = {
    code: meta.code, page: meta.page, libelle: meta.libelle || '',
    niveau: cache ? null : meta.niveau, exo: cache ? null : meta.exo, titre: cache ? null : meta.titre,
    duree: meta.duree, debut: meta.debut, fin: meta.fin, etat,
    pause: meta.pause || null, manche: meta.manche, participants, soumis, resultats, tousParticipants,
  };
  if (participant) {
    const p = parts.find(x => meme(x.nom, participant.nom));
    // qui a soumis voit les solutions des autres
    if (p && p.jeton === participant.jeton && soums.some(x => meme(x.nom, p.nom)))
      v.solutions = soums.map(x => ({ nom: x.nom, ok: x.ok, total: x.total, temps: x.temps, reussi: x.reussi, source: x.source }))
        .sort((a, b) => tri(a.nom, b.nom));
  }
  if (lanceur) {
    v.exclus = parts.filter(p => p.exclu).map(p => p.nom).sort(tri);
    v.soumissions = [...soums].sort((a, b) => tri(a.nom, b.nom));
    // toutes les manches, pour l'export et le tirage sans répétition : les closes viennent de l'historique
    const toutes = await lireTous(store, `sess/${meta.code}/s/`);
    const courante = { manche: meta.manche, niveau: meta.niveau, libelle: meta.libelle || '', exo: meta.exo, titre: meta.titre,
                       duree: meta.duree, debut: meta.debut, fin: meta.fin };
    v.manches = [...(meta.historique || []), courante].map(m => ({
      ...m, soumissions: toutes.filter(x => x.manche === m.manche).sort((a, b) => tri(a.nom, b.nom)),
    }));
  }
  return v;
}

/* Les sessions périmées sont effacées au passage, lors d'une création :
   Blobs n'a pas d'expiration automatique. Le parcours est borné. */
async function purger(store) {
  const { blobs } = await store.list({ prefix: 'sess/' });
  const metas = blobs.filter(b => b.key.endsWith('/meta')).slice(0, 200);
  const maintenant = Date.now();
  for (const b of metas) {
    const meta = await store.get(b.key, { type: 'json' });
    if (meta && maintenant <= meta.expire) continue;
    const code = b.key.split('/')[1];
    const tout = blobs.filter(x => x.key.startsWith(`sess/${code}/`));
    await Promise.all(tout.map(x => store.delete(x.key)));
  }
}

export default async (req) => {
  const store = getStore({ name: 'sessions', consistency: 'strong' });

  if (req.method === 'GET') {
    const u = new URL(req.url);
    const meta = await lireMeta(store, String(u.searchParams.get('code') || '').toUpperCase());
    if (!meta) return erreur('Session inconnue ou expirée.', 404);
    const lanceur = !!u.searchParams.get('cle') && u.searchParams.get('cle') === meta.cle;
    const nom = nettoyerNom(u.searchParams.get('nom')), jeton = u.searchParams.get('jeton');
    return json({ session: await vue(store, meta, lanceur, nom && jeton ? { nom, jeton } : null), maintenant: Date.now() });
  }

  if (req.method !== 'POST') return erreur('Méthode non prise en charge.', 405);

  let corps;
  try { corps = await req.json(); } catch { return erreur('Corps JSON attendu.'); }
  const action = corps.action;
  const code = String(corps.code || '').toUpperCase();

  if (action === 'creer') {
    const duree = Math.round(Number(corps.duree));
    if (!Number.isFinite(duree) || duree < 30 || duree > 3 * 3600)
      return erreur('Durée entre 30 secondes et 3 heures.');
    if (!['python', 'r', 'sql'].includes(corps.page)) return erreur('Page invalide.');
    const niveau = String(corps.niveau || '').slice(0, 20);
    const exo = typeof corps.exo === 'number' ? corps.exo : String(corps.exo || '').slice(0, 40);
    if (!niveau || exo === '') return erreur('Exercice invalide.');
    purger(store).catch(() => {});
    let nouveau;
    for (let i = 0; i < 5; i++) {
      nouveau = tirerCode();
      if (!(await store.get(cleMeta(nouveau)))) break;
    }
    const meta = {
      code: nouveau, cle: tirerSecret(),
      page: corps.page, niveau, libelle: nettoyerLibelle(corps.libelle), exo, titre: String(corps.titre || '').slice(0, 120),
      duree, points: Math.max(0, Number(corps.points) || 0),
      debut: null, fin: null, pause: null, pauses: 0,
      manche: 1, historique: [],
      cree: Date.now(), expire: Date.now() + DUREE_VIE,
    };
    await store.setJSON(cleMeta(nouveau), meta);
    return json({ code: nouveau, cle: meta.cle, session: await vue(store, meta, true), maintenant: Date.now() });
  }

  const meta = await lireMeta(store, code);
  if (!meta) return erreur('Session inconnue ou expirée.', 404);
  const lanceur = !!corps.cle && corps.cle === meta.cle;
  const repondre = async (extra = {}) => json({ ...extra,
    session: await vue(store, meta, lanceur, corps.nom && corps.jeton ? { nom: nettoyerNom(corps.nom), jeton: corps.jeton } : null),
    maintenant: Date.now() });

  if (action === 'rejoindre') {
    const nom = nettoyerNom(corps.nom);
    if (nom.length < 2) return erreur('Un pseudo de deux caractères au moins.');
    const tous = await lireTous(store, `sess/${code}/p/`);
    const existant = tous.find(p => meme(p.nom, nom));
    if (existant && existant.exclu) return erreur('Vous avez été exclu de cette arène par le lanceur.', 403);
    if (existant) {
      if (corps.jeton && corps.jeton === existant.jeton) return repondre({ jeton: existant.jeton, nom: existant.nom });
      if (!existant.parti) return erreur('Ce pseudo est déjà pris dans cette arène.', 409);
      // le pseudo fait foi : qui revient sous son pseudo reprend son état
      const jeton = tirerSecret();
      await store.setJSON(clePart(code, existant.nom), { ...existant, jeton, parti: false, revenu: Date.now() });
      return repondre({ jeton, nom: existant.nom });
    }
    if (tous.filter(p => !p.parti).length >= MAX_PARTICIPANTS) return erreur('Arène complète.', 409);
    const jeton = tirerSecret();
    await store.setJSON(clePart(code, nom), { nom, jeton, rejoint: Date.now() });
    return repondre({ jeton });
  }

  if (action === 'quitter') {
    const nom = nettoyerNom(corps.nom);
    const part = await store.get(clePart(code, nom), { type: 'json' });
    if (part && part.jeton === corps.jeton) {
      part.parti = true;
      await store.setJSON(clePart(code, nom), part);
    }
    return repondre();
  }

  if (action === 'invalider') {
    if (!lanceur) return erreur('Seul le lanceur décide.', 403);
    const nom = nettoyerNom(corps.nom);
    const manche = Number(corps.manche) || meta.manche;
    const soum = await store.get(cleSoum(code, manche, nom), { type: 'json' });
    if (!soum) return erreur('Soumission inconnue.', 404);
    soum.invalide = !!corps.invalide;
    await store.setJSON(cleSoum(code, manche, nom), soum);
    return repondre();
  }

  if (action === 'exclure') {
    if (!lanceur) return erreur('Seul le lanceur peut exclure.', 403);
    const nom = nettoyerNom(corps.nom);
    const part = await store.get(clePart(code, nom), { type: 'json' });
    if (!part) return erreur('Participant inconnu.', 404);
    part.parti = true; part.exclu = true; part.jeton = tirerSecret();   // le jeton en circulation ne vaut plus
    await store.setJSON(clePart(code, nom), part);
    return repondre();
  }

  if (action === 'demarrer') {
    if (!lanceur) return erreur('Seul le lanceur peut démarrer.', 403);
    if (meta.debut) return erreur('Déjà démarrée.', 409);
    meta.debut = Date.now() + COMPTE_A_REBOURS;
    meta.fin = meta.debut + meta.duree * 1000;
    await store.setJSON(cleMeta(code), meta);
    return repondre();
  }

  if (action === 'pause' || action === 'reprendre') {
    if (!lanceur) return erreur('Seul le lanceur peut mettre en pause.', 403);
    const maintenant = Date.now();
    if (!meta.debut || maintenant < meta.debut || (!meta.pause && maintenant > meta.fin)) return erreur('Rien à mettre en pause.', 409);
    if (action === 'pause' && !meta.pause) meta.pause = maintenant;
    if (action === 'reprendre' && meta.pause) {
      const duree = maintenant - meta.pause;
      meta.fin += duree; meta.pauses = (meta.pauses || 0) + duree; meta.pause = null;
    }
    await store.setJSON(cleMeta(code), meta);
    return repondre();
  }

  if (action === 'prolonger') {
    if (!lanceur) return erreur('Seul le lanceur peut prolonger.', 403);
    const sec = Math.round(Number(corps.secondes));
    if (!(sec >= 30 && sec <= 600)) return erreur('Prolongation entre 30 secondes et 10 minutes.');
    if (!meta.debut || (!meta.pause && Date.now() > meta.fin + TOLERANCE_PROLONGATION)) return erreur('Rien à prolonger.', 409);
    meta.fin += sec * 1000;
    meta.prolongations = (meta.prolongations || 0) + sec;
    await store.setJSON(cleMeta(code), meta);
    // les postes qui avaient déjà remis d'eux-mêmes reprennent la main
    const autos = (await lireTous(store, `sess/${code}/s/${meta.manche}/`)).filter(x => x.auto);
    await Promise.all(autos.map(x => store.delete(cleSoum(code, meta.manche, x.nom))));
    return repondre();
  }

  if (action === 'relancer') {
    if (!lanceur) return erreur('Seul le lanceur peut relancer.', 403);
    if (meta.debut && (meta.pause || Date.now() <= meta.fin + TOLERANCE_FIN)) return erreur('La manche en cours n’est pas finie.', 409);
    const duree = Math.round(Number(corps.duree));
    if (!Number.isFinite(duree) || duree < 30 || duree > 3 * 3600) return erreur('Durée entre 30 secondes et 3 heures.');
    const niveau = String(corps.niveau || '').slice(0, 20);
    const exo = typeof corps.exo === 'number' ? corps.exo : String(corps.exo || '').slice(0, 40);
    if (!niveau || exo === '') return erreur('Exercice invalide.');
    // le niveau se choisit à chaque manche ; un exercice déjà joué dans la partie ne revient pas
    if (dejaJoue(meta, niveau, exo)) return erreur('Exercice déjà joué dans cette partie : tirez-en un autre.', 409);
    if (meta.debut) {
      meta.historique = [...(meta.historique || []), { manche: meta.manche, niveau: meta.niveau, libelle: meta.libelle || '', exo: meta.exo,
        titre: meta.titre, duree: meta.duree + (meta.prolongations || 0), debut: meta.debut, fin: meta.fin, pauses: meta.pauses || 0, points: meta.points || 0 }];
      meta.manche += 1;
    }
    Object.assign(meta, { niveau, libelle: nettoyerLibelle(corps.libelle), exo, titre: String(corps.titre || '').slice(0, 120), duree, debut: null, fin: null, pause: null, pauses: 0, prolongations: 0,
      points: Math.max(0, Number(corps.points) || 0) });
    await store.setJSON(cleMeta(code), meta);
    return repondre();
  }

  if (action === 'soumettre') {
    const nom = nettoyerNom(corps.nom);
    const part = await store.get(clePart(code, nom), { type: 'json' });
    if (!part || part.jeton !== corps.jeton) return erreur('Participant inconnu.', 403);
    const maintenant = Date.now();
    const auto = !!corps.auto;
    // Une remise automatique peut viser une manche déjà close, si le lanceur a
    // relancé entre-temps : elle est rangée dans sa manche, code gardé, sans réussite.
    const manche = Number(corps.manche) || meta.manche;
    let cadre = meta;
    if (manche < meta.manche) {
      cadre = (meta.historique || []).find(h => h.manche === manche);
      if (!cadre || !auto) return erreur('Manche close.', 409);
    } else if (!meta.debut) return erreur('La manche n’a pas démarré.', 409);
    else if (meta.pause && !auto) return erreur('Le chrono est en pause.', 409);
    if (maintenant < cadre.debut) return erreur('Le chrono n’a pas démarré.', 409);
    if (maintenant > cadre.fin + (auto ? TOLERANCE_AUTO : TOLERANCE_FIN)) return erreur('Temps écoulé.', 409);
    const deja = await store.get(cleSoum(code, cadre.manche || manche, nom), { type: 'json' });
    if (deja) return repondre({ soumission: deja });
    const total = Math.min(1000, Math.max(0, Math.round(Number(corps.total)) || 0));
    const ok = Math.min(total, Math.max(0, Math.round(Number(corps.ok)) || 0));
    // une remise automatique après la fin garde le code, mais ne réussit pas
    const dansLeTemps = maintenant <= cadre.fin + TOLERANCE_FIN;
    const soumission = {
      nom: part.nom, auto, manche: cadre.manche || manche,
      temps: dansLeTemps ? Math.min(maintenant, cadre.fin) - cadre.debut - (cadre.pauses || 0) : null,
      ok, total,
      reussi: dansLeTemps && total > 0 && ok === total,
      source: String(corps.source || '').slice(0, MAX_SOURCE),
      suspect: (Array.isArray(corps.suspect) ? corps.suspect : []).filter(x => SOUPCONS.includes(x)),
    };
    await store.setJSON(cleSoum(code, soumission.manche, nom), soumission);
    return repondre({ soumission });
  }

  return erreur('Action inconnue.');
};
