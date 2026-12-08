/* saisie-python.js — indentation automatique des zones de code simples.
   Écrit le 4 novembre 2026. Les pages Débuter, Atelier et Préparation à l'examen
   saisissent le code dans un simple champ de texte, sans CodeMirror. Ce script
   leur donne le comportement attendu d'un éditeur Python, comme sur la page
   d'exercices :
     · Entrée garde l'indentation de la ligne, et l'augmente de quatre espaces
       après une ligne qui finit par « : » ;
     · Tab insère quatre espaces ; sur une sélection de plusieurs lignes, il
       indente chaque ligne non vide de quatre espaces ;
     · Maj+Tab retire jusqu'à quatre espaces au début de chaque ligne touchée
       par la sélection, ou de la ligne du curseur ;
     · Retour arrière, dans l'indentation, retire quatre espaces d'un coup.
   Il s'applique aux champs de classe « code-py ».

   1er décembre 2026 : Tab sur plusieurs lignes sélectionnées remplaçait la
   sélection par quatre espaces, et le code sélectionné était perdu. Tab et
   Maj+Tab traitent désormais le bloc ligne par ligne, gardent la sélection et
   restent annulables par Ctrl+Z ou Cmd+Z. La fonction `indenterBloc` sert aussi
   à la zone de secours de la page d'exercices et aux pages R. */
(() => {
  const IND = '    ';
  // insertText garde l'historique d'annulation (Ctrl+Z) ; setRangeText en secours
  const inserer = (ta, texte, debut, fin) => {
    ta.setSelectionRange(debut, fin);
    if (!document.execCommand || !document.execCommand('insertText', false, texte)) {
      ta.setRangeText(texte, debut, fin, 'end');
      ta.dispatchEvent(new Event('input', { bubbles: true }));
    }
  };

  /* Tab (arriere = false) ou Maj+Tab (arriere = true) sur le champ `ta`, avec
     l'indentation `ind`. Sans sélection sur plusieurs lignes, Tab insère `ind` au
     curseur. Sinon, chaque ligne touchée par la sélection est indentée (lignes
     vides exceptées) ou désindentée d'au plus `ind.length` espaces. Le bloc est
     remplacé en une seule opération, donc annulable en un seul Ctrl+Z, puis la
     sélection est replacée sur le même texte. */
  const indenterBloc = (ta, arriere, ind = IND) => {
    const v = ta.value, d = ta.selectionStart, f = ta.selectionEnd;
    const multi = v.slice(d, f).includes('\n');
    if (!arriere && !multi) { inserer(ta, ind, d, f); return; }
    const deb = v.lastIndexOf('\n', d - 1) + 1;
    // Une sélection qui s'arrête au début d'une ligne ne touche pas cette ligne.
    const finSel = (f > d && v[f - 1] === '\n') ? f - 1 : f;
    let fin = v.indexOf('\n', finSel);
    if (fin < 0) fin = v.length;
    const lignes = v.slice(deb, fin).split('\n');
    const modifs = [];                       // [début de ligne, +n insérés ou -n retirés]
    let pos = deb;
    const nouvelles = lignes.map(l => {
      let r = l;
      if (!arriere) {
        if (l.length) { r = ind + l; modifs.push([pos, ind.length]); }
      } else {
        const n = (l.match(new RegExp(`^ {1,${ind.length}}|^\\t`)) || [''])[0].length;
        if (n) { r = l.slice(n); modifs.push([pos, -n]); }
      }
      pos += l.length + 1;
      return r;
    });
    if (!modifs.length) return;
    // Nouvelle place d'une position du texte d'origine.
    const placer = (p, estDebut) => {
      let q = p;
      for (const [debLigne, n] of modifs) {
        if (n > 0) { if (debLigne < p || (debLigne === p && !estDebut)) q += n; }
        else if (debLigne < p) q -= Math.min(-n, p - debLigne);
      }
      return q;
    };
    const nd = placer(d, true), nf = f === d ? nd : placer(f, false);
    inserer(ta, nouvelles.join('\n'), deb, fin);
    ta.setSelectionRange(nd, nf);
  };
  window.indenterBloc = indenterBloc;

  document.addEventListener('keydown', ev => {
    const ta = ev.target;
    if (!(ta instanceof HTMLTextAreaElement) || !ta.classList.contains('code-py')) return;
    if (ev.ctrlKey || ev.metaKey || ev.altKey || ev.isComposing) return;
    const v = ta.value, d = ta.selectionStart, f = ta.selectionEnd;
    const debutLigne = v.lastIndexOf('\n', d - 1) + 1;
    const avant = v.slice(debutLigne, d);
    if (ev.key === 'Enter') {
      let indent = (avant.match(/^[ \t]*/) || [''])[0];
      if (/:\s*(#.*)?$/.test(avant)) indent += IND;
      ev.preventDefault();
      inserer(ta, '\n' + indent, d, f);
    } else if (ev.key === 'Tab') {
      ev.preventDefault();
      indenterBloc(ta, ev.shiftKey);
    } else if (ev.key === 'Backspace' && d === f && d > debutLigne && /^ +$/.test(avant)) {
      ev.preventDefault();
      const n = avant.length % 4 || 4;
      inserer(ta, '', d - n, d);
    }
  });
})();
