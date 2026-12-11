// Interactions de l'interface (aucune dépendance).
(function () {
  'use strict';
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  // Thème clair / sombre : le choix est gardé dans un cookie (lu par le serveur pour éviter un flash).
  const root = document.documentElement;
  const isDark = () => root.dataset.theme === 'dark' || (root.dataset.theme === 'auto' && window.matchMedia('(prefers-color-scheme: dark)').matches);
  document.querySelectorAll('[data-theme-toggle]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const next = isDark() ? 'light' : 'dark';
      if (!reduceMotion) { root.classList.add('theme-anim'); setTimeout(() => root.classList.remove('theme-anim'), 400); }
      root.dataset.theme = next;
      document.cookie = 'theme=' + next + '; Path=/; Max-Age=31536000; SameSite=Lax' + (location.protocol === 'https:' ? '; Secure' : '');
    });
  });

  // Messages de confirmation : disparaissent après quelques secondes.
  document.querySelectorAll('.alert[data-autohide]').forEach((el) => {
    if (!el.classList.contains('alert-success') && !el.classList.contains('alert-info')) return;
    setTimeout(() => {
      el.classList.add('hide');
      el.addEventListener('animationend', () => el.remove(), { once: true });
    }, 5000);
  });

  // Afficher / masquer le mot de passe.
  document.querySelectorAll('.pw-toggle').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      const input = btn.parentElement.querySelector('input');
      const show = input.type === 'password';
      input.type = show ? 'text' : 'password';
      btn.setAttribute('aria-label', show ? 'Masquer le mot de passe' : 'Afficher le mot de passe');
      btn.style.color = show ? 'var(--g-700)' : '';
    });
  });

  // Boutons « Copier ».
  document.querySelectorAll('[data-copy]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(btn.dataset.copy); } catch { return; }
      const html = btn.innerHTML;
      btn.classList.add('copied');
      btn.textContent = 'Copié ✓';
      setTimeout(() => { btn.classList.remove('copied'); btn.innerHTML = html; }, 1600);
    });
  });

  // Lignes du tableau cliquables.
  document.querySelectorAll('tr[data-href]').forEach((tr) => {
    tr.addEventListener('click', (e) => { if (!e.target.closest('a, button')) location.href = tr.dataset.href; });
  });

  // Fiche : les champs « radiateurs » ne s'affichent que si le chauffage comprend des radiateurs.
  const heating = document.querySelectorAll('input[name="type_chauffage"]');
  if (heating.length) {
    const blocks = document.querySelectorAll('.radiateurs, [data-radiateurs]');
    const update = () => {
      const v = (document.querySelector('input[name="type_chauffage"]:checked') || {}).value;
      blocks.forEach((b) => { b.hidden = v === 'plancher'; });
    };
    heating.forEach((r) => r.addEventListener('change', update));
    update();
  }

  // Zone de dépôt du PDF : nom du fichier, glisser-déposer, contrôle PDF uniquement.
  document.querySelectorAll('.dropzone').forEach((zone) => {
    const input = zone.querySelector('input[type=file]');
    const name = zone.querySelector('[data-file-name]');
    const hint = zone.querySelector('[data-file-hint]');
    const initialName = name.textContent;
    const initialHint = hint.textContent;
    const maxMb = Number(zone.dataset.maxMb) || 10;
    function update() {
      const f = input.files[0];
      if (f && (!/\.pdf$/i.test(f.name) || (f.type && f.type !== 'application/pdf'))) {
        alert('Seuls les fichiers PDF sont acceptés.');
        input.value = '';
      } else if (f && f.size > maxMb * 1024 * 1024) {
        alert('Le fichier dépasse ' + maxMb + ' Mo.');
        input.value = '';
      }
      const file = input.files[0];
      zone.classList.toggle('has-file', !!file);
      name.textContent = file ? file.name : initialName;
      hint.textContent = file ? (file.size / 1024 / 1024).toFixed(2) + ' Mo · PDF prêt à être envoyé' : initialHint;
    }
    input.addEventListener('change', update);
    ['dragenter', 'dragover'].forEach((ev) => zone.addEventListener(ev, () => zone.classList.add('dragover')));
    ['dragleave', 'drop'].forEach((ev) => zone.addEventListener(ev, () => zone.classList.remove('dragover')));
    zone.addEventListener('drop', (e) => {
      if (e.dataTransfer.files.length > 1) { e.preventDefault(); alert('Un seul fichier PDF est accepté.'); }
      else setTimeout(update, 0);
    });
  });

  // Compteurs animés du tableau de bord.
  document.querySelectorAll('[data-count]').forEach((el) => {
    const target = Number(el.dataset.count) || 0;
    if (reduceMotion || target === 0) return;
    const start = performance.now();
    const duration = 900 + Math.min(target, 50) * 10;
    el.textContent = '0';
    (function tick(now) {
      const t = Math.min((now - start) / duration, 1);
      el.textContent = Math.round(target * (1 - Math.pow(1 - t, 3)));
      if (t < 1) requestAnimationFrame(tick);
    })(start);
  });

  // Après une erreur de formulaire : on amène le client directement sur le premier champ à corriger.
  const firstError = document.querySelector('.has-error input:not([type=hidden]), .has-error select, .has-error textarea');
  if (firstError) {
    setTimeout(() => {
      firstError.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'center' });
      firstError.focus({ preventScroll: true });
    }, 350);
  }

  // Paramètres : préréglages des serveurs d'envoi.
  document.querySelectorAll('[data-preset]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const [host, port, secure] = btn.dataset.preset.split('|');
      const form = btn.closest('form');
      form.querySelector('[name=smtp_host]').value = host;
      form.querySelector('[name=smtp_port]').value = port;
      form.querySelector('[name=smtp_secure]').checked = secure === '1';
      document.querySelectorAll('[data-preset]').forEach((b) => b.classList.toggle('selected', b === btn));
      const hint = document.querySelector('[data-preset-hint]');
      if (hint) hint.hidden = host !== 'smtp.gmail.com';
      form.querySelector('[name=smtp_user]').focus();
    });
  });

  // Filtre par commercial : appliqué dès le choix.
  document.querySelectorAll('select[data-autosubmit]').forEach((sel) => {
    sel.addEventListener('change', () => sel.form.submit());
  });

  // Confirmation avant certaines actions.
  document.querySelectorAll('form[data-confirm]').forEach((form) => {
    form.addEventListener('submit', (e) => { if (!confirm(form.dataset.confirm)) e.preventDefault(); });
  });

  // Indicateur de chargement sur les boutons à l'envoi d'un formulaire.
  document.querySelectorAll('form').forEach((form) => {
    form.addEventListener('submit', (e) => {
      if (e.defaultPrevented || form.method.toLowerCase() !== 'post') return;
      const btn = e.submitter || form.querySelector('button:not([type=button])');
      if (btn && btn.classList.contains('btn')) btn.classList.add('loading');
    });
  });
  // Retour arrière du navigateur : on retire l'état de chargement.
  window.addEventListener('pageshow', () => document.querySelectorAll('.btn.loading').forEach((b) => b.classList.remove('loading')));
})();
