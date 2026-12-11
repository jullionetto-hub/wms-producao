
async function marcarSituacaoDesk(id, situacao) {
  const labels = { subiu:'Subiu', devolucao:'Devolução', protocolo:'Protocolo' };
  if (!confirm(`Marcar como ${labels[situacao]||situacao}?`)) return;
  try {
    const res = await fetch(`${API}/repositor/avisos/${id}`, {
      credentials:'include', method:'PUT',
      headers:{'Content-Type':'application/json'},
      body: JSON.stringify({ situacao, status: situacao })
    });
    if (res.ok) { toast(`Marcado como ${labels[situacao]||situacao}`, 'success'); carregarTabelaReposicao(); }
    else toast('Erro ao salvar', 'danger');
  } catch(e) { toast('Sem conexão', 'danger'); }
}

async function marcarProtocolo(id) {
  if (!confirm('Marcar este item como Protocolo?')) return;
  try {
    const res = await fetch(`${API}/repositor/avisos/${id}`, {
      credentials:'include', method:'PUT',
      headers:{'Content-Type':'application/json'},
      body: JSON.stringify({ situacao:'protocolo', status:'protocolo' })
    });
    if (res.ok) { toast('Marcado como Protocolo', 'success'); carregarTabelaReposicao(); }
    else toast('Erro ao salvar', 'danger');
  } catch(e) { toast('Sem conexão', 'danger'); }
}


function toggleItensColaborador(id) {
  const el = document.getElementById(id);
  if (!el) return;
  el.style.display = el.style.display === 'none' ? 'table-row' : 'none';
}

/* REPOSITOR — fluxo em 3 etapas */

let _todosUsuarios = [];
let _filtroSituacaoRep = '';
let _filtroMobileRep   = '';   // valor do filtro customizado mobile

/* ── Inicialização ─────────────────────────────────────────────────── */
function ativarMobileRep() {
  _wmsAtivarShellMobile('rep-mobile-root', 'rep-tabbar', 'rep-mobile');
  carregarUsuariosParaRep();
  mudarTabRep('separar');
  // Um único timer (se o app for reaberto não empilha outro) e só atualiza com a tela visível.
  if (window._repMobileTimer) clearInterval(window._repMobileTimer);
  window._repMobileTimer = setInterval(() => { if (!document.hidden) agendarAtualizacaoRep(); }, 30000);
}

/* ══════════════════════════════════════════════════════════════════
   ATUALIZAÇÃO DA TELA — um único caminho, sem corrida
   Antes cada evento (socket, timer, ação do próprio usuário) disparava
   várias buscas da mesma lista ao mesmo tempo, e a resposta que chegava
   por último ganhava — mesmo sendo a mais velha. Resultado: a lista
   piscava (vários re-desenhos seguidos) e um item já resolvido voltava
   pra tela com dados antigos.
   ══════════════════════════════════════════════════════════════════ */
let _repRefreshTimer = null, _repRefreshRodando = false, _repRefreshDeNovo = false;
let _repArrastando = false;                // true enquanto o repositor arrasta um card
const _repSeq = {};                        // lista → nº da última busca disparada
let _repSeqBadges = 0;
const _repUltimoHtml = new WeakMap();      // elemento → último HTML que desenhamos nele
const _repGravados = new Map();            // id → { status, ate }: o que ESTE aparelho acabou de gravar

// Registra o status que acabei de gravar no servidor. Se uma resposta velha
// (disparada antes da gravação) chegar depois, o item volta com o status
// antigo — dentro de 10s isso é descartado em vez de "ressuscitar" o card.
function _repGravou(id, status) {
  if (id == null || !status) return;
  _repGravados.set(Number(id), { status, ate: Date.now() + 10000 });
}

function _repFiltrarObsoletos(lista) {
  const agora = Date.now();
  return lista.filter(a => {
    const g = _repGravados.get(Number(a.id));
    if (!g) return true;
    if (agora > g.ate) { _repGravados.delete(Number(a.id)); return true; }
    return a.status === g.status;
  });
}

// Só mexe no DOM quando o conteúdo mudou de verdade (evita piscar, perder
// rolagem e interromper um arraste). Devolve true se redesenhou.
function _repRender(el, html) {
  if (!el) return false;
  if (_repUltimoHtml.get(el) === html) return false;
  if (_repArrastando) return false;
  el.innerHTML = html;
  _repUltimoHtml.set(el, html);
  return true;
}

// Junta várias notificações seguidas (ex.: 3 eventos do socket) numa só atualização.
function agendarAtualizacaoRep() {
  clearTimeout(_repRefreshTimer);
  _repRefreshTimer = setTimeout(_repAtualizarTudo, 300);
}

async function _repAtualizarTudo() {
  if (_repRefreshRodando) { _repRefreshDeNovo = true; return; }
  _repRefreshRodando = true;
  try {
    do {
      _repRefreshDeNovo = false;
      await _repAtualizarUmaVez();
    } while (_repRefreshDeNovo);
  } finally { _repRefreshRodando = false; }
}

async function _repAtualizarUmaVez() {
  const mobile = document.body.classList.contains('rep-mobile');
  // Na mesa só atualiza se a tela de Reposição está aberta (o resto do tempo é gasto à toa)
  if (!mobile && !document.getElementById('pag-reposicao')?.classList.contains('ativa')) return;
  if (!mobile) {
    const fIni = document.getElementById('drep-data-ini');
    const fFim = document.getElementById('drep-data-fim');
    if (fIni && !fIni.value) fIni.value = hojeLocal();   // filtro começa sempre em hoje
    if (fFim && !fFim.value) fFim.value = hojeLocal();
    if (!_todosUsuarios.length) await carregarUsuariosParaRep();
  }
  const aba = mobile
    ? (document.querySelector('.rep-tab.ativo')?.id?.replace('rtab-','') || 'separar')
    : (document.querySelector('#pag-reposicao [id^="d-rtab-"].ativo')?.id?.replace('d-rtab-','') || 'separar');
  // Indicadores/Ranking têm "Carregando..." próprio — redesenhar sozinho faria a tela piscar
  const loader = { separar: carregarRepSeparar, separado: carregarRepSeparado, subiu: carregarRepSubiu, protocolo: carregarRepProtocolo }[aba];
  await Promise.all([loader ? loader(true) : null, _atualizarBadgesRep()]);
}

const _REP_TABS_LIST = ['separar','separado','subiu','protocolo','entrada-manual'];

function mudarTabRep(tab) {
  _wmsAlternarAbaClasse(_REP_TABS_LIST, tab, 'rep-tab-', 'rtab-', (t) => {
    if      (t === 'separar')        carregarRepSeparar();
    else if (t === 'separado')       carregarRepSeparado();
    else if (t === 'subiu')          carregarRepSubiu();
    else if (t === 'protocolo')      carregarRepProtocolo();
    else if (t === 'stats')          carregarStatsRepMobile();
    else if (t === 'entrada-manual') renderizarPagEntradaManual('rep-em-root');
  });
}

/* ── Usuários ──────────────────────────────────────────────────────── */
async function carregarUsuariosParaRep() {
  try {
    const res = await fetch(`${API}/usuarios`, { credentials:'include' });
    _todosUsuarios = res.ok ? await res.json() : [];
  } catch(e) { _todosUsuarios = []; }
}

function optionsUsuarios(selecionado='') {
  const lista = _todosUsuarios
    .filter(u => u.status === 'ativo')
    .sort((a,b) => a.nome.localeCompare(b.nome));
  return `<option value="">— Selecionar —</option>` +
    lista.map(u =>
      `<option value="${u.nome}" ${u.nome===selecionado?'selected':''}>${u.nome}</option>`
    ).join('');
}

function corSituacao(sit) {
  return {
    pendente:'#f59e0b', verificando:'#8b5cf6', buscado:'#3b82f6',
    separado:'#3b82f6', aguardando_abastecer:'#f97316',
    subiu:'#0ea5e9', abastecido:'#10b981',
    protocolo:'#6b7280', devolucao:'#a855f7', nao_encontrado:'#ef4444',
    busca_final:'#dc2626'
  }[sit] || '#6b7280';
}

function labelSituacao(sit) {
  return {
    pendente:'Separar', verificando:'Procurando',
    buscado:'Separado', separado:'Separado',
    aguardando_abastecer:'Aguard. Entregar',
    subiu:'Subiu', abastecido:'Abastecido',
    protocolo:'Protocolo', devolucao:'Devolução',
    nao_encontrado:'Não encontrado', busca_final:'Busca Final'
  }[sit] || sit;
}

/* ══════════════════════════════════════════════════════════════════
   MOBILE — ABAS (Separar / Separado / Subiu / Protocolo / Stats)
══════════════════════════════════════════════════════════════════ */

/* ── Compatibilidade socket-client.js ─────────────────────────────── */
function carregarAvisosMobile() {
  return _repAtualizarTudo();
}

// Contadores das abas (badges e cartões do topo). Uma única consulta leve ao
// servidor, agrupada por status — antes eram 1–2 buscas da TABELA INTEIRA de
// avisos a cada atualização, e a contagem usava `situacao` enquanto as listas
// usam `status`, então os números podiam divergir da lista.
async function _atualizarBadgesRep() {
  const seq = ++_repSeqBadges;
  try {
    // No mobile o filtro de data não existe (repositor precisa ver tudo); na
    // mesa respeita o período escolhido pelo supervisor.
    const q = _repFiltroData();
    const res = await fetch(`${API}/repositor/avisos/contagem${q ? '?' + q.slice(1) : ''}`, { credentials:'include' });
    if (!res.ok) return;
    const { por_status: ps = {} } = await res.json();
    if (seq !== _repSeqBadges) return;   // chegou uma contagem mais nova
    const soma = sts => sts.reduce((t, s) => t + (Number(ps[s]) || 0), 0);
    const n = {
      separar:   soma(['pendente','verificando']),
      separado:  soma(['buscado','separado','aguardando_abastecer']),
      subiu:     soma(['subiu']),
      protocolo: soma(['nao_encontrado','busca_final']),   // mesmas situações da lista "Busca Final"
    };
    const setBdg = (id, v) => {
      const el = document.getElementById(id);
      if (!el) return;
      el.textContent = v;
      el.style.display = v ? 'inline-flex' : 'none';
    };
    const setC = (id, v) => { const e=document.getElementById(id); if(e) e.textContent=v; };
    Object.keys(n).forEach(k => {
      setBdg(`rtab-${k}-badge`,   n[k]);
      setBdg(`d-rtab-${k}-badge`, n[k]);
      setC(`rep-cnt-${k}`,   n[k]);
      setC(`d-rep-cnt-${k}`, n[k]);
    });
  } catch(e) {}
}

/* ── Filtro de data (desktop) ─────────────────────────────────────── */
// Só existe na tela de supervisor (drep-data-ini/fim); no mobile os elementos
// não existem, então a query fica vazia e o repositor continua vendo tudo.
function _repFiltroData() {
  const ini = document.getElementById('drep-data-ini')?.value;
  const fim = document.getElementById('drep-data-fim')?.value;
  let q = '';
  if (ini) q += `&data_ini=${ini}`;
  if (fim) q += `&data_fim=${fim}`;
  return q;
}

function filtrarRepDesk() {
  const activeBtn = document.querySelector('#pag-reposicao [id^="d-rtab-"].ativo');
  const tab = activeBtn?.id?.replace('d-rtab-','') || 'separar';
  mudarTabRepDesk(tab);
  _atualizarBadgesRep();
}

function limparFiltroRepDesk() {
  document.getElementById('drep-data-ini').value = hojeLocal();
  document.getElementById('drep-data-fim').value = hojeLocal();
  filtrarRepDesk();
}

/* ── Carregamento por aba ─────────────────────────────────────────── */
// Busca uma lista (Separar/Separado/Subiu/Busca Final) e desenha nos dois
// containers (celular e mesa). Se chegar uma resposta mais nova antes desta,
// esta é descartada; se nada mudou desde o último desenho, não mexe na tela.
async function _repCarregar(chave, status, idMobile, idDesk, silent, montarHtml, aposDesenhar) {
  const el  = document.getElementById(idMobile);
  const elD = document.getElementById(idDesk);
  if (!el && !elD) return;
  const seq = _repSeq[chave] = (_repSeq[chave] || 0) + 1;
  const erro = () => `<div style="color:#ef4444;text-align:center;padding:24px;font-size:13px">Erro ao carregar — toque atualizar</div>`;
  try {
    const res = await fetch(`${API}/repositor/avisos?status=${status}${_repFiltroData()}`, { credentials:'include' });
    if (!res.ok) throw new Error();
    let av = await res.json();
    if (seq !== _repSeq[chave]) return;
    av = _repFiltrarObsoletos(av);
    const n = av.length;
    const cntEl = document.getElementById(`rep-cnt-${chave}`);
    const bdgEl = document.getElementById(`rtab-${chave}-badge`);
    if (cntEl) cntEl.textContent = n;
    if (bdgEl) { bdgEl.textContent = n; bdgEl.style.display = n ? 'inline-flex' : 'none'; }
    const html = montarHtml(av);
    if (_repRender(el, html)  && aposDesenhar) aposDesenhar(el);
    if (_repRender(elD, html) && aposDesenhar) aposDesenhar(elD);
  } catch(e) {
    if (seq !== _repSeq[chave]) return;
    if (!silent) { _repRender(el, erro()); _repRender(elD, erro()); }
  }
}

function carregarRepSeparar(silent=false) {
  return _repCarregar('separar', 'pendente,verificando', 'rep-lista-separar', 'd-rep-lista-separar', silent, _repHtmlSeparar, _initRepDragReorder);
}

function _repHtmlSeparar(av) {
  const n = av.length;
  let html = '';
  {
    if (!n) {
      html = `<div style="text-align:center;padding:60px 16px"><div style="color:var(--text3);font-size:15px;font-weight:500">Nenhum item para separar</div></div>`;
    } else {
      // Agrupa por código de produto — a ordem (inclusive quem já está
      // buscando) fica a critério do próprio repositor via arrastar;
      // o card de cada item já muda de cor/texto sozinho quando entra
      // em busca (ver renderCardRepSimples, sit === 'verificando').
      const grupos = {};
      av.forEach(a => { const k = a.codigo || ''; if (!grupos[k]) grupos[k] = []; grupos[k].push(a); });
      Object.values(grupos).forEach(itens => {
        const ids = itens.map(a => a.id).join(',');
        let bloco = '';
        if (itens.length > 1) {
          // Cabeçalho do grupo
          bloco += `<div style="background:rgba(251,146,60,.1);border:2px solid var(--orange);border-radius:12px;padding:10px 14px;margin-bottom:4px;display:flex;align-items:center;justify-content:space-between">
            <div>
              <span style="font-size:13px;font-weight:800;color:#c2410c;font-family:'Space Mono',monospace">${itens[0].codigo||'—'}</span>
              <div style="font-size:11px;color:#92400e;margin-top:2px;max-width:220px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${itens[0].descricao||''}</div>
            </div>
            <span style="background:#f97316;color:#fff;border-radius:20px;padding:4px 10px;font-size:11px;font-weight:800;white-space:nowrap">${itens.length} pedidos</span>
          </div>`;
          // Cards individuais levemente recuados
          bloco += itens.map(a => `<div style="margin-left:12px;border-left:3px solid #f97316;padding-left:4px;margin-bottom:2px">${renderCardRepSimples(a,'separar')}</div>`).join('');
          bloco += `<div style="margin-bottom:10px"></div>`;
        } else {
          bloco = renderCardRepSimples(itens[0], 'separar');
        }
        html += _repDragWrap(ids, bloco);
      });
    }
  }
  return html;
}

/* ── Reordenar por arrastar (só aba Separar) — mouse e touch via Pointer Events ── */
function _repDragWrap(ids, innerHtml) {
  return `<div class="rep-drag-block" data-ids="${ids}" style="display:flex;align-items:stretch;gap:2px;margin-bottom:2px">
    <div class="rep-drag-handle" style="display:flex;align-items:center;justify-content:center;width:26px;flex-shrink:0;touch-action:none;cursor:grab;color:var(--text3)">
      <svg width="12" height="18" viewBox="0 0 12 18" fill="currentColor" aria-hidden="true">
        <circle cx="3" cy="3" r="1.6"/><circle cx="9" cy="3" r="1.6"/>
        <circle cx="3" cy="9" r="1.6"/><circle cx="9" cy="9" r="1.6"/>
        <circle cx="3" cy="15" r="1.6"/><circle cx="9" cy="15" r="1.6"/>
      </svg>
    </div>
    <div style="flex:1;min-width:0">${innerHtml}</div>
  </div>`;
}

function _initRepDragReorder(container) {
  if (!container) return;
  container.querySelectorAll('.rep-drag-handle').forEach(handle => {
    handle.onpointerdown = (ev) => _repDragStart(ev, container);
  });
}

function _repDragStart(ev, container) {
  ev.preventDefault();
  const block = ev.currentTarget.closest('.rep-drag-block');
  if (!block) return;
  const blocks = Array.from(container.querySelectorAll('.rep-drag-block'));
  const startIndex = blocks.indexOf(block);
  if (startIndex < 0) return;
  // Mede as posições UMA vez no início — referência fixa durante todo o arraste,
  // evita reflow a cada pixel (era a causa da "travada").
  const rects = blocks.map(b => b.getBoundingClientRect());
  const draggedHeight = rects[startIndex].height + 4; // + gap aproximado entre blocos
  const startY = ev.clientY;
  let currentIndex = startIndex;

  _repArrastando = true;   // enquanto arrasta, atualizações automáticas não redesenham a lista
  block.style.position   = 'relative';
  block.style.zIndex     = '50';
  block.style.opacity    = '.92';
  block.style.background = 'var(--surface)';
  block.style.boxShadow  = '0 4px 14px rgba(0,0,0,.18)';
  block.style.pointerEvents = 'none';
  try { block.setPointerCapture(ev.pointerId); } catch(e) {}
  blocks.forEach(b => { if (b !== block) b.style.transition = 'transform .12s ease'; });

  const onMove = (e) => {
    const dy = e.clientY - startY;
    block.style.transform = `translateY(${dy}px)`;
    const draggedMid = rects[startIndex].top + rects[startIndex].height / 2 + dy;

    let newIndex = currentIndex;
    if (dy > 0) {
      for (let i = currentIndex + 1; i < rects.length; i++) {
        if (draggedMid > rects[i].top + rects[i].height / 2) newIndex = i; else break;
      }
    } else if (dy < 0) {
      for (let i = currentIndex - 1; i >= 0; i--) {
        if (draggedMid < rects[i].top + rects[i].height / 2) newIndex = i; else break;
      }
    }
    if (newIndex !== currentIndex) {
      currentIndex = newIndex;
      blocks.forEach((b, i) => {
        if (b === block) return;
        let shift = 0;
        if (i > startIndex && i <= currentIndex) shift = -draggedHeight;
        else if (i < startIndex && i >= currentIndex) shift = draggedHeight;
        b.style.transform = shift ? `translateY(${shift}px)` : '';
      });
    }
  };

  const onUp = async () => {
    document.removeEventListener('pointermove', onMove);
    document.removeEventListener('pointerup', onUp);
    blocks.forEach(b => { b.style.transition = ''; b.style.transform = ''; });
    block.style.position    = '';
    block.style.zIndex      = '';
    block.style.opacity     = '';
    block.style.background  = '';
    block.style.boxShadow   = '';
    block.style.pointerEvents = '';
    if (currentIndex !== startIndex) {
      if (currentIndex > startIndex) container.insertBefore(block, blocks[currentIndex].nextSibling);
      else container.insertBefore(block, blocks[currentIndex]);
    }
    _repArrastando = false;
    await _repSalvarOrdem(container);
    agendarAtualizacaoRep();   // pega o que mudou no servidor durante o arraste
  };

  document.addEventListener('pointermove', onMove);
  document.addEventListener('pointerup', onUp);
}

async function _repSalvarOrdem(container) {
  const blocks = Array.from(container.querySelectorAll('.rep-drag-block'));
  const ids = [];
  blocks.forEach(b => (b.dataset.ids || '').split(',').forEach(id => { if (id) ids.push(parseInt(id)); }));
  if (!ids.length) return;
  try {
    await fetch(`${API}/repositor/avisos/reordenar`, {
      credentials: 'include', method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ids })
    });
  } catch(e) { toast('Erro ao salvar nova ordem.', 'erro'); }
}

function carregarRepSeparado(silent=false) {
  return _repCarregar('separado', 'buscado,separado,aguardando_abastecer', 'rep-lista-separado', 'd-rep-lista-separado', silent, av => av.length
    ? av.map(a => renderCardRepSimples(a, 'separado')).join('')
    : `<div style="text-align:center;padding:60px 16px"><div style="display:none"><div style="color:var(--text3);font-size:15px;font-weight:500">Nenhum item separado</div></div>`);
}

function carregarRepSubiu(silent=false) {
  return _repCarregar('subiu', 'subiu', 'rep-lista-subiu', 'd-rep-lista-subiu', silent, av => av.length
    ? av.map(a => renderCardRepSimples(a, 'subiu')).join('')
    : `<div style="text-align:center;padding:60px 16px"><div style="font-size:48px;margin-bottom:12px">⬆️</div><div style="color:var(--text3);font-size:15px;font-weight:500">Nenhum item subiu</div></div>`);
}

function carregarRepProtocolo(silent=false) {
  return _repCarregar('protocolo', 'nao_encontrado,busca_final', 'rep-lista-protocolo', 'd-rep-lista-protocolo', silent, av => av.length
    ? av.map(a => renderCardRepSimples(a, 'protocolo')).join('')
    : `<div style="text-align:center;padding:60px 16px"><div style="display:none"><div style="color:var(--text3);font-size:15px;font-weight:500">Nenhum item em protocolo</div></div>`);
}

/* ── Card simplificado por aba ────────────────────────────────────── */
function renderCardRepSimples(a, modo) {
  const sit        = a.situacao || a.status || 'pendente';
  const cor        = corSituacao(sit);
  const nomeLogado = (usuarioAtual?.nome || '').replace(/'/g, "\\'");
  const qtd        = a.quantidade || 1;

  const envio = (a.forma_envio || '').trim();
  // Badge colorido por tipo de entrega
  const envioBdg = (() => {
    if (!envio) return '';
    if (/DRIVE|RETIRADA/i.test(envio))
      return `<span style="background:rgba(201,82,79,.15);color:var(--red);border:1.5px solid rgba(201,82,79,.35);font-size:11px;font-weight:800;padding:2px 9px;border-radius:20px;white-space:nowrap">Drive Thru</span>`;
    if (/PRIME/i.test(envio))
      return `<span style="background:#FEF3C7;color:#92400E;border:1.5px solid #FCD34D;font-size:11px;font-weight:800;padding:2px 9px;border-radius:20px;white-space:nowrap"><i class="ti ti-star-filled" aria-hidden="true"></i> Prime</span>`;
    if (/SEDEX/i.test(envio))
      return `<span style="background:rgba(79,70,229,.15);color:#818CF8;border:1.5px solid rgba(79,70,229,.35);font-size:11px;font-weight:800;padding:2px 9px;border-radius:20px;white-space:nowrap">${envio}</span>`;
    if (/^PAC/i.test(envio))
      return `<span style="background:rgba(87,185,129,.15);color:#4ADE80;border:1.5px solid rgba(87,185,129,.35);font-size:11px;font-weight:800;padding:2px 9px;border-radius:20px;white-space:nowrap">${envio}</span>`;
    if (/MOTOBOY|MOTO/i.test(envio))
      return `<span style="background:rgba(139,92,246,.15);color:#C4B5FD;border:1.5px solid rgba(139,92,246,.35);font-size:11px;font-weight:800;padding:2px 9px;border-radius:20px;white-space:nowrap">${envio}</span>`;
    return `<span style="background:var(--surface2);color:var(--text2);border:1px solid var(--border);font-size:11px;font-weight:700;padding:2px 9px;border-radius:20px;white-space:nowrap">${envio}</span>`;
  })();

  // ── Parse tentativas ────────────────────────────────────────────────
  let _tentArr = [];
  try { _tentArr = Array.isArray(a.tentativas) ? a.tentativas : (a.tentativas ? JSON.parse(a.tentativas) : []); } catch{}
  const _totalTent = a.total_tentativas || 0;

  // ── Badge de tentativas (aparece no topo do card quando há tentativas prévias) ──
  const _turnoIcon = { Manha:'M', Tarde:'T', Noite:'N' };
  const _tentOrdinal = ['', '2ª', '3ª'];
  const _isUltima = _totalTent >= 2; // Noite = última chance
  const _tentBadge = _totalTent > 0 && sit === 'pendente'
    ? `<span style="background:${_isUltima?'rgba(201,82,79,.15)':'rgba(79,70,229,.15)'};color:${_isUltima?'var(--red)':'#818CF8'};border:1px solid ${_isUltima?'rgba(201,82,79,.35)':'rgba(79,70,229,.35)'};font-size:11px;font-weight:700;padding:2px 8px;border-radius:20px;white-space:nowrap">
        ${_isUltima?'Última tentativa':''+(_tentOrdinal[_totalTent]||(_totalTent+1)+'ª')+' tentativa'}
       </span>`
    : '';

  // ── Histórico compacto de tentativas anteriores ──────────────────────
  const _prevFailed = _tentArr.filter(t => t.resultado === 'nao_encontrado');
  const _histTentHtml = _prevFailed.length
    ? `<div style="margin-top:5px;padding:6px 9px;background:rgba(201,82,79,.1);border-radius:7px;border:1px solid rgba(201,82,79,.35)">
        <div style="font-size:11px;font-weight:700;color:var(--red);letter-spacing:.5px;text-transform:uppercase;margin-bottom:4px">Tentativas anteriores</div>
        ${_prevFailed.map(t => `<div style="font-size:11px;color:var(--red);margin-bottom:2px">${t.turno||'?'} · <strong>${t.repositor||'?'}</strong> · ${t.hora_inicio||'?'}${t.hora_fim?' → '+t.hora_fim:''}</div>`).join('')}
      </div>`
    : '';

  let botoes = '';
  if (modo === 'separar') {
    if (sit === 'verificando') {
      // ── Card em busca ativa — mostrar Encontrei / Não encontrei ──────
      const _ultimaTent  = _tentArr[_tentArr.length - 1] || {};
      const _quemBusca   = _ultimaTent.repositor || a.quem_pegou || '?';
      const _isUltima    = _totalTent >= 3;
      botoes = `
        <div style="padding:5px 9px 7px;border-top:1px solid var(--border)">
          <div style="background:${_isUltima?'rgba(201,82,79,.1)':'rgba(79,70,229,.1)'};border:1px solid ${_isUltima?'rgba(201,82,79,.35)':'rgba(79,70,229,.35)'};border-radius:7px;padding:4px 8px;margin-bottom:5px;font-size:11px;color:${_isUltima?'var(--red)':'#818CF8'}">
            <strong>${_quemBusca}</strong> está buscando${_isUltima?' · <span style="color:var(--red);font-weight:800">Última tentativa</span>':''}
          </div>
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px">
            <button onclick="mostrarQtdEncontrada(${a.id},'${nomeLogado}',${a.quantidade||1})"
              style="padding:7px 8px;background:rgba(87,185,129,.15);border:2px solid var(--green);border-radius:8px;color:var(--green);font-weight:700;font-size:12px;cursor:pointer;touch-action:manipulation">
              <i class="ti ti-check" aria-hidden="true"></i> Encontrei
            </button>
            <button onclick="acaoRepTab(${a.id},'e_nao_enc','${nomeLogado}','_smart')"
              style="padding:7px 8px;background:rgba(201,82,79,.15);border:2px solid var(--red);border-radius:8px;color:var(--red);font-weight:700;font-size:12px;cursor:pointer;touch-action:manipulation">
              <i class="ti ti-x" aria-hidden="true"></i> Não encontrei
            </button>
          </div>
        </div>`;
    } else {
      // ── Card pendente — mostrar Iniciar Busca ─────────────────────────
      const _labels = ['1ª tentativa', '2ª tentativa', 'Última tentativa'];
      const _tentLabel = _labels[Math.min(_totalTent, 2)];
      const _isUltima  = _totalTent >= 2;
      botoes = `
        <div style="padding:7px 9px;border-top:1px solid var(--border)">
          <button onclick="iniciarBuscaRep(${a.id},'${nomeLogado}')"
            style="width:100%;padding:9px 10px;background:${_isUltima?'rgba(201,82,79,.15)':'rgba(79,70,229,.15)'};border:2px solid ${_isUltima?'var(--red)':'var(--accent)'};border-radius:8px;color:${_isUltima?'var(--red)':'#818CF8'};font-weight:700;font-size:12px;cursor:pointer;touch-action:manipulation;display:flex;align-items:center;justify-content:center;gap:8px">
            Iniciar Busca <span style="font-size:11px;opacity:.8;font-weight:600">${_tentLabel}</span>
          </button>
          ${_histTentHtml}
        </div>`;
    }
  } else if (modo === 'separado') {
    botoes = `
      <div style="padding:12px 14px;border-top:1px solid var(--border)">
        <button onclick="mostrarQtdSubiu(${a.id},'${nomeLogado}',${qtd},${a.qtd_encontrada||0})"
          style="width:100%;padding:14px;background:rgba(56,189,248,.15);border:2px solid var(--info);border-radius:10px;color:var(--info);font-weight:700;font-size:14px;cursor:pointer;touch-action:manipulation">
          <i class="ti ti-arrow-big-up-lines" aria-hidden="true"></i> Subiu
        </button>
      </div>`;
  } else if (modo === 'subiu') {
    botoes = `
      <div style="padding:12px 14px;border-top:1px solid var(--border)">
        <button onclick="acaoRepTab(${a.id},'e_abastecido','${nomeLogado}','done')"
          style="width:100%;padding:14px;background:rgba(87,185,129,.15);border:2px solid var(--green);border-radius:10px;color:var(--green);font-weight:700;font-size:14px;cursor:pointer;touch-action:manipulation">
          <i class="ti ti-check" aria-hidden="true"></i> Abastecido
        </button>
      </div>`;
  } else if (modo === 'protocolo') {
    if (sit === 'busca_final') {
      // Alguém (o "assistente") já está fazendo a última conferência física —
      // mesmo padrão visual de "está buscando" das tentativas normais.
      botoes = `
        <div style="padding:10px 14px;border-top:1px solid var(--border)">
          <div style="background:rgba(220,38,38,.1);border:1px solid rgba(220,38,38,.35);border-radius:7px;padding:5px 9px;margin-bottom:8px;font-size:11px;color:#dc2626">
            <strong>${a.quem_pegou||'Alguém'}</strong> está fazendo a busca final
          </div>
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px">
            <button onclick="buscaFinalEncontrado(${a.id},'${nomeLogado}')"
              style="padding:9px 8px;background:rgba(87,185,129,.15);border:2px solid var(--green);border-radius:8px;color:var(--green);font-weight:700;font-size:12px;cursor:pointer;touch-action:manipulation">
              <i class="ti ti-check" aria-hidden="true"></i> Encontrei
            </button>
            <button onclick="buscaFinalNaoEncontrado(${a.id},'${nomeLogado}')"
              style="padding:9px 8px;background:rgba(201,82,79,.15);border:2px solid var(--red);border-radius:8px;color:var(--red);font-weight:700;font-size:12px;cursor:pointer;touch-action:manipulation">
              <i class="ti ti-x" aria-hidden="true"></i> Não encontrei
            </button>
          </div>
        </div>`;
    } else {
      // 'nao_encontrado' — ainda esperando alguém pegar pra fazer a última busca.
      botoes = `
        <div style="padding:10px 14px;border-top:1px solid var(--border)">
          <button onclick="iniciarBuscaFinalRep(${a.id},'${nomeLogado}')"
            style="width:100%;padding:11px 10px;background:rgba(220,38,38,.12);border:2px solid #dc2626;border-radius:8px;color:#dc2626;font-weight:700;font-size:12px;cursor:pointer;touch-action:manipulation;display:flex;align-items:center;justify-content:center;gap:8px">
            <i class="ti ti-search" aria-hidden="true"></i> Buscar uma última vez
          </button>
        </div>`;
    }
  }

  // Layout compacto só na aba Separar: código + descrição na mesma linha,
  // horário embutido nos badges — corta ~2 linhas de altura por card.
  const compacto = modo === 'separar';
  const cabecalho = compacto
    ? `<div style="display:flex;align-items:baseline;gap:6px;margin-bottom:3px">
         <span style="font-family:'Space Mono',monospace;font-size:13px;font-weight:700;color:var(--text);flex-shrink:0">${a.codigo||'—'}</span>
         <span style="font-size:11px;color:var(--text2);min-width:0;flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${a.descricao||''}</span>
       </div>`
    : `<div style="font-family:'Space Mono',monospace;font-size:14px;font-weight:700;color:var(--text);margin-bottom:1px">${a.codigo||'—'}</div>
       <div style="font-size:11px;color:var(--text2);margin-bottom:5px;line-height:1.3">${a.descricao||''}</div>`;

  return `
    <div style="background:var(--surface);border:1px solid var(--border);border-left:4px solid ${cor};border-radius:10px;margin-bottom:${compacto?'4':'8'}px;overflow:hidden">
      <div style="padding:${compacto?'7px 9px':'10px 12px'} ${botoes?(compacto?'4':'6'):(compacto?'7':'10')}px">
        ${cabecalho}
        <div style="display:flex;flex-wrap:wrap;gap:4px;align-items:center">
          ${a.numero_pedido?`<span style="background:var(--surface2);border-radius:6px;padding:2px 7px;font-size:11px;color:var(--text2);font-weight:600">${a.numero_pedido}</span>`:''}
          ${a.separador_nome?`<span style="background:var(--surface2);border-radius:6px;padding:2px 7px;font-size:11px;color:var(--text2)">${a.separador_nome}</span>`:''}
          ${(a.qtd_encontrada > 0 && a.qtd_encontrada < qtd)
            ? `<span style="background:rgba(251,146,60,.15);border:1.5px solid rgba(251,146,60,.4);border-radius:6px;padding:2px 7px;font-size:11px;font-weight:800;color:var(--orange)">${a.qtd_encontrada}/${qtd} un</span>`
            : `<span style="background:rgba(201,82,79,.15);border-radius:6px;padding:2px 7px;font-size:11px;font-weight:800;color:var(--red)">${qtd} un</span>`
          }
          ${envioBdg}
          ${a.endereco?`<span style="background:var(--surface2);border-radius:6px;padding:2px 7px;font-size:11px;color:var(--text3)">${a.endereco}</span>`:''}
          ${_tentBadge}
          ${compacto && a.hora_aviso ? `<span style="font-size:11px;color:var(--text3);margin-left:auto;white-space:nowrap">${a.hora_aviso}</span>` : ''}
        </div>
        ${!compacto && a.quem_pegou && modo !== 'separar' ? `<div style="margin-top:4px;font-size:11px;color:var(--text3)"><strong style="color:var(--text2)">${a.quem_pegou}</strong></div>` : ''}
        ${!compacto && a.hora_aviso?`<div style="margin-top:2px;font-size:11px;color:var(--text3)">${a.hora_aviso}${a.data_aviso?' · '+a.data_aviso:''}</div>`:''}
      </div>
      ${botoes}
    </div>`;
}

/* ── Ação rápida por aba ──────────────────────────────────────────── */
async function acaoRepTab(id, acao, nomeLogado, proximaTab, qtd = 0) {
  const body = {};
  if (acao === 'e_separado') {
    body.situacao = 'buscado';        body.status = 'buscado';
    body.quem_pegou = nomeLogado;     body.qtd_encontrada = qtd;
  } else if (acao === 'e_nao_enc') {
    body.situacao = 'nao_encontrado'; body.status = 'nao_encontrado';
    body.quem_pegou = nomeLogado;     body.qtd_encontrada = 0;
  } else if (acao === 'e_subiu') {
    body.situacao = 'subiu';  body.status = 'subiu';
    body.quem_pegou = nomeLogado;
    if (qtd > 0) body.qtd_encontrada = qtd;
  } else if (acao === 'e_abastecido') {
    body.situacao = 'abastecido'; body.status = 'abastecido';
    body.quem_pegou = nomeLogado; body.quem_guardou = nomeLogado;
  }
  try {
    const res = await fetch(`${API}/repositor/avisos/${id}`, {
      credentials:'include', method:'PUT',
      headers:{'Content-Type':'application/json'},
      body: JSON.stringify(body)
    });
    if (res.ok) {
      const data = await res.json().catch(() => ({}));
      _repGravou(id, data?.stFinal || body.status);
      // _smart: backend decide se volta pra fila ou vai pro protocolo
      if (proximaTab === '_smart') {
        const finalStatus = data?.stFinal || 'nao_encontrado';
        if (finalStatus === 'pendente') {
          toast('Voltou para a fila — próximo turno vai buscar.', 'success');
          carregarRepSeparar(); _atualizarBadgesRep();
        } else {
          toast('3ª tentativa — item enviado para Liberação do supervisor.', 'success');
          mudarTabRep('protocolo'); mudarTabRepDesk('protocolo'); _atualizarBadgesRep();
        }
      } else {
        toast('Salvo!', 'success');
        if (proximaTab === 'done') { carregarRepSubiu(); _atualizarBadgesRep(); }
        else if (proximaTab) {
          mudarTabRep(proximaTab);
          mudarTabRepDesk(proximaTab);
          _atualizarBadgesRep();
        }
      }
    } else { toast('Erro ao salvar', 'danger'); }
  } catch(e) { toast('Sem conexão', 'danger'); }
}

/* ── Modal: Quantidade subindo ───────────────────────────────────── */
let _qtdSubiuId = null, _qtdSubiuNome = null, _qtdSubiuNecessaria = 1;

function mostrarQtdSubiu(id, nomeLogado, qtdNecessaria, qtdJaEncontrada) {
  _qtdSubiuId         = id;
  _qtdSubiuNome       = nomeLogado;
  _qtdSubiuNecessaria = qtdNecessaria;
  const sub = document.getElementById('modal-qtd-subiu-sub');
  if (sub) sub.textContent = `Pedido precisa de ${qtdNecessaria} un.`;
  const inp = document.getElementById('modal-qtd-subiu-val');
  if (inp) {
    inp.value = qtdJaEncontrada > 0 ? qtdJaEncontrada : qtdNecessaria;
    inp.setAttribute('max', qtdNecessaria);
  }
  _subiuAtualizarAviso();
  const modal = document.getElementById('modal-qtd-subiu');
  if (modal) modal.style.display = 'flex';
  setTimeout(() => inp?.select(), 120);
}

function _subiuAtualizarAviso() {
  const inp  = document.getElementById('modal-qtd-subiu-val');
  const aviso= document.getElementById('modal-qtd-subiu-aviso');
  if (!inp || !aviso) return;
  const qtd = parseInt(inp.value) || 0;
  aviso.style.display = (qtd < _qtdSubiuNecessaria && qtd > 0) ? '' : 'none';
}

function _subiu_menos() {
  const inp = document.getElementById('modal-qtd-subiu-val');
  if (inp) { inp.value = Math.max(1, (parseInt(inp.value)||1) - 1); _subiuAtualizarAviso(); }
}

function _subiu_mais() {
  const inp = document.getElementById('modal-qtd-subiu-val');
  if (inp) { inp.value = Math.min(_qtdSubiuNecessaria, (parseInt(inp.value)||0) + 1); _subiuAtualizarAviso(); }
}

function _cancelarQtdSubiu() {
  const modal = document.getElementById('modal-qtd-subiu');
  if (modal) modal.style.display = 'none';
  _qtdSubiuId = null; _qtdSubiuNome = null;
}

async function _confirmarQtdSubiu() {
  const inp = document.getElementById('modal-qtd-subiu-val');
  const qtd = Math.max(1, parseInt(inp?.value) || 1);
  const modal = document.getElementById('modal-qtd-subiu');
  if (modal) modal.style.display = 'none';
  if (_qtdSubiuId !== null) {
    await acaoRepTab(_qtdSubiuId, 'e_subiu', _qtdSubiuNome, 'subiu', qtd);
  }
  _qtdSubiuId = null; _qtdSubiuNome = null;
}

/* ── Modal: Quantidade encontrada ───────────────────────────────── */
let _qtdEncId = null, _qtdEncNome = null;

function mostrarQtdEncontrada(id, nomeLogado, qtdNecessaria) {
  _qtdEncId = id; _qtdEncNome = nomeLogado;
  const sub = document.getElementById('modal-qtd-enc-sub');
  if (sub) sub.textContent = `Pedido precisa de ${qtdNecessaria} un.`;
  const inp = document.getElementById('modal-qtd-enc-val');
  if (inp) { inp.value = qtdNecessaria; inp.setAttribute('data-necessaria', qtdNecessaria); }
  const modal = document.getElementById('modal-qtd-enc');
  if (modal) modal.style.display = 'flex';
  setTimeout(() => inp?.select(), 120);
}

function _cancelarQtdEnc() {
  const modal = document.getElementById('modal-qtd-enc');
  if (modal) modal.style.display = 'none';
  _qtdEncId = null; _qtdEncNome = null;
}

async function _confirmarQtdEnc() {
  const inp = document.getElementById('modal-qtd-enc-val');
  const qtd = Math.max(1, parseInt(inp?.value) || 1);
  const modal = document.getElementById('modal-qtd-enc');
  if (modal) modal.style.display = 'none';
  if (_qtdEncId !== null) {
    await acaoRepTab(_qtdEncId, 'e_separado', _qtdEncNome, 'separado', qtd);
  }
  _qtdEncId = null; _qtdEncNome = null;
}

/* ── Iniciar Busca (nova tentativa) ──────────────────────────────── */
async function iniciarBuscaRep(id, nomeLogado) {
  try {
    const res = await fetch(`${API}/repositor/avisos/${id}/iniciar-busca`, {
      credentials:'include', method:'PUT',
      headers:{'Content-Type':'application/json'},
      body: JSON.stringify({ repositor_nome: nomeLogado })
    });
    if (res.ok) {
      const data = await res.json().catch(() => ({}));
      _repGravou(id, 'verificando');
      toast(`Busca iniciada! (tentativa ${data.tentativa||'?'})`, 'success');
      carregarRepSeparar();
      _atualizarBadgesRep();
    } else { toast('Erro ao iniciar busca', 'danger'); }
  } catch(e) { toast('Sem conexão', 'danger'); }
}

/* ── Busca final — última conferência antes de confirmar a falta ───── */
async function iniciarBuscaFinalRep(id, nomeLogado) {
  try {
    const res = await fetch(`${API}/repositor/avisos/${id}/busca-final/iniciar`, {
      credentials:'include', method:'PUT',
      headers:{'Content-Type':'application/json'},
      body: JSON.stringify({ repositor_nome: nomeLogado })
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok) { _repGravou(id, 'busca_final'); toast('Busca final iniciada!', 'success'); carregarRepProtocolo(); _atualizarBadgesRep(); }
    else { toast(data.erro || 'Erro ao iniciar busca final', 'danger'); }
  } catch(e) { toast('Sem conexão', 'danger'); }
}

function buscaFinalEncontrado(id, nomeLogado) {
  wmsConfirm({
    titulo: 'Encontrou o item?',
    sub: 'Marca como resolvido — não volta mais pro separador, considera entregue.',
    btnOk: 'Sim, encontrei',
  }, async () => {
    try {
      const res = await fetch(`${API}/repositor/avisos/${id}/busca-final/encontrado`, {
        credentials:'include', method:'PUT',
        headers:{'Content-Type':'application/json'},
        body: JSON.stringify({ repositor_nome: nomeLogado })
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) { _repGravou(id, 'abastecido'); toast('Resolvido!', 'success'); carregarRepProtocolo(); _atualizarBadgesRep(); }
      else { toast(data.erro || 'Erro ao registrar', 'danger'); }
    } catch(e) { toast('Sem conexão', 'danger'); }
  });
}

function buscaFinalNaoEncontrado(id, nomeLogado) {
  wmsConfirm({
    titulo: 'Confirmar falta definitiva?',
    sub: 'Essa é a última busca — não dá pra desfazer depois. O item fecha em protocolo.',
    btnOk: 'Confirmar falta',
    btnOkClass: 'btn-danger',
  }, async () => {
    try {
      const res = await fetch(`${API}/repositor/avisos/${id}/busca-final/nao-encontrado`, {
        credentials:'include', method:'PUT',
        headers:{'Content-Type':'application/json'},
        body: JSON.stringify({ repositor_nome: nomeLogado })
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) { _repGravou(id, 'protocolado'); toast('Falta confirmada.', 'success'); carregarRepProtocolo(); _atualizarBadgesRep(); }
      else { toast(data.erro || 'Erro ao registrar', 'danger'); }
    } catch(e) { toast('Sem conexão', 'danger'); }
  });
}

/* ── Exportar Excel de Tentativas (análise estratégica) ─────────── */
async function exportarTentativasExcel() {
  try {
    const sIni = document.getElementById('rep-stats-ini')?.value || '';
    const sFim = document.getElementById('rep-stats-fim')?.value || '';
    const sParams = new URLSearchParams();
    if (sIni) sParams.set('data_ini', sIni);
    if (sFim)  sParams.set('data_fim', sFim);
    const res = await fetch(`${API}/repositor/avisos${sParams.toString()?'?'+sParams.toString():''}`, { credentials:'include' });
    const avisos = res.ok ? await res.json() : [];

    // Filtra apenas itens com pelo menos 1 tentativa registrada
    const comTent = avisos.filter(a => {
      try {
        const t = Array.isArray(a.tentativas) ? a.tentativas : JSON.parse(a.tentativas||'[]');
        return t.length > 0;
      } catch{ return false; }
    });

    if (!comTent.length) { toast('Nenhum item com tentativas registradas no período', 'danger'); return; }

    const fmtData = d => { const m=String(d||'').match(/^(\d{4})-(\d{2})-(\d{2})$/); return m?`${m[3]}/${m[2]}/${m[1]}`:d||''; };
    const calcMin = (t1, t2) => {
      if (!t1 || !t2) return '';
      try {
        const [h1,m1] = t1.split(':').map(Number);
        const [h2,m2] = t2.split(':').map(Number);
        let mins = (h2*60+m2) - (h1*60+m1);
        if (mins < 0) mins += 1440; // cruzou meia-noite
        return mins;
      } catch{ return ''; }
    };

    const wb = XLSX.utils.book_new();

    /* ── Aba 1: Timeline por item ──────────────────────────────────── */
    const timelineRows = [[
      'DATA','CÓDIGO','PRODUTO','PEDIDO','SEPARADOR','HORA AVISO',
      'T1 REPOSITOR','T1 TURNO','T1 INÍCIO','T1 FIM','T1 MIN','T1 RESULTADO',
      'T2 REPOSITOR','T2 TURNO','T2 INÍCIO','T2 FIM','T2 MIN','T2 RESULTADO',
      'T3 REPOSITOR','T3 TURNO','T3 INÍCIO','T3 FIM','T3 MIN','T3 RESULTADO',
      'HORA PROTOCOLO','STATUS FINAL','ESPERA TOTAL (min)'
    ]];

    comTent.forEach(a => {
      const t = (() => { try { return Array.isArray(a.tentativas) ? a.tentativas : JSON.parse(a.tentativas||'[]'); } catch{ return []; } })();
      const t1=t[0]||{}, t2=t[1]||{}, t3=t[2]||{};
      const espera = calcMin(a.hora_aviso, a.hora_protocolo||a.hora_reposto);
      timelineRows.push([
        fmtData(a.data_aviso), a.codigo||'', a.descricao||'', a.numero_pedido||'', a.separador_nome||'', a.hora_aviso||'',
        t1.repositor||'', t1.turno||'', t1.hora_inicio||'', t1.hora_fim||'', t1.hora_inicio&&t1.hora_fim?calcMin(t1.hora_inicio,t1.hora_fim):'', t1.resultado||'',
        t2.repositor||'', t2.turno||'', t2.hora_inicio||'', t2.hora_fim||'', t2.hora_inicio&&t2.hora_fim?calcMin(t2.hora_inicio,t2.hora_fim):'', t2.resultado||'',
        t3.repositor||'', t3.turno||'', t3.hora_inicio||'', t3.hora_fim||'', t3.hora_inicio&&t3.hora_fim?calcMin(t3.hora_inicio,t3.hora_fim):'', t3.resultado||'',
        a.hora_protocolo||'', a.situacao||a.status||'', typeof espera==='number'?espera:''
      ]);
    });

    const wsTimeline = XLSX.utils.aoa_to_sheet(timelineRows);
    wsTimeline['!cols'] = [
      {wch:12},{wch:18},{wch:35},{wch:12},{wch:22},{wch:9},
      {wch:22},{wch:8},{wch:8},{wch:8},{wch:8},{wch:14},
      {wch:22},{wch:8},{wch:8},{wch:8},{wch:8},{wch:14},
      {wch:22},{wch:8},{wch:8},{wch:8},{wch:8},{wch:14},
      {wch:10},{wch:16},{wch:18}
    ];
    XLSX.utils.book_append_sheet(wb, wsTimeline, 'Timeline Tentativas');

    /* ── Aba 2: Por Turno ──────────────────────────────────────────── */
    const turnoStats = {};
    comTent.forEach(a => {
      const t = (() => { try { return Array.isArray(a.tentativas) ? a.tentativas : JSON.parse(a.tentativas||'[]'); } catch{ return []; } })();
      t.forEach(tent => {
        const trn = tent.turno || 'Desconhecido';
        if (!turnoStats[trn]) turnoStats[trn] = {tentativas:0,encontrados:0,nao_enc:0,total_min:0,cnt_tempo:0};
        turnoStats[trn].tentativas++;
        if (tent.resultado==='encontrado')    turnoStats[trn].encontrados++;
        if (tent.resultado==='nao_encontrado') turnoStats[trn].nao_enc++;
        if (tent.hora_inicio && tent.hora_fim) {
          const m = calcMin(tent.hora_inicio, tent.hora_fim);
          if (typeof m==='number' && m>=0) { turnoStats[trn].total_min+=m; turnoStats[trn].cnt_tempo++; }
        }
      });
    });
    const turnoRows = [['TURNO','TOTAL TENTATIVAS','ENCONTRADOS','NÃO ENCONTRADO','TAXA SUCESSO (%)','TEMPO MÉDIO BUSCA (min)']];
    ['Manha','Tarde','Noite','Desconhecido'].forEach(trn => {
      const s = turnoStats[trn];
      if (!s) return;
      const taxa = s.tentativas>0 ? Math.round((s.encontrados/s.tentativas)*100) : 0;
      const media = s.cnt_tempo>0 ? Math.round(s.total_min/s.cnt_tempo) : '';
      turnoRows.push([trn, s.tentativas, s.encontrados, s.nao_enc, taxa, media]);
    });
    const wsTurno = XLSX.utils.aoa_to_sheet(turnoRows);
    wsTurno['!cols'] = [{wch:14},{wch:18},{wch:14},{wch:18},{wch:18},{wch:22}];
    XLSX.utils.book_append_sheet(wb, wsTurno, 'Por Turno');

    /* ── Aba 3: Por Repositor ────────────────────────────────────── */
    const repStats = {};
    comTent.forEach(a => {
      const t = (() => { try { return Array.isArray(a.tentativas) ? a.tentativas : JSON.parse(a.tentativas||'[]'); } catch{ return []; } })();
      t.forEach(tent => {
        const nome = tent.repositor || 'Desconhecido';
        if (!repStats[nome]) repStats[nome] = {tentativas:0,encontrados:0,nao_enc:0,total_min:0,cnt_tempo:0};
        repStats[nome].tentativas++;
        if (tent.resultado==='encontrado')     repStats[nome].encontrados++;
        if (tent.resultado==='nao_encontrado') repStats[nome].nao_enc++;
        if (tent.hora_inicio && tent.hora_fim) {
          const m = calcMin(tent.hora_inicio, tent.hora_fim);
          if (typeof m==='number' && m>=0) { repStats[nome].total_min+=m; repStats[nome].cnt_tempo++; }
        }
      });
    });
    const repRows = [['REPOSITOR','TOTAL TENTATIVAS','ENCONTRADOS','NÃO ENCONTRADO','TAXA SUCESSO (%)','TEMPO MÉDIO BUSCA (min)']];
    Object.entries(repStats)
      .sort((a,b)=>b[1].tentativas-a[1].tentativas)
      .forEach(([nome,s]) => {
        const taxa = s.tentativas>0 ? Math.round((s.encontrados/s.tentativas)*100) : 0;
        const media = s.cnt_tempo>0 ? Math.round(s.total_min/s.cnt_tempo) : '';
        repRows.push([nome, s.tentativas, s.encontrados, s.nao_enc, taxa, media]);
      });
    const wsRep = XLSX.utils.aoa_to_sheet(repRows);
    wsRep['!cols'] = [{wch:28},{wch:18},{wch:14},{wch:18},{wch:18},{wch:22}];
    XLSX.utils.book_append_sheet(wb, wsRep, 'Por Repositor');

    const fmtFile = d => { const m=String(d||'').match(/^(\d{4})-(\d{2})-(\d{2})$/); return m?`${m[3]}-${m[2]}-${m[1]}`:d||new Date().toLocaleDateString('pt-BR').replace(/\//g,'-'); };
    const periodo = sIni&&sFim ? `_${fmtFile(sIni)}_ate_${fmtFile(sFim)}` : `_${new Date().toLocaleDateString('pt-BR').replace(/\//g,'-')}`;
    XLSX.writeFile(wb, `analise_tentativas${periodo}.xlsx`);
    toast('Excel exportado!', 'success');
  } catch(e) { toast('Erro ao exportar: '+e.message, 'danger'); }
}

/* ── Funções legadas (dropdown) mantidas para compatibilidade ─────── */
function toggleFiltroRepMobile(e) {
  e && e.stopPropagation();
  const drop = document.getElementById('m-rep-fdrop');
  const seta = document.getElementById('m-rep-fseta');
  const box  = document.getElementById('m-rep-fbox');
  const open = drop?.style.display !== 'none';
  if (drop) drop.style.display = open ? 'none' : 'block';
  if (seta) seta.style.transform = open ? '' : 'rotate(180deg)';
  if (box)  box.style.borderColor = open ? 'var(--border)' : 'var(--accent)';
}
function escolherFiltroRepMobile(val, label, el) {
  _filtroMobileRep = val;
  const valEl = document.getElementById('m-rep-fval');
  const drop  = document.getElementById('m-rep-fdrop');
  const seta  = document.getElementById('m-rep-fseta');
  const box   = document.getElementById('m-rep-fbox');
  if (valEl) valEl.textContent = label;
  if (drop)  drop.style.display = 'none';
  if (seta)  seta.style.transform = '';
  if (box)   box.style.borderColor = 'var(--border)';
  document.querySelectorAll('.m-rfopt').forEach(o => o.classList.remove('ativo'));
  if (el) el.classList.add('ativo');
  carregarAvisosMobile();
}

function renderCardMobile(a) {
  const sit          = a.situacao || a.status || 'pendente';
  const nomeLogado   = usuarioAtual?.nome || '';
  const qtdSolic     = a.quantidade || 1;
  const cor          = corSituacao(sit);

  // Parse historico com segurança
  let hist = [];
  try { hist = Array.isArray(a.historico) ? a.historico : (a.historico ? JSON.parse(a.historico) : []); } catch{}

  // ── Badge de status ──
  const BADGES = {
    pendente:            `<span style="background:rgba(224,168,62,.15);color:var(--amber);border:1px solid rgba(224,168,62,.35);font-size:11px;font-weight:700;padding:4px 12px;border-radius:20px">⏳ Separar</span>`,
    verificando:         `<span style="background:rgba(139,92,246,.15);color:var(--indigo);border:1px solid rgba(139,92,246,.35);font-size:11px;font-weight:700;padding:4px 12px;border-radius:20px">🔍 Procurando</span>`,
    buscado:             `<span style="background:rgba(79,70,229,.15);color:#818CF8;border:1px solid rgba(79,70,229,.35);font-size:11px;font-weight:700;padding:4px 12px;border-radius:20px">Separado</span>`,
    separado:            `<span style="background:rgba(79,70,229,.15);color:#818CF8;border:1px solid rgba(79,70,229,.35);font-size:11px;font-weight:700;padding:4px 12px;border-radius:20px">Separado</span>`,
    aguardando_abastecer:`<span style="background:rgba(251,146,60,.15);color:var(--orange);border:1px solid rgba(251,146,60,.35);font-size:11px;font-weight:700;padding:4px 12px;border-radius:20px">Aguardando</span>`,
    subiu:               `<span style="background:rgba(56,189,248,.15);color:var(--info);border:1px solid rgba(56,189,248,.35);font-size:11px;font-weight:700;padding:4px 12px;border-radius:20px">⬆️ Subiu</span>`,
    abastecido:          `<span style="background:rgba(87,185,129,.15);color:var(--green);border:1px solid rgba(87,185,129,.35);font-size:11px;font-weight:700;padding:4px 12px;border-radius:20px">Abastecido</span>`,
    protocolo:           `<span style="background:var(--surface2);color:var(--text2);border:1px solid var(--border);font-size:11px;font-weight:700;padding:4px 12px;border-radius:20px">Protocolo</span>`,
    devolucao:           `<span style="background:rgba(139,92,246,.15);color:var(--indigo);border:1px solid rgba(139,92,246,.35);font-size:11px;font-weight:700;padding:4px 12px;border-radius:20px">↩️ Devolução</span>`,
    nao_encontrado:      `<span style="background:rgba(201,82,79,.15);color:var(--red);border:1px solid rgba(201,82,79,.35);font-size:11px;font-weight:700;padding:4px 12px;border-radius:20px">Não encontrado</span>`,
  };
  const badge = BADGES[sit] || `<span style="font-size:11px;font-weight:700;padding:4px 12px;border-radius:20px;background:${cor}22;color:${cor}">${labelSituacao(sit)}</span>`;

  // ── ENVIO badge ──
  const envio = (a.forma_envio || '').trim();
  // Badge colorido por tipo de entrega
  const envioBdg = (() => {
    if (!envio) return '';
    if (/DRIVE|RETIRADA/i.test(envio))
      return `<span style="background:rgba(201,82,79,.15);color:var(--red);border:1.5px solid rgba(201,82,79,.35);font-size:11px;font-weight:800;padding:2px 9px;border-radius:20px;white-space:nowrap">Drive Thru</span>`;
    if (/PRIME/i.test(envio))
      return `<span style="background:#FEF3C7;color:#92400E;border:1.5px solid #FCD34D;font-size:11px;font-weight:800;padding:2px 9px;border-radius:20px;white-space:nowrap"><i class="ti ti-star-filled" aria-hidden="true"></i> Prime</span>`;
    if (/SEDEX/i.test(envio))
      return `<span style="background:rgba(79,70,229,.15);color:#818CF8;border:1.5px solid rgba(79,70,229,.35);font-size:11px;font-weight:800;padding:2px 9px;border-radius:20px;white-space:nowrap">${envio}</span>`;
    if (/^PAC/i.test(envio))
      return `<span style="background:rgba(87,185,129,.15);color:#4ADE80;border:1.5px solid rgba(87,185,129,.35);font-size:11px;font-weight:800;padding:2px 9px;border-radius:20px;white-space:nowrap">${envio}</span>`;
    if (/MOTOBOY|MOTO/i.test(envio))
      return `<span style="background:rgba(139,92,246,.15);color:#C4B5FD;border:1.5px solid rgba(139,92,246,.35);font-size:11px;font-weight:800;padding:2px 9px;border-radius:20px;white-space:nowrap">${envio}</span>`;
    return `<span style="background:var(--surface2);color:var(--text2);border:1px solid var(--border);font-size:11px;font-weight:700;padding:2px 9px;border-radius:20px;white-space:nowrap">${envio}</span>`;
  })();

  // ── Progress stepper ──
  const STEPS = [
    {k:'pendente',label:'Separar'},
    {k:'verificando',label:'Procurando'},
    {k:'buscado',label:'Separado'},
    {k:'aguardando_abastecer',label:'Aguard.'},
    {k:'subiu',label:'Subiu'},
    {k:'abastecido',label:'Abast.'},
  ];
  const STEP_IDX = {pendente:0,verificando:1,buscado:2,separado:2,aguardando_abastecer:3,subiu:4,abastecido:5};
  const isFinal  = ['protocolo','devolucao','nao_encontrado'].includes(sit);
  const curStep  = isFinal ? STEPS.length : (STEP_IDX[sit] ?? 0);

  const stepperHtml = `
    <div style="display:flex;align-items:flex-end;margin:10px 0 4px;overflow-x:auto;padding-bottom:2px">
      ${STEPS.map((st, i) => {
        const done   = i < curStep;
        const active = i === curStep;
        const dc = done ? '#10b981' : active ? cor : 'var(--border)';
        const tc = done ? '#10b981' : active ? cor : 'var(--text3)';
        return `<div style="display:flex;align-items:flex-end;flex-shrink:0">
          <div style="display:flex;flex-direction:column;align-items:center;gap:3px">
            <span style="font-size:11px;color:${tc};font-weight:${active?'800':'500'};white-space:nowrap;line-height:1">${st.label}</span>
            <div style="width:${active?11:7}px;height:${active?11:7}px;border-radius:50%;background:${dc};${active?`outline:3px solid ${cor}44`:''};transition:all .2s"></div>
          </div>
          ${i<STEPS.length-1?`<div style="width:22px;height:1.5px;background:${done?'#10b981':'var(--border)'};margin-bottom:5px;flex-shrink:0"></div>`:''}
        </div>`;
      }).join('')}
      ${isFinal ? `<div style="display:flex;align-items:flex-end;flex-shrink:0">
        <div style="width:22px;height:1.5px;background:${cor};margin-bottom:5px"></div>
        <div style="display:flex;flex-direction:column;align-items:center;gap:3px">
          <span style="font-size:11px;color:${cor};font-weight:800;white-space:nowrap">${labelSituacao(sit).replace(/^[^\s]+\s/,'')}</span>
          <div style="width:11px;height:11px;border-radius:50%;background:${cor};outline:3px solid ${cor}44"></div>
        </div>
      </div>` : ''}
    </div>`;

  // ── Histórico ──
  const histHtml = hist.length ? `
    <div style="margin-top:8px;padding-top:8px;border-top:1px solid var(--border)">
      <div style="font-size:11px;font-weight:700;color:var(--text3);letter-spacing:1px;text-transform:uppercase;margin-bottom:5px">Histórico</div>
      ${hist.map(h => `
        <div style="display:flex;align-items:center;gap:7px;padding:3px 0;font-size:11px">
          <span style="font-family:'Space Mono',monospace;font-size:11px;color:var(--text3);white-space:nowrap">${h.hora||'—'}</span>
          <span style="font-weight:600;color:var(--text);flex:1;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${h.usuario||'—'}</span>
          <span style="font-size:11px;font-weight:700;color:${corSituacao(h.acao)};background:${corSituacao(h.acao)}18;padding:1px 8px;border-radius:20px;white-space:nowrap">${labelSituacao(h.acao)}</span>
        </div>`).join('')}
    </div>` : '';

  // ── Obs ──
  const obsRedundante = (a.obs||'').startsWith('Falta total');
  const obsExtra = !obsRedundante && a.obs
    ? `<div style="margin-top:6px;font-size:11px;color:var(--text3);background:var(--surface2);border-radius:8px;padding:5px 10px">${a.obs}</div>`
    : '';

  // ── Botões de ação ──
  // ── Dropdown de etapas ──
  const ETAPAS_DROP = [
    { acao:'e_verificando', ico:'🔍', lbl:'Procurando',    cor:'#8b5cf6' },
    { acao:'e_separado',    ico:'', lbl:'Separado',        cor:'#3b82f6' },
    { acao:'e_subiu',       ico:'⬆️', lbl:'Subiu',           cor:'#0ea5e9' },
    { acao:'e_abastecido',  ico:'', lbl:'Abastecido',      cor:'#10b981' },
    { acao:'e_protocolo',   ico:'', lbl:'Protocolo',       cor:'#6b7280' },
    { acao:'e_devolucao',   ico:'↩️', lbl:'Devolução',       cor:'#a855f7' },
    { acao:'e_nao_enc',     ico:'', lbl:'Não encontrado',  cor:'#ef4444' },
  ];

  const dropEtapas = `
    <div style="position:relative" id="rep-ewrap-${a.id}">
      <div onclick="toggleEtapaDrop(${a.id},event)"
        style="display:flex;align-items:center;justify-content:space-between;padding:13px 16px;background:var(--surface2);border:2px solid var(--accent);border-radius:12px;cursor:pointer;transition:border-color .2s" id="rep-ebox-${a.id}">
        <span style="font-size:14px;font-weight:600;color:var(--text)" id="rep-eval-${a.id}">Registrar etapa...</span>
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" id="rep-eseta-${a.id}" style="color:var(--accent);transition:transform .2s;flex-shrink:0"><polyline points="6 9 12 15 18 9"/></svg>
      </div>
      <div id="rep-edrop-${a.id}"
        style="display:none;position:absolute;left:0;right:0;top:calc(100% + 2px);background:var(--surface);border:2px solid var(--accent);border-radius:12px;z-index:300;overflow:hidden;box-shadow:0 8px 28px rgba(0,0,0,.15)">
        ${ETAPAS_DROP.map(et => `
          <div onclick="selecionarEtapaRep(${a.id},'${et.acao}','${nomeLogado}',this,event)"
            style="display:flex;align-items:center;gap:12px;padding:13px 16px;cursor:pointer;border-bottom:1px solid var(--border);transition:background .12s"
            onmouseover="this.style.background='var(--surface2)'" onmouseout="this.style.background=''">
            <span style="font-size:18px;width:22px;text-align:center;flex-shrink:0">${et.ico}</span>
            <span style="font-size:14px;font-weight:600;color:${et.cor};flex:1">${et.lbl}</span>
          </div>`).join('')}
      </div>
    </div>`;

  let botoesEtapa = '';
  // 'subiu' foi removido do finalStates para permitir que outro colaborador registre 'abastecido'
  const finalStates = ['abastecido','protocolo','devolucao','nao_encontrado'];

  if (sit === 'subiu') {
    // Etapa intermediária: alguém trouxe o item, outro precisa guardar
    botoesEtapa = `
      <div style="border-top:1px solid var(--border);padding:12px 0 0">
        <div style="background:rgba(56,189,248,.1);border:1px solid rgba(56,189,248,.35);border-radius:10px;padding:9px 12px;margin-bottom:10px;font-size:12px;color:var(--info)">
          ⬆️ <strong>${a.quem_pegou||'—'}</strong> trouxe o item — quem vai guardar no estoque?
        </div>
        ${dropEtapas}
      </div>`;
  } else if (!finalStates.includes(sit)) {
    // Quantidade + dropdown para todos os estados ativos
    botoesEtapa = `
      <div style="border-top:1px solid var(--border);padding:12px 0 0">
        ${sit === 'aguardando_abastecer' ? `
          <div style="background:rgba(251,146,60,.1);border:1px solid rgba(251,146,60,.35);border-radius:10px;padding:9px 12px;margin-bottom:10px;font-size:12px;color:var(--orange)">
            <strong>${a.quem_pegou||'—'}</strong> separou ${a.qtd_encontrada||qtdSolic} de ${qtdSolic} un. Aguardando entrega.
          </div>` : `
          <div style="display:flex;align-items:center;gap:10px;margin-bottom:12px">
            <span style="font-size:12px;color:var(--text3);white-space:nowrap">Qtd encontrada:</span>
            <div style="display:flex;align-items:center;gap:6px">
              <button onclick="this.nextElementSibling.value=Math.max(0,+this.nextElementSibling.value-1)" style="width:32px;height:32px;border:1.5px solid var(--border);border-radius:8px;background:var(--surface2);font-size:18px;cursor:pointer;color:var(--text);line-height:1">−</button>
              <input type="number" id="qtd-${a.id}" min="0" max="${qtdSolic}" value="${a.qtd_encontrada||qtdSolic}" style="width:56px;padding:4px 8px;border:1.5px solid var(--border);border-radius:8px;background:var(--surface2);color:var(--text);font-size:18px;font-weight:700;text-align:center">
              <button onclick="this.previousElementSibling.value=Math.min(${qtdSolic},+this.previousElementSibling.value+1)" style="width:32px;height:32px;border:1.5px solid var(--border);border-radius:8px;background:var(--surface2);font-size:18px;cursor:pointer;color:var(--text);line-height:1">+</button>
              <span style="font-size:12px;color:var(--text3)">de ${qtdSolic}</span>
            </div>
          </div>`}
        ${dropEtapas}
      </div>`;
  } else {
    // Estado final (abastecido, protocolo, devolucao, nao_encontrado) — mostra quem fez o quê
    const tem = a.quem_guardou || a.quem_pegou;
    botoesEtapa = tem ? `
      <div style="border-top:1px solid var(--border);padding-top:8px;display:flex;gap:14px;font-size:12px;color:var(--text3)">
        ${a.quem_pegou  ? `<strong style="color:var(--text)">${a.quem_pegou}</strong>` : ''}
        ${a.quem_guardou? `<strong style="color:var(--text)">${a.quem_guardou}</strong>` : ''}
      </div>` : '';
  }

  return `
    <div style="background:var(--surface);border:1px solid var(--border);border-left:4px solid ${cor};border-radius:14px;margin-bottom:10px;overflow:visible">
      <div style="padding:14px">
        <!-- Linha 1: código + badge -->
        <div style="display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:6px">
          <div style="flex:1;min-width:0;margin-right:8px">
            <div style="font-family:'Space Mono',monospace;font-size:16px;font-weight:700;color:var(--text);line-height:1.2">${a.codigo||'—'}</div>
            <div style="font-size:12px;color:var(--text2);margin-top:2px;line-height:1.4">${a.descricao||''}</div>
          </div>
          ${badge}
        </div>
        <!-- Linha 2: tags (envio, qtd, endereço) -->
        <div style="display:flex;flex-wrap:wrap;gap:5px;align-items:center;margin-bottom:6px">
          ${envioBdg}
          <span style="background:rgba(201,82,79,.15);border-radius:8px;padding:3px 10px;font-size:12px;font-weight:800;color:var(--red)">${qtdSolic} un em falta</span>
          <span style="background:var(--surface2);border-radius:8px;padding:3px 10px;font-size:11px;color:var(--text2)">${a.endereco||'—'}</span>
        </div>
        <!-- Linha 3: separador + hora -->
        <div style="display:flex;gap:10px;font-size:11px;color:var(--text3);align-items:center">
          ${a.separador_nome?`<span><strong style="color:var(--text2)">${a.separador_nome}</strong></span>`:''}
          ${a.hora_aviso?`<span>${a.hora_aviso}</span>`:''}
          ${a.data_aviso?`<span style="font-size:11px">${fmtData(a.data_aviso)}</span>`:''}
        </div>
        <!-- Stepper de etapas -->
        ${stepperHtml}
        ${obsExtra}
        <!-- Histórico de ações -->
        ${histHtml}
      </div>
      ${botoesEtapa?`<div style="padding:0 14px 14px">${botoesEtapa}</div>`:''}
    </div>`;
}

/* ── Dropdown de etapas — toggle / seleção ──────────────────────── */
function toggleEtapaDrop(id, e) {
  e && e.stopPropagation();
  const drop = document.getElementById(`rep-edrop-${id}`);
  const seta = document.getElementById(`rep-eseta-${id}`);
  const box  = document.getElementById(`rep-ebox-${id}`);
  const open = drop?.style.display !== 'none';
  // fecha todos os outros abertos
  document.querySelectorAll('[id^="rep-edrop-"]').forEach(d => { d.style.display = 'none'; });
  document.querySelectorAll('[id^="rep-eseta-"]').forEach(s => { s.style.transform = ''; });
  document.querySelectorAll('[id^="rep-ebox-"]').forEach(b => { b.style.borderColor = 'var(--accent)'; });
  if (!open) {
    if (drop) drop.style.display = 'block';
    if (seta) seta.style.transform = 'rotate(180deg)';
    if (box)  box.style.borderColor = 'var(--accent)';
  }
}

function selecionarEtapaRep(id, acao, nomeLogado, el, e) {
  e && e.stopPropagation();
  const drop = document.getElementById(`rep-edrop-${id}`);
  const seta = document.getElementById(`rep-eseta-${id}`);
  const val  = document.getElementById(`rep-eval-${id}`);
  if (drop) drop.style.display = 'none';
  if (seta) seta.style.transform = '';
  // Feedback visual imediato no label
  const labels = {
    e_verificando:'Procurando', e_separado:'Separado', e_subiu:'Subiu',
    e_abastecido:'Abastecido',  e_protocolo:'Protocolo', e_devolucao:'Devolução',
    e_nao_enc:'Não encontrado'
  };
  if (val) val.textContent = labels[acao] || 'Registrando...';
  acaoRepositor(id, acao, nomeLogado);
}

// Fecha dropdowns ao clicar fora
document.addEventListener('click', () => {
  document.querySelectorAll('[id^="rep-edrop-"]').forEach(d => { d.style.display = 'none'; });
  document.querySelectorAll('[id^="rep-eseta-"]').forEach(s => { s.style.transform = ''; });
});

async function acaoRepositor(id, acao, nomeLogado) {
  const qtdInput = document.getElementById(`qtd-${id}`);
  const qtd = qtdInput ? parseInt(qtdInput.value) || 0 : 0;

  let body = {};
  if (acao === 'busquei_e_abasteci') {
    body = { situacao:'abastecido', status:'abastecido', quem_pegou: nomeLogado, quem_guardou: nomeLogado, qtd_encontrada: qtd };
  } else if (acao === 'subiu') {
    body = { situacao:'subiu', status:'subiu', quem_pegou: nomeLogado, qtd_encontrada: qtd };
  } else if (acao === 'so_busquei') {
    body = { situacao:'aguardando_abastecer', status:'aguardando_abastecer', quem_pegou: nomeLogado, qtd_encontrada: qtd };
  } else if (acao === 'devolucao') {
    body = { situacao:'devolucao', status:'devolucao', quem_pegou: nomeLogado, qtd_encontrada: qtd };
  } else if (acao === 'nao_encontrei') {
    body = { situacao:'nao_encontrado', status:'nao_encontrado', quem_pegou: nomeLogado, qtd_encontrada: 0 };
  } else if (acao === 'abasteci') {
    body = { situacao:'abastecido', status:'abastecido', quem_guardou: nomeLogado };
  } else if (acao === 'subiu_entrega') {
    body = { situacao:'subiu', status:'subiu', quem_guardou: nomeLogado };
  } else if (acao === 'e_verificando') {
    body = { situacao:'verificando', status:'verificando', quem_pegou: nomeLogado };
  } else if (acao === 'e_separado') {
    body = { situacao:'buscado', status:'buscado', quem_pegou: nomeLogado, qtd_encontrada: qtd };
  } else if (acao === 'e_subiu') {
    body = { situacao:'subiu', status:'subiu', quem_pegou: nomeLogado, qtd_encontrada: qtd };
  } else if (acao === 'e_abastecido') {
    body = { situacao:'abastecido', status:'abastecido', quem_pegou: nomeLogado, quem_guardou: nomeLogado, qtd_encontrada: qtd };
  } else if (acao === 'e_protocolo') {
    body = { situacao:'protocolo', status:'protocolo', quem_pegou: nomeLogado };
  } else if (acao === 'e_devolucao') {
    body = { situacao:'devolucao', status:'devolucao', quem_pegou: nomeLogado };
  } else if (acao === 'e_nao_enc') {
    body = { situacao:'nao_encontrado', status:'nao_encontrado', quem_pegou: nomeLogado, qtd_encontrada: 0 };
  }

  try {
    const res = await fetch(`${API}/repositor/avisos/${id}`, {
      credentials:'include', method:'PUT',
      headers:{'Content-Type':'application/json'},
      body: JSON.stringify(body)
    });
    if (res.ok) {
      toast(acao === 'nao_encontrei' ? 'Registrado!' : 'Salvo!', 'success');
      await carregarAvisosMobile();
    } else { toast('Erro ao salvar', 'danger'); }
  } catch(e) { toast('Sem conexão', 'danger'); }
}

async function carregarStatsRepMobile() {
  const el = document.getElementById('rep-stats-content');
  const nomeEl = document.getElementById('m-rep-nome');
  if (!el) return;
  try {
    const res = await fetch(`${API}/stats/meus`, { credentials:'include' });
    const data = res.ok ? await res.json() : {};
    if (nomeEl) nomeEl.textContent = data.nome || usuarioAtual?.nome || '—';
    const d = data.reposicao || {};
    // Atualiza elementos existentes
    const set = (id,v) => { const e=document.getElementById(id); if(e) e.textContent=v??0; };
    set('m-rep-hoje', d.resolvidos_hoje);
    set('m-rep-mes',  d.resolvidos_hoje); // fallback
    set('m-rep-pendentes', d.pendentes_hoje);
    el.innerHTML = `
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;padding:4px 0">
        ${[
          ['','#10b981','Resolvidas hoje',   d.resolvidos_hoje||0],
          ['','#ef4444','Não encontradas',   d.nao_encontrados_hoje||0],
          ['⏳','#f59e0b','Pendentes agora',   d.pendentes_hoje||0],
          ['','#6b7280','Total hoje',         d.avisos_hoje||0],
        ].map(([ico,cor,lbl,val]) => `
          <div style="background:var(--surface);border:1px solid var(--border);border-radius:12px;padding:16px;text-align:center">
            <div style="font-size:28px;margin-bottom:4px">${ico}</div>
            <div style="font-size:28px;font-weight:700;color:${cor}">${val}</div>
            <div style="font-size:11px;color:var(--text3);margin-top:4px">${lbl}</div>
          </div>`).join('')}
      </div>`;
  } catch(e) { console.warn(e); }
}

/* ══════════════════════════════════════════════════════════════════
   DESKTOP — TABELA DE REPOSIÇÃO
══════════════════════════════════════════════════════════════════ */

function atualizarUltimaAtualizacaoRep() {
  const el = document.getElementById('rep-ultima-atualizacao');
  if (!el) return;
  const agora = new Date().toLocaleTimeString('pt-BR', {hour:'2-digit',minute:'2-digit'});
  el.textContent = `— atualizado ${agora}`;
}

const _REP_DESK_TABS = ['separar','separado','subiu','protocolo','stats','ranking'];

function mudarTabRepDesk(tab) {
  _wmsAlternarAbaDisplay(_REP_DESK_TABS, tab, 'd-rep-tab-', 'd-rtab-', (t) => {
    if      (t === 'separar')   carregarRepSeparar();
    else if (t === 'separado')  carregarRepSeparado();
    else if (t === 'subiu')     carregarRepSubiu();
    else if (t === 'protocolo') carregarRepProtocolo();
    else if (t === 'stats')     carregarEstatisticasRep();
    else if (t === 'ranking')   carregarRankingProdutos();
  });
}

async function carregarReposicaoDesktop() {
  await carregarUsuariosParaRep();
  // Filtro de data — começa sempre no dia de hoje, como pedido pelo supervisor
  const fIni = document.getElementById('drep-data-ini');
  const fFim = document.getElementById('drep-data-fim');
  if (fIni && !fIni.value) fIni.value = hojeLocal();
  if (fFim && !fFim.value) fFim.value = hojeLocal();
  // Mantém a aba ativa se já iniciada, senão começa em separar
  const activeBtn = document.querySelector('#pag-reposicao [id^="d-rtab-"].ativo');
  const tab = activeBtn?.id?.replace('d-rtab-','') || 'separar';
  mudarTabRepDesk(tab);
  _atualizarBadgesRep();
}

async function carregarAvisos() {
  await _repAtualizarTudo();
}

function verificarDuplicatas() {}

async function carregarTabelaReposicao() {
  const tbody   = document.getElementById('tbody-reposicao');
  const totalEl = document.getElementById('rep-total');
  if (!tbody) return;

  tbody.innerHTML = `<tr><td colspan="8" style="text-align:center;padding:40px;color:var(--text3)">⏳ Carregando...</td></tr>`;
  try {
    const ini    = document.getElementById('rep-filtro-ini')?.value || '';
    const fim    = document.getElementById('rep-filtro-fim')?.value || '';
    const codigo = document.getElementById('rep-filtro-codigo')?.value || '';
    const params = new URLSearchParams();
    if (_filtroSituacaoRep) params.set('status', _filtroSituacaoRep);
    if (ini) params.set('data_ini', ini);
    if (fim) params.set('data_fim', fim);
    if (codigo) params.set('codigo', codigo);
    const url = `${API}/repositor/avisos${params.toString()?'?'+params.toString():''}`;
    const res = await fetch(url, { credentials:'include' });
    const avisos = res.ok ? await res.json() : [];
    if (totalEl) totalEl.textContent = avisos.length;

    // Actualiza cnt-cards de reposição
    const setC = (id,v) => { const el=document.getElementById(id); if(el) el.textContent=v; };
    setC('rep-cnt-total',      avisos.length);
    setC('rep-cnt-pendentes',  avisos.filter(a=>['pendente','verificando'].includes(a.situacao||a.status)).length);
    setC('rep-cnt-andamento',  avisos.filter(a=>['buscado','separado','aguardando_abastecer','subiu'].includes(a.situacao||a.status)).length);
    setC('rep-cnt-abastecidos',avisos.filter(a=>['abastecido'].includes(a.situacao||a.status)).length);

    if (!avisos.length) {
      tbody.innerHTML = `<tr><td colspan="8" style="text-align:center;padding:48px;color:var(--text3)">
        Nenhum item</td></tr>`;
      return;
    }

    atualizarUltimaAtualizacaoRep();
    tbody.innerHTML = avisos.map(a => {
      const sit = a.situacao || a.status || 'pendente';
      const cor = corSituacao(sit);
      const lbl = labelSituacao(sit);
      const isDrive = /drive|retirada/i.test(a.forma_envio||'');

      // Parse historico
      let hist = [];
      try { hist = Array.isArray(a.historico) ? a.historico : (a.historico ? JSON.parse(a.historico) : []); } catch{}
      const histHtml = hist.length ? `
        <div style="margin-top:6px;padding-top:6px;border-top:1px dashed var(--border)">
          <div style="font-size:11px;font-weight:700;letter-spacing:1px;color:var(--text3);text-transform:uppercase;margin-bottom:3px">Histórico</div>
          ${hist.map(h=>`<div style="display:flex;align-items:center;gap:5px;font-size:11px;margin-bottom:2px">
            <span style="font-family:'Space Mono',monospace;color:var(--text3)">${h.hora||''}</span>
            <span style="font-weight:600;color:var(--text2)">${h.usuario||'—'}</span>
            <span style="color:${corSituacao(h.acao)};font-weight:700;background:${corSituacao(h.acao)}18;padding:0px 6px;border-radius:20px">${labelSituacao(h.acao)}</span>
          </div>`).join('')}
        </div>` : '';

      return `<tr id="rep-row-${a.id}" style="border-bottom:1px solid var(--border);border-left:3px solid ${cor}" onmouseover="this.style.background='var(--surface2)'" onmouseout="this.style.background=''">
        <td style="padding:10px 12px;min-width:160px">
          <div style="font-weight:700;font-size:13px;color:var(--text);font-family:'Space Mono',monospace">${a.codigo||'—'}</div>
          ${a.descricao?`<div style="font-size:11px;color:var(--text3);margin-top:2px;max-width:200px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis" title="${a.descricao}">${a.descricao}</div>`:''}
        </td>
        <td style="padding:10px 12px;white-space:nowrap">
          ${a.forma_envio
            ? `<span style="background:${isDrive?'rgba(201,82,79,.15)':'var(--surface2)'};color:${isDrive?'var(--red)':'var(--text2)'};border:1px solid ${isDrive?'rgba(201,82,79,.35)':'var(--border)'};font-weight:700;font-size:11px;padding:3px 8px;border-radius:20px">${isDrive?'DT':''} ${a.forma_envio}</span>`
            : `<span style="color:var(--text3)">—</span>`}
        </td>
        <td style="padding:10px 12px;font-size:12px;max-width:130px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:600;color:var(--text2)">${a.separador_nome||'—'}</td>
        <td style="padding:8px 10px;min-width:130px">
          ${a.quem_pegou
            ? `<div style="display:flex;align-items:center;gap:4px">
                 <span style="font-size:12px;color:var(--text2);font-weight:600">${a.quem_pegou}</span>
                 <button onclick="limparCampoPessoa(${a.id},'quem_pegou')" title="Limpar" style="font-size:11px;padding:1px 5px;background:transparent;border:1px solid var(--border);border-radius:4px;cursor:pointer;color:var(--text3)">✕</button>
               </div>`
            : `<select onchange="salvarCampoPessoa(${a.id},'quem_pegou',this.value)"
                 style="font-size:11px;padding:4px 6px;border:1.5px dashed var(--border);border-radius:6px;background:var(--surface);color:var(--text);max-width:130px">
                 ${optionsUsuarios('')}
               </select>`}
        </td>
        <td style="padding:8px 10px;min-width:130px">
          ${a.quem_guardou
            ? `<div style="display:flex;align-items:center;gap:4px">
                 <span style="font-size:12px;color:var(--text2);font-weight:600">${a.quem_guardou}</span>
                 <button onclick="limparCampoPessoa(${a.id},'quem_guardou')" title="Limpar" style="font-size:11px;padding:1px 5px;background:transparent;border:1px solid var(--border);border-radius:4px;cursor:pointer;color:var(--text3)">✕</button>
               </div>`
            : (!['nao_encontrado','protocolo','devolucao'].includes(sit)
              ? `<select onchange="salvarCampoPessoa(${a.id},'quem_guardou',this.value,true)"
                   style="font-size:11px;padding:4px 6px;border:1.5px dashed ${a.quem_pegou?'#10b981':'var(--border)'};border-radius:6px;background:var(--surface);color:var(--text);max-width:130px">
                   ${optionsUsuarios('')}
                 </select>`
              : `<span style="color:var(--text3)">—</span>`)}
        </td>
        <td style="padding:10px 12px;min-width:180px">
          <div style="display:flex;align-items:center;gap:5px;flex-wrap:wrap;margin-bottom:${hist.length?'4':'0'}px">
            <span style="font-size:12px;font-weight:700;color:${cor};background:${cor}18;padding:4px 10px;border-radius:20px;white-space:nowrap">${lbl}</span>
            ${!['protocolo','abastecido','nao_encontrado','devolucao','subiu'].includes(sit)
              ? `<button onclick="marcarSituacaoDesk(${a.id},'subiu')" title="Subiu" style="font-size:11px;padding:3px 8px;border:1px solid #0ea5e9;border-radius:20px;background:transparent;color:#0ea5e9;cursor:pointer">⬆️ Subiu</button>
                 <button onclick="marcarProtocolo(${a.id})" title="Protocolo" style="font-size:11px;padding:3px 8px;border:1px solid #6b7280;border-radius:20px;background:transparent;color:#6b7280;cursor:pointer">Proto</button>
                 <button onclick="marcarSituacaoDesk(${a.id},'devolucao')" title="Devolução" style="font-size:11px;padding:3px 8px;border:1px solid #a855f7;border-radius:20px;background:transparent;color:#a855f7;cursor:pointer">↩️</button>`
              : ''}
          </div>
          ${histHtml}
        </td>
        <td style="padding:8px 10px;min-width:160px">
          <input type="text" value="${(a.obs||'').replace(/"/g,'&quot;')}" placeholder="Observação..."
            onblur="salvarCampoAviso(${a.id},'obs',this.value)"
            style="width:100%;font-size:12px;padding:5px 8px;border:1px solid var(--border);border-radius:6px;background:var(--surface);color:var(--text);box-sizing:border-box">
        </td>
        <td style="padding:10px 12px;font-size:11px;color:var(--text3);white-space:nowrap">${a.hora_aviso||'—'}<br><span style="font-size:11px">${a.data_aviso||''}</span></td>
      </tr>`;
    }).join('');
  } catch(e) {
    tbody.innerHTML = `<tr><td colspan="8" style="color:#ef4444;padding:24px">Erro: ${e.message}</td></tr>`;
  }
}

async function salvarCampoAviso(id, campo, valor) {
  try {
    const body = { [campo]: valor };
    if (campo === 'situacao') body.status = valor;
    const res = await fetch(`${API}/repositor/avisos/${id}`, {
      credentials:'include', method:'PUT',
      headers:{'Content-Type':'application/json'},
      body: JSON.stringify(body)
    });
    if (res.ok) {
      toast('Salvo!', 'success');
      if (campo === 'situacao') {
        const row = document.getElementById(`rep-row-${id}`);
        if (row) {
          const sel = row.querySelectorAll('select')[2];
          const cor = corSituacao(valor);
          if (sel) { sel.style.color = cor; sel.style.borderColor = cor; }
        }
      }
    } else { toast('Erro ao salvar', 'danger'); }
  } catch(e) { toast('Sem conexão', 'danger'); }
}

async function salvarCampoPessoa(id, campo, valor, marcarAbastecido=false) {
  if (!valor) return;
  const body = { [campo]: valor };
  if (marcarAbastecido) { body.situacao = 'abastecido'; body.status = 'abastecido'; }
  try {
    const res = await fetch(`${API}/repositor/avisos/${id}`, {
      credentials:'include', method:'PUT',
      headers:{'Content-Type':'application/json'},
      body: JSON.stringify(body)
    });
    if (res.ok) { toast('Salvo!', 'success'); carregarTabelaReposicao(); }
    else toast('Erro ao salvar', 'danger');
  } catch(e) { toast('Sem conexão', 'danger'); }
}

async function limparCampoPessoa(id, campo) {
  try {
    const body = { [campo]: '' };
    if (campo === 'quem_guardou') { body.situacao = 'aguardando_abastecer'; body.status = 'aguardando_abastecer'; }
    const res = await fetch(`${API}/repositor/avisos/${id}`, {
      credentials:'include', method:'PUT',
      headers:{'Content-Type':'application/json'},
      body: JSON.stringify(body)
    });
    if (res.ok) { carregarTabelaReposicao(); }
    else toast('Erro ao limpar', 'danger');
  } catch(e) { toast('Sem conexão', 'danger'); }
}

function filtrarReposicao(situacao) {
  _filtroSituacaoRep = situacao;
  document.querySelectorAll('.rep-filtro-btn').forEach(btn => {
    const active = btn.dataset.sit === situacao;
    btn.style.background   = active ? 'var(--accent)' : 'transparent';
    btn.style.color        = active ? '#fff' : 'var(--text2)';
    btn.style.borderColor  = active ? 'var(--accent)' : 'var(--border)';
    btn.style.fontWeight   = active ? '700' : '500';
  });
  carregarTabelaReposicao();
}

function mudarAbaRep(aba) {
  ['avisos','stats','ranking'].forEach(t => {
    const el  = document.getElementById(`rep-aba-${t}`);
    const btn = document.getElementById(`rep-ababtn-${t}`);
    if (el)  el.style.display    = t===aba ? 'block' : 'none';
    if (btn) {
      btn.style.borderBottom = t===aba ? '2px solid var(--accent)' : '2px solid transparent';
      btn.style.color        = t===aba ? 'var(--accent)' : 'var(--text3)';
    }
  });
  if (aba==='avisos')  carregarTabelaReposicao();
  if (aba==='stats')   carregarEstatisticasRep();
  if (aba==='ranking') carregarRankingProdutos();
}

/* ── Indicadores ────────────────────────────────────────────────── */
async function exportarIndicadoresExcel() {
  try {
    const sIni = document.getElementById('rep-stats-ini')?.value || '';
    const sFim = document.getElementById('rep-stats-fim')?.value || '';
    const sParams = new URLSearchParams();
    if (sIni) sParams.set('data_ini', sIni);
    if (sFim) sParams.set('data_fim', sFim);
    const res = await fetch(`${API}/repositor/avisos${sParams.toString()?'?'+sParams.toString():''}`, { credentials:'include' });
    const avisos = res.ok ? await res.json() : [];

    // Aba 1: Resumo por colaborador
    const stats = {};
    const itensPorPessoa = {};
    avisos.forEach(a => {
      const sit = a.situacao || a.status;
      ['quem_pegou','quem_guardou'].forEach(campo => {
        if (!a[campo]) return;
        const nome = a[campo];
        if (!stats[nome]) stats[nome] = {pegou:0,guardou:0,abastecido:0,nao_enc:0};
        if (!itensPorPessoa[nome]) itensPorPessoa[nome] = [];
        if (campo==='quem_pegou') stats[nome].pegou++;
        if (campo==='quem_guardou') stats[nome].guardou++;
        if (sit==='abastecido' && campo==='quem_guardou') stats[nome].abastecido++;
        if (sit==='nao_encontrado' && campo==='quem_pegou') stats[nome].nao_enc++;
        if (!itensPorPessoa[nome].find(x=>x.id===a.id&&x.campo===campo)) {
          itensPorPessoa[nome].push({...a, campo, sit});
        }
      });
    });

    const wb = XLSX.utils.book_new();

    // Aba RESUMO
    const resumoRows = [
      ['COLABORADOR','PEGOU','GUARDOU','ABASTECIDOS','NÃO ENCONTRADO','TOTAL AÇÕES']
    ];
    Object.entries(stats).sort((a,b)=>(b[1].pegou+b[1].guardou)-(a[1].pegou+a[1].guardou)).forEach(([nome,s]) => {
      resumoRows.push([nome, s.pegou, s.guardou, s.abastecido, s.nao_enc, s.pegou+s.guardou]);
    });
    const wsResumo = XLSX.utils.aoa_to_sheet(resumoRows);
    wsResumo['!cols'] = [{wch:35},{wch:10},{wch:10},{wch:14},{wch:16},{wch:14}];
    XLSX.utils.book_append_sheet(wb, wsResumo, 'Resumo');

    // Aba DETALHADO — todos os itens com quem fez o quê
    const fmtData = d => {
      if (!d) return '';
      const m = String(d).match(/^(\d{4})-(\d{2})-(\d{2})$/);
      return m ? `${m[3]}/${m[2]}/${m[1]}` : d;
    };
    const detRows = [
      ['DATA','HORÁRIO','CÓDIGO','PRODUTO','SEPARADOR','QUEM PEGOU','QUEM GUARDOU','SITUAÇÃO','FORMA ENVIO','OBS']
    ];
    avisos.forEach(a => {
      const sit = labelSituacao(a.situacao||a.status||'pendente');
      detRows.push([
        fmtData(a.data_aviso), a.hora_aviso||'', a.codigo||'', a.descricao||'',
        a.separador_nome||'', a.quem_pegou||'', a.quem_guardou||'',
        sit, a.forma_envio||'', a.obs||''
      ]);
    });
    const wsDet = XLSX.utils.aoa_to_sheet(detRows);
    wsDet['!cols'] = [{wch:12},{wch:8},{wch:18},{wch:35},{wch:25},{wch:25},{wch:25},{wch:18},{wch:18},{wch:30}];
    XLSX.utils.book_append_sheet(wb, wsDet, 'Detalhado');

    // Aba por colaborador
    Object.entries(itensPorPessoa).forEach(([nome, itens]) => {
      const rows = [['PAPEL','DATA','HORÁRIO','CÓDIGO','PRODUTO','SITUAÇÃO','OBS']];
      itens.forEach(it => {
        rows.push([
          it.campo==='quem_pegou'?'Pegou':'Guardou',
          fmtData(it.data_aviso), it.hora_aviso||'',
          it.codigo||'', it.descricao||'',
          labelSituacao(it.situacao||it.status||''), it.obs||''
        ]);
      });
      const ws = XLSX.utils.aoa_to_sheet(rows);
      ws['!cols'] = [{wch:10},{wch:12},{wch:8},{wch:18},{wch:35},{wch:18},{wch:30}];
      // Nome da aba: máx 31 chars (limite do Excel)
      const nomeAba = nome.split(' ')[0] + ' ' + (nome.split(' ')[1]||'').charAt(0);
      XLSX.utils.book_append_sheet(wb, ws, nomeAba.substring(0,31));
    });

    const fmtFile = d => { const m=String(d||'').match(/^(\d{4})-(\d{2})-(\d{2})$/); return m?`${m[3]}-${m[2]}-${m[1]}`:d||new Date().toLocaleDateString('pt-BR').replace(/\//g,'-'); };
    const periodo = sIni&&sFim ? `_${fmtFile(sIni)}_ate_${fmtFile(sFim)}` : `_${new Date().toLocaleDateString('pt-BR').replace(/\//g,'-')}`;
    XLSX.writeFile(wb, `indicadores_reposicao${periodo}.xlsx`);
    toast('Excel exportado!', 'success');
  } catch(e) { toast('Erro ao exportar: '+e.message, 'danger'); }
}

async function carregarEstatisticasRep() {
  const el = document.getElementById('rep-stats-desktop');
  if (!el) return;
  el.innerHTML = `<div style="text-align:center;padding:32px;color:var(--text3)">Carregando...</div>`;
  try {
    const sIni = document.getElementById('rep-stats-ini')?.value || '';
    const sFim = document.getElementById('rep-stats-fim')?.value || '';
    const sParams = new URLSearchParams();
    if (sIni) sParams.set('data_ini', sIni);
    if (sFim) sParams.set('data_fim', sFim);
    const res = await fetch(`${API}/repositor/avisos${sParams.toString()?'?'+sParams.toString():''}`, { credentials:'include' });
    const avisos = res.ok ? await res.json() : [];
    const stats = {};
    const inc = (nome, campo) => {
      if (!nome) return;
      if (!stats[nome]) stats[nome] = {pegou:0,guardou:0,abastecido:0,nao_enc:0};
      stats[nome][campo]++;
    };
    avisos.forEach(a => {
      const sit = a.situacao || a.status;
      inc(a.quem_pegou,   'pegou');
      inc(a.quem_guardou, 'guardou');
      if (sit==='abastecido')     inc(a.quem_guardou||a.quem_pegou, 'abastecido');
      if (sit==='nao_encontrado') inc(a.quem_pegou, 'nao_enc');
    });
    const rows = Object.entries(stats).sort((a,b)=>(b[1].pegou+b[1].guardou)-(a[1].pegou+a[1].guardou));
    if (!rows.length) {
      el.innerHTML = `<div style="text-align:center;padding:48px;color:var(--text3)">
        Nenhum dado ainda. Registre as ações no mobile.</div>`;
      return;
    }
    // Monta mapa de itens por colaborador
    const itensPorPessoa = {};
    avisos.forEach(a => {
      const sit = a.situacao || a.status;
      ['quem_pegou','quem_guardou'].forEach(campo => {
        if (!a[campo]) return;
        const nome = a[campo];
        if (!itensPorPessoa[nome]) itensPorPessoa[nome] = [];
        // Evita duplicatas (mesmo aviso pode ter mesma pessoa nos 2 campos)
        if (!itensPorPessoa[nome].find(x => x.id === a.id && x.campo === campo)) {
          itensPorPessoa[nome].push({...a, campo, sit});
        }
      });
    });

    el.innerHTML = `
      <table style="width:100%;border-collapse:collapse">
        <thead>
          <tr style="background:var(--surface2)">
            <th style="padding:12px 16px;text-align:left;font-size:11px;color:var(--text3)">COLABORADOR</th>
            <th style="padding:12px 16px;text-align:center;font-size:11px;color:var(--text3)">PEGOU</th>
            <th style="padding:12px 16px;text-align:center;font-size:11px;color:var(--text3)">GUARDOU</th>
            <th style="padding:12px 16px;text-align:center;font-size:11px;color:var(--text3)">ABASTECIDOS</th>
            <th style="padding:12px 16px;text-align:center;font-size:11px;color:var(--text3)">NÃO ENC.</th>
            <th style="padding:12px 16px;text-align:center;font-size:11px;color:var(--text3)">ITENS</th>
          </tr>
        </thead>
        <tbody>
          ${rows.map(([nome,s]) => {
            const itens = itensPorPessoa[nome] || [];
            const itensHtml = itens.map(it => {
              const sit = it.situacao || it.status;
              const cor = corSituacao(sit);
              const lbl = labelSituacao(sit);
              const papel = it.campo === 'quem_pegou' ? 'Pegou' : 'Guardou';
              return `<tr style="background:var(--surface2);border-bottom:1px solid var(--border)">
                <td colspan="6" style="padding:6px 16px 6px 64px">
                  <div style="display:flex;align-items:center;gap:12px;font-size:12px">
                    <span style="color:var(--text3);min-width:70px">${papel}</span>
                    <span style="font-weight:700;color:var(--text)">${it.codigo||'—'}</span>
                    <span style="color:var(--text2);flex:1;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${it.descricao||''}</span>
                    <span style="font-size:11px;font-weight:600;color:${cor};background:${cor}18;padding:2px 8px;border-radius:20px;white-space:nowrap">${lbl}</span>
                    <span style="color:var(--text3);white-space:nowrap">${it.data_aviso||''} ${it.hora_aviso||''}</span>
                  </div>
                </td>
              </tr>`;
            }).join('');

            return `
            <tr style="border-bottom:1px solid var(--border);cursor:pointer" onclick="toggleItensColaborador('rep-itens-${nome.replace(/\s/g,'_')}')">
              <td style="padding:12px 16px">
                <div style="display:flex;align-items:center;gap:10px">
                  <div style="width:34px;height:34px;border-radius:50%;background:var(--accent);display:flex;align-items:center;justify-content:center;color:#fff;font-size:13px;font-weight:700;flex-shrink:0">${nome.charAt(0).toUpperCase()}</div>
                  <span style="font-size:13px;font-weight:600">${nome}</span>
                  <span style="font-size:11px;color:var(--text3)">▼</span>
                </div>
              </td>
              <td style="text-align:center;font-size:15px;font-weight:700;color:var(--accent)">${s.pegou}</td>
              <td style="text-align:center;font-size:15px;font-weight:700;color:#3b82f6">${s.guardou}</td>
              <td style="text-align:center;font-size:15px;font-weight:700;color:#10b981">${s.abastecido}</td>
              <td style="text-align:center;font-size:15px;font-weight:700;color:#ef4444">${s.nao_enc}</td>
              <td style="text-align:center;font-size:12px;color:var(--text3)">${itens.length} itens</td>
            </tr>
            <tr id="rep-itens-${nome.replace(/\s/g,'_')}" style="display:none">
              <td colspan="6" style="padding:0">
                <table style="width:100%;border-collapse:collapse">
                  ${itensHtml || '<tr><td colspan="6" style="padding:12px 64px;color:var(--text3);font-size:12px">Nenhum item registrado</td></tr>'}
                </table>
              </td>
            </tr>`;
          }).join('')}
        </tbody>
      </table>`;
  } catch(e) { el.innerHTML = `<div style="color:#ef4444;padding:16px">Erro: ${e.message}</div>`; }
}

async function carregarStatsRepositor() {
  try {
    const res = await fetch(`${API}/estatisticas/repositor`, { credentials:'include' });
    if (!res.ok) return;
    const data = await res.json();
    const set = (id,v) => { const el=document.getElementById(id); if(el) el.textContent=v??0; };
    set('rep-hoje',data.reposto_hoje); set('rep-mes',data.reposto_mes);
    set('rep-ano',data.reposto_ano);   set('rep-nao-enc',data.nao_encontrado_hoje);
  } catch(e) { console.warn(e); }
}

/* RANKING DE PRODUTOS */
async function carregarRankingProdutos() {
  const el = document.getElementById('rep-ranking-lista');
  if (!el) return;
  el.innerHTML = '<div style="text-align:center;padding:32px;color:var(--text3)">Carregando...</div>';
  try {
    const ini = document.getElementById('rep-rank-ini')?.value || '';
    const fim = document.getElementById('rep-rank-fim')?.value || '';
    const params = new URLSearchParams();
    if (ini) params.set('data_ini', ini);
    if (fim) params.set('data_fim', fim);
    const res = await fetch(`${API}/repositor/ranking-produtos${params.toString()?'?'+params.toString():''}`, { credentials:'include' });
    const produtos = res.ok ? await res.json() : [];
    if (!produtos.length) {
      el.innerHTML = '<div style="text-align:center;padding:48px;color:var(--text3)">Nenhum dado</div>';
      return;
    }
    const maxTotal = produtos[0]?.total || 1;
    el.innerHTML = `
      <table style="width:100%;border-collapse:collapse">
        <thead>
          <tr style="background:var(--surface2)">
            <th style="padding:10px 12px;text-align:left;font-size:11px;color:var(--text3)">#</th>
            <th style="padding:10px 12px;text-align:left;font-size:11px;color:var(--text3)">CÓDIGO / PRODUTO</th>
            <th style="padding:10px 12px;text-align:center;font-size:11px;color:var(--text3)">TOTAL</th>
            <th style="padding:10px 12px;text-align:center;font-size:11px;color:var(--text3)">ABASTECIDOS</th>
            <th style="padding:10px 12px;text-align:center;font-size:11px;color:var(--text3)">NÃO ENC.</th>
            <th style="padding:10px 12px;text-align:left;font-size:11px;color:var(--text3)">FREQUÊNCIA</th>
            <th style="padding:10px 12px;text-align:left;font-size:11px;color:var(--text3)">ÚLTIMA VEZ</th>
          </tr>
        </thead>
        <tbody>
          ${produtos.map((p,i) => `
            <tr style="border-bottom:1px solid var(--border)" onmouseover="this.style.background='var(--surface2)'" onmouseout="this.style.background=''">
              <td style="padding:10px 12px;font-size:13px;font-weight:700;color:var(--text3)">${i+1}</td>
              <td style="padding:10px 12px">
                <div style="font-weight:700;font-size:13px">${p.codigo}</div>
                ${p.descricao?`<div style="font-size:11px;color:var(--text3)">${p.descricao}</div>`:''}
              </td>
              <td style="padding:10px 12px;text-align:center;font-size:15px;font-weight:700;color:#ef4444">${p.total}</td>
              <td style="padding:10px 12px;text-align:center;font-size:14px;font-weight:600;color:#10b981">${p.abastecidos}</td>
              <td style="padding:10px 12px;text-align:center;font-size:14px;font-weight:600;color:#ef4444">${p.nao_encontrados}</td>
              <td style="padding:10px 12px;min-width:120px">
                <div style="background:var(--surface2);border-radius:4px;height:8px;overflow:hidden">
                  <div style="background:#ef4444;height:100%;width:${Math.round((p.total/maxTotal)*100)}%;border-radius:4px"></div>
                </div>
              </td>
              <td style="padding:10px 12px;font-size:12px;color:var(--text3)">${p.ultima_vez||'—'}</td>
            </tr>`).join('')}
        </tbody>
      </table>`;
  } catch(e) { el.innerHTML = `<div style="color:#ef4444;padding:16px">Erro: ${e.message}</div>`; }
}

/* EXPORTAR RANKING — Excel */
async function exportarRankingExcel() {
  try {
    const ini = document.getElementById('rep-rank-ini')?.value || '';
    const fim = document.getElementById('rep-rank-fim')?.value || '';
    const params = new URLSearchParams();
    if (ini) params.set('data_ini', ini);
    if (fim) params.set('data_fim', fim);
    const res = await fetch(`${API}/repositor/ranking-produtos${params.toString()?'?'+params.toString():''}`, { credentials:'include' });
    const produtos = res.ok ? await res.json() : [];
    if (!produtos.length) { toast('Nenhum dado para exportar', 'danger'); return; }

    const wb = XLSX.utils.book_new();
    const rows = [['#','CÓDIGO','PRODUTO','TOTAL REPOSIÇÕES','ABASTECIDOS','NÃO ENCONTRADO','ÚLTIMA VEZ']];
    produtos.forEach((p, i) => {
      rows.push([
        i + 1,
        p.codigo  || '',
        p.descricao || '',
        p.total   || 0,
        p.abastecidos || 0,
        p.nao_encontrados || 0,
        p.ultima_vez || ''
      ]);
    });
    const ws = XLSX.utils.aoa_to_sheet(rows);
    ws['!cols'] = [{wch:5},{wch:22},{wch:42},{wch:16},{wch:14},{wch:16},{wch:16}];
    XLSX.utils.book_append_sheet(wb, ws, 'Ranking Produtos');

    const fmtFile = d => { const m=String(d||'').match(/^(\d{4})-(\d{2})-(\d{2})$/); return m?`${m[3]}-${m[2]}-${m[1]}`:d||new Date().toLocaleDateString('pt-BR').replace(/\//g,'-'); };
    const periodo = ini&&fim ? `_${fmtFile(ini)}_ate_${fmtFile(fim)}` : `_${new Date().toLocaleDateString('pt-BR').replace(/\//g,'-')}`;
    XLSX.writeFile(wb, `ranking_reposicao${periodo}.xlsx`);
    toast('Excel exportado!', 'success');
  } catch(e) { toast('Erro ao exportar: '+e.message, 'danger'); }
}

/* ENTRADA MANUAL */
function abrirEntradaManual() {
  const modal = document.getElementById('modal-entrada-manual');
  if (!modal) return;
  // Popula dropdown de repositores
  const sel = document.getElementById('em-repositor');
  if (sel) {
    sel.innerHTML = '<option value="">— Selecionar —</option>' +
      _todosUsuarios.filter(u=>u.status==='ativo').sort((a,b)=>a.nome.localeCompare(b.nome))
        .map(u=>`<option value="${u.nome}">${u.nome}</option>`).join('');
  }
  modal.style.display = 'flex';
}

function fecharEntradaManual() {
  const modal = document.getElementById('modal-entrada-manual');
  if (modal) modal.style.display = 'none';
}

async function salvarEntradaManual() {
  const codigo    = document.getElementById('em-codigo')?.value?.trim();
  const descricao = document.getElementById('em-descricao')?.value?.trim();
  const quantidade= parseInt(document.getElementById('em-quantidade')?.value) || 1;
  const repositor = document.getElementById('em-repositor')?.value;
  const obs       = document.getElementById('em-obs')?.value?.trim();

  if (!codigo) { toast('Informe o código do produto', 'danger'); return; }
  if (!repositor) { toast('Selecione quem guardou', 'danger'); return; }

  try {
    const res = await fetch(`${API}/repositor/entrada-manual`, {
      credentials:'include', method:'POST',
      headers:{'Content-Type':'application/json'},
      body: JSON.stringify({ codigo, descricao, quantidade, repositor_nome: repositor, quem_guardou: repositor, obs, situacao:'abastecido' })
    });
    if (res.ok) {
      toast('Entrada registrada!', 'success');
      fecharEntradaManual();
      // Limpa campos
      ['em-codigo','em-descricao','em-obs'].forEach(id => { const el=document.getElementById(id); if(el) el.value=''; });
      const q=document.getElementById('em-quantidade'); if(q) q.value='1';
      carregarTabelaReposicao();
    } else {
      const err = await res.json();
      toast(err.erro || 'Erro ao salvar', 'danger');
    }
  } catch(e) { toast('Sem conexão', 'danger'); }
}

