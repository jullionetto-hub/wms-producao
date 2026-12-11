/* ══════════════════════════════════════════
   FILTROS AUTOMÁTICOS — todas as telas
   Antes cada tela tinha um botão "Filtrar" e o usuário não sabia se
   o filtro já tinha valido. Agora: datas e selects aplicam ao mudar,
   campos de texto aplicam ao parar de digitar (ou Enter), e o botão
   some. Botões com data-filtro-manual ficam como estão (ex.: prévia
   da distribuição, que depende de uma quantidade digitada).
   Funciona também para filtros montados depois pelo JS (MutationObserver).
══════════════════════════════════════════ */
(function () {
  const ATRASO_TEXTO = 450;

  // "Filtrar": liga os campos e esconde o botão.
  // "Atualizar" dentro de uma barra de filtros: liga os campos mas mantém o
  // botão (ele também serve pra recarregar na mão).
  function tipoBotao(btn) {
    if (btn.tagName !== 'BUTTON' || btn.hasAttribute('data-filtro-manual') || btn.dataset.filtroAuto) return null;
    const txt = btn.textContent.trim();
    if (txt === 'Filtrar') return 'esconder';
    if (txt === 'Atualizar' && btn.closest('.filter-toolbar, .filtros')) return 'manter';
    return null;
  }

  function ligar(btn, modo) {
    btn.dataset.filtroAuto = '1';
    const acoes = btn.closest('.filter-actions');
    const box = btn.closest('.filter-toolbar, .filtros') || (acoes && acoes.parentElement) || btn.parentElement;
    if (!box) return;

    let timer = null;
    const aplicar = () => { clearTimeout(timer); btn.click(); };
    const campos = box.querySelectorAll('input, select');
    if (!campos.length) return;

    campos.forEach(el => {
      // Campo que já filtra sozinho (onchange/oninput próprio) não é ligado de novo
      if (el.hasAttribute('onchange') || el.hasAttribute('oninput')) return;
      const tipo = (el.getAttribute('type') || '').toLowerCase();
      if (el.tagName === 'SELECT' || ['date', 'month', 'week', 'time', 'datetime-local', 'checkbox', 'radio', 'number'].includes(tipo)) {
        el.addEventListener('change', aplicar);
      } else if (!tipo || tipo === 'text' || tipo === 'search') {
        el.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(aplicar, ATRASO_TEXTO); });
        el.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); aplicar(); } });
      }
    });

    if (modo === 'manter') return;
    // Esconde o botão; se o bloco de ações ficar vazio, esconde o bloco também
    btn.style.display = 'none';
    if (acoes && ![...acoes.children].some(c => c !== btn && c.style.display !== 'none')) {
      acoes.style.display = 'none';
    }
  }

  function varrer(raiz) {
    const tentar = b => { const m = tipoBotao(b); if (m) ligar(b, m); };
    if (raiz.tagName === 'BUTTON') { tentar(raiz); return; }
    raiz.querySelectorAll('button').forEach(tentar);
  }

  function iniciar() {
    varrer(document);
    new MutationObserver(muts => {
      for (const m of muts) m.addedNodes.forEach(n => { if (n.nodeType === 1) varrer(n); });
    }).observe(document.body, { childList: true, subtree: true });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', iniciar);
  else iniciar();
})();
