/* ══════════════════════════════════════════
   PEDIDOS
══════════════════════════════════════════ */

// Mesma classificação de lib/helpers.js classificarFiscal — duplicada aqui porque
// o frontend não importa módulos do backend. Usada na coluna UF da tabela e na
// etiqueta, pra já sair sabendo se o pedido é NF cheia ou Declaração/Talão.
const _ESTADOS_NF_CHEIA   = new Set(['AL','CE','MS','MT','PB','PI','RN','RO','SE']);
const _ESTADOS_DECLARACAO = new Set(['AC','AM','AP','BA','DF','ES','GO','MA','MG','PA','PE','PR','RJ','RR','RS','SC','SP','TO']);
function _fiscalLabel(uf) {
  const sigla = String(uf||'').trim().toUpperCase();
  if (_ESTADOS_NF_CHEIA.has(sigla)) return 'NF cheia';
  if (_ESTADOS_DECLARACAO.has(sigla)) return 'Declaração';
  return '';
}

function filtrarPedidosHoje() {
  const h = hojeLocal();
  document.getElementById('filtro-ped-ini').value = h;
  document.getElementById('filtro-ped-fim').value = h;
  carregarPedidos();
}
function filtrarPedidosSemana() {
  const fim = hojeLocal();
  const ini = new Date(); ini.setDate(ini.getDate()-6);
  const p = n=>String(n).padStart(2,'0');
  const iniStr = `${ini.getFullYear()}-${p(ini.getMonth()+1)}-${p(ini.getDate())}`;
  document.getElementById('filtro-ped-ini').value = iniStr;
  document.getElementById('filtro-ped-fim').value = fim;
  carregarPedidos();
}
function filtrarPedidosTodos() {
  document.getElementById('filtro-ped-ini').value = '';
  document.getElementById('filtro-ped-fim').value = '';
  carregarPedidos();
}

let _pedidosLista  = [];
let _pedidosListaFiltrada = [];
let _filtroTransp  = '';
let _filtroTurno   = '';
let _ritmoRealCarregado = false;

function _turnoHora(p) {
  // Usa turno_distribuicao — definido pelo supervisor na hora de distribuir
  // Retorna null se o pedido ainda não foi distribuído com turno
  return p.turno_distribuicao || null;
}

// Status geral do pedido no pipeline inteiro (não só separação) —
// combina p.status (separação) + checkout_concluido (tabela checkout,
// via subquery no backend) + status_embalagem, do mais avançado pro
// menos avançado.
function _statusGeral(p) {
  if (p.status_embalagem === 'embalado') return 'embalado';
  if (p.checkout_concluido) return 'checkoutado';
  if (p.status === 'concluido') return 'separado';
  if (p.status === 'separando') return 'separando';
  return 'pendente';
}
const _statusGeralLabel = {
  pendente: 'Pendente', separando: 'Separando', separado: 'Separado',
  checkoutado: 'Checkoutado', embalado: 'Embalado',
};

function filtrarPedidosTurno(turno) {
  _filtroTurno  = turno;
  _filtroTransp = '';  // reseta filtro de transportadora ao trocar turno
  document.querySelectorAll('.btn-transp').forEach(b => b.classList.remove('ativo'));
  const sel = document.getElementById('sel-fturno');
  if (sel) sel.value = turno;
  // Recalcula badges de transportadora apenas com os pedidos do turno selecionado
  const base = !turno ? _pedidosLista
    : turno === '_sem_turno' ? _pedidosLista.filter(p => !(p.sep_turno || p.turno_distribuicao))
    : _pedidosLista.filter(p => (p.sep_turno || p.turno_distribuicao) === turno);
  _atualizarBadgesTransp(base);
  _renderTabelaPedidos();
}

async function carregarPedidos() {
  if (!_ritmoRealCarregado) { _ritmoRealCarregado = true; carregarRitmoReal(); }
  try {
    const ini    = document.getElementById('filtro-ped-ini').value;
    const fim    = document.getElementById('filtro-ped-fim').value;
    const usrId  = document.getElementById('filtro-ped-sep').value;
    const numPed = document.getElementById('filtro-ped-num').value.trim();
    let url = `${API}/pedidos?`;
    // aguardando_ini/fim (não data_ini/fim) — a tela de Pedidos filtra pela data de
    // "aguardando desde", não pela data de trabalho. data_ini/fim continuam reservados
    // pra data de trabalho, usados pelo Dashboard e outras telas (ver routes/pedidos.js).
    // Status NÃO é mais filtrado no servidor: o filtro agora é o pipeline inteiro
    // (pendente/separando/separado/checkoutado/embalado — ver _statusGeral), que
    // depende de checkout_concluido + status_embalagem além do p.status. Filtra
    // no cliente em _renderTabelaPedidos(), igual turno/transportadora já fazem.
    if (ini) url += `aguardando_ini=${encodeURIComponent(ini)}&`;
    if (fim) url += `aguardando_fim=${encodeURIComponent(fim)}&`;
    if (numPed) url += `numero_pedido=${encodeURIComponent(numPed)}&`;
    const res = await fetch(url, { credentials:'include' });
    let ps = await res.json();
    // Filtro de usuário por nome (separador_nome vem do join com separadores)
    if (usrId) ps = ps.filter(p => p.separador_nome === usrId);
    _pedidosLista = ps;
    _filtroTurno  = '';
    _filtroTransp = '';
    const selT = document.getElementById('sel-fturno'); if (selT) selT.value = '';
    document.querySelectorAll('.btn-transp').forEach(b => b.classList.remove('ativo'));
    _atualizarBadgesFiltroTransp(ps);
    _renderTabelaPedidos();
  } catch(e) { console.warn(e); }
}

function filtrarPedidosTransp(tipo) {
  // Toggle: clicar no botão ativo desativa o filtro
  _filtroTransp = (_filtroTransp === tipo) ? '' : tipo;
  // Escopado só nos botões de transportadora (id^="ftransp-") — não mexe nos
  // botões de prioridade, que também usam a classe .btn-transp pro mesmo
  // visual mas são um filtro independente (podem ficar ativos juntos).
  document.querySelectorAll('[id^="ftransp-"]').forEach(b => b.classList.remove('ativo'));
  const mapa = { 'DRIVE':'ftransp-drive', 'PRIME':'ftransp-prime',
                 'SEDEX':'ftransp-sedex', 'PAC':'ftransp-pac', 'MOTOBOY':'ftransp-motoboy' };
  if (_filtroTransp) {
    const btnEl = document.getElementById(mapa[_filtroTransp]);
    if (btnEl) btnEl.classList.add('ativo');
  }
  _renderTabelaPedidos();
}

// Badge de prioridade — o servidor já manda nível + motivo calculados (ver
// lib/prioridade.js); aqui só formata visualmente, sem recalcular nada.
const _PRIOR_INFO = {
  critico: { label:'Crítico', cor:'var(--red)' },
  atencao: { label:'Atenção', cor:'var(--amber)' },
  normal:  { label:'Normal',  cor:'var(--text3)' },
};
function _badgePrioridade(prioridade) {
  if (!prioridade) return '<span style="font-size:11px;color:var(--text3)">—</span>';
  const info = _PRIOR_INFO[prioridade.nivel] || _PRIOR_INFO.normal;
  return `<span class="badge" style="background:${info.cor}22;color:${info.cor};border-color:transparent;cursor:help" title="${pfEsc(prioridade.motivo||'')}">${info.label}</span>`;
}

let _filtroPrioridade = '';
function filtrarPedidosPrioridade(nivel) {
  _filtroPrioridade = (_filtroPrioridade === nivel) ? '' : nivel;
  document.querySelectorAll('[id^="fprior-"]').forEach(b => b.classList.remove('ativo'));
  const mapa = { critico:'fprior-critico', atencao:'fprior-atencao' };
  if (_filtroPrioridade) {
    const btnEl = document.getElementById(mapa[_filtroPrioridade]);
    if (btnEl) btnEl.classList.add('ativo');
  }
  _renderTabelaPedidos();
}

function _atualizarBadgesFiltroTransp(lista) {
  // Atualiza select de turno — sempre com a lista completa
  const c = fn => lista.filter(fn).length;
  const sel = document.getElementById('sel-fturno');
  if (sel) {
    const turnoEfetivo = p => p.sep_turno || p.turno_distribuicao || '';
    sel.options[0].text = `Todos (${lista.length})`;
    sel.options[1].text = `Manhã (${c(p => turnoEfetivo(p) === 'Manha')})`;
    sel.options[2].text = `Tarde (${c(p => turnoEfetivo(p) === 'Tarde')})`;
    sel.options[3].text = `Noite (${c(p => turnoEfetivo(p) === 'Noite')})`;
    sel.options[4].text = `Sem turno (${c(p => !turnoEfetivo(p))})`;
  }
  // Botões de transportadora — também parte da lista completa no carregamento inicial
  _atualizarBadgesTransp(lista);
}

function _atualizarBadgesTransp(lista) {
  // Atualiza contadores de transportadora com base na lista passada (pode ser filtrada por turno)
  const c = fn => lista.filter(fn).length;
  const t = k  => String(k||'').toUpperCase();
  const badges = {
    'ftransp-drive':   `Drive Thru (${c(p=>t(p.transportadora).includes('DRIVE'))})`,
    'ftransp-prime':   `⭐ Prime (${c(p=>p.tem_prime)})`,
    'ftransp-sedex':   `SEDEX (${c(p=>t(p.transportadora).includes('SEDEX'))})`,
    'ftransp-pac':     `PAC (${c(p=>t(p.transportadora).includes('PAC'))})`,
    'ftransp-motoboy': `MOTOBOY (${c(p=>t(p.transportadora).includes('MOTOBOY'))})`,
  };
  Object.entries(badges).forEach(([id, txt]) => {
    const el = document.getElementById(id); if (el) el.textContent = txt;
  });
}

let _pedidosSortCol = null; // 'skus' | 'itens' | null
let _pedidosSortDir = 1;    // 1 = crescente, -1 = decrescente

function ordenarPedidosPor(coluna) {
  if (_pedidosSortCol === coluna) _pedidosSortDir = -_pedidosSortDir;
  else { _pedidosSortCol = coluna; _pedidosSortDir = 1; }
  ['skus','itens'].forEach(c => {
    const el = document.getElementById('seta-ord-' + c);
    if (!el) return;
    if (_pedidosSortCol !== c) { el.textContent = '↕'; el.style.opacity = '.4'; }
    else { el.textContent = _pedidosSortDir === 1 ? '↑' : '↓'; el.style.opacity = '1'; }
  });
  _renderTabelaPedidos();
}

function _renderTabelaPedidos() {
  const tbody = document.getElementById('tbody-ped');
  if (!tbody) return;
  let lista = _pedidosLista;
  // Filtro de turno — usa sep_turno (turno_distribuicao → separadores.turno; sem default,
  // pedido ainda não distribuído fica sem turno até ser realmente distribuído)
  if (_filtroTurno === '_sem_turno') lista = lista.filter(p => !(p.sep_turno || p.turno_distribuicao));
  else if (_filtroTurno) lista = lista.filter(p => (p.sep_turno || p.turno_distribuicao) === _filtroTurno);
  // Filtro de transportadora / tipo
  if (_filtroTransp === 'PRIME') {
    lista = lista.filter(p => p.tem_prime);
  } else if (_filtroTransp === 'DRIVE') {
    lista = lista.filter(p => String(p.transportadora||'').toUpperCase().includes('DRIVE'));
  } else if (_filtroTransp) {
    lista = lista.filter(p => String(p.transportadora||'').toUpperCase().includes(_filtroTransp));
  }
  // Filtro de prioridade (NORMAL/ATENÇÃO/CRÍTICO, calculado no servidor — ver lib/prioridade.js)
  if (_filtroPrioridade) lista = lista.filter(p => p.prioridade?.nivel === _filtroPrioridade);
  // Filtro de status geral (pipeline inteiro, não só separação — ver _statusGeral)
  const filtroStatus = document.getElementById('filtro-ped-status')?.value || '';
  if (filtroStatus) lista = lista.filter(p => _statusGeral(p) === filtroStatus);

  // Ordenação por SKUs/Itens (setas no cabeçalho) — aplicada antes de virar
  // _pedidosListaFiltrada, pra tabela, totalizadores e impressão de
  // etiquetas baterem todos com a mesma ordem exibida.
  if (_pedidosSortCol) {
    lista = [...lista].sort((a, b) => {
      const val = p => _pedidosSortCol === 'skus' ? (parseInt(p.itens)||0) : (parseInt(p.total_itens||p.itens)||0);
      return (val(a) - val(b)) * _pedidosSortDir;
    });
  }
  _pedidosListaFiltrada = lista;

  // Botão "Reatribuir Todos" — só faz sentido filtrando por um colaborador específico
  const btnReatr = document.getElementById('btn-reatribuir-todos');
  if (btnReatr) {
    const usrFiltro = document.getElementById('filtro-ped-sep')?.value || '';
    const pendentesDoUsr = lista.filter(p => p.status === 'pendente').length;
    btnReatr.style.display = (usrFiltro && pendentesDoUsr > 0) ? 'inline-flex' : 'none';
    btnReatr.textContent = `Reatribuir ${pendentesDoUsr} pendente(s)`;
  }

  // Botão "Redefinir Todos" — limpa em lote pedidos travados de teste (status
  // pendente/separando) de um colaborador específico, voltando pra fila sem
  // separador. Mesma condição de "só filtrando um colaborador" do Reatribuir,
  // mas cobre também 'separando' (Reatribuir só mexe em pendente).
  const btnRedef = document.getElementById('btn-redefinir-todos');
  if (btnRedef) {
    const usrFiltro = document.getElementById('filtro-ped-sep')?.value || '';
    const alvo = lista.filter(p => p.status === 'pendente' || p.status === 'separando').length;
    btnRedef.style.display = (usrFiltro && alvo > 0) ? 'inline-flex' : 'none';
    btnRedef.textContent = `Redefinir ${alvo} pedido(s)`;
  }

  // ── Totalizadores ──────────────────────────────────────────────
  const totEl = document.getElementById('ped-totalizadores');
  if (totEl) {
    if (!lista.length) {
      totEl.style.display = 'none';
    } else {
      const totalPedidos = lista.length;
      const totalSkus    = lista.reduce((s, p) => s + (parseInt(p.itens) || 0), 0);
      const totalItens   = lista.reduce((s, p) => s + (parseInt(p.total_itens || p.itens) || 0), 0);
      const totalMin     = lista.reduce((s, p) => {
        const it = parseInt(p.total_itens || p.itens) || 0;
        if (!it) return s;
        return s + _minutosEstimados(it, p.pontuacao || 0, p.itens);
      }, 0);
      const tempoFmt = totalMin >= 60
        ? `~${Math.floor(totalMin/60)}h ${totalMin%60 > 0 ? totalMin%60+'min' : ''}`.trim()
        : `~${totalMin} min`;
      const corTempo = totalMin > 120 ? 'var(--red)' : totalMin > 60 ? 'var(--amber)' : 'var(--green)';
      const stat = (label, val, cor) =>
        `<div style="display:flex;flex-direction:column;align-items:center;padding:0 10px;border-left:1px solid var(--border)">
          <span style="font-size:11px;font-weight:700;color:var(--text3);letter-spacing:.2px;white-space:nowrap">${label}</span>
          <span style="font-size:13px;font-weight:800;color:${cor};font-family:'Space Mono',monospace;line-height:1.2">${val}</span>
        </div>`;
      totEl.style.display = 'flex';
      totEl.innerHTML =
        stat('Pedidos',    totalPedidos,                      'var(--accent)') +
        stat('SKUs',       totalSkus.toLocaleString('pt-BR'), 'var(--text)')   +
        stat('Itens',      totalItens.toLocaleString('pt-BR'),'var(--text)')   +
        stat('Tempo est.', tempoFmt,                          corTempo);
    }
  }
  // ───────────────────────────────────────────────────────────────
  if (!lista.length) {
    tbody.innerHTML = '<tr><td colspan="11" style="color:var(--text3);text-align:center;padding:28px">Nenhum pedido</td></tr>';
    return;
  }
  const isDrive = p => String(p.transportadora||'').toUpperCase().includes('DRIVE');
  tbody.innerHTML = lista.map(p => {
    const corNum   = isDrive(p) ? 'var(--red)' : 'var(--accent)';
    const corTransp = isDrive(p) ? 'var(--red)' : 'var(--indigo)';
    const primeBadge = p.tem_prime
      ? '<span class="badge badge-warning" style="margin-left:5px"><i class="ti ti-star-filled" aria-hidden="true"></i>Prime</span>'
      : '';
    return `<tr>
      <td style="font-weight:700;font-family:'Space Mono',monospace;font-size:12px">
        <span style="color:${corNum};cursor:pointer;text-decoration:underline dotted;text-underline-offset:3px"
          onclick="abrirRastreioPedido('${p.numero_pedido}')"
          title="Ver rastreio completo">${p.numero_pedido}</span>
      </td>
      <td style="font-size:11px;color:var(--text2);max-width:130px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${p.cliente||''}">${p.cliente||'—'}</td>
      <td style="font-size:11px;font-weight:700;color:${corTransp}">${p.transportadora||'—'}${primeBadge}</td>
      <td style="font-size:11px;white-space:nowrap">${p.estado ? `<span title="${_fiscalLabel(p.estado) || 'estado não mapeado'}" style="font-weight:700;color:var(--text2)">${p.estado}</span>${_fiscalLabel(p.estado) ? ` <span class="pill" style="font-size:11px;padding:1px 6px;background:${_fiscalLabel(p.estado)==='NF cheia'?'rgba(87,185,129,.15)':'rgba(139,92,246,.15)'};color:${_fiscalLabel(p.estado)==='NF cheia'?'var(--green)':'var(--indigo)'};border:1px solid ${_fiscalLabel(p.estado)==='NF cheia'?'rgba(87,185,129,.35)':'rgba(139,92,246,.35)'}">${_fiscalLabel(p.estado)}</span>` : ''}` : '<span style="color:var(--text3)">—</span>'}</td>
      <td style="font-size:11px;color:var(--amber);font-weight:600;white-space:nowrap">${p.aguardando_desde||'—'}</td>
      <td>${_badgePrioridade(p.prioridade)}</td>
      <td style="font-size:12px;color:var(--text2)">${p.separador_nome||'—'}</td>
      <td><span class="pill ${_statusGeral(p)}">${_statusGeralLabel[_statusGeral(p)]}</span></td>
      <td style="font-weight:600;text-align:center;color:var(--accent);cursor:pointer;text-decoration:underline dotted;text-underline-offset:3px"
        onclick="abrirCorredoresSku(${p.id},'${p.numero_pedido}')" title="Ver em quais corredores estão essas SKUs">${p.itens||'—'}</td>
      <td style="font-weight:700;text-align:center;color:${(p.total_itens||p.itens||0)>100?'var(--red)':(p.total_itens||p.itens||0)>30?'var(--amber)':'var(--text)'}">${p.total_itens||p.itens||'—'}</td>
      <td style="text-align:center" id="timer-ped-${p.id}">${p.status==='separando' && p.iniciado_em
        ? badgeTimerAoVivo(p.iniciado_em, p.total_itens||p.itens, p.pontuacao, p.tempo_aguardando_min, p.aguardando_repositor_desde, p.itens)
        : badgeTempoSep(p.total_itens||p.itens, p.pontuacao, p.itens)}</td>
    </tr>`;
  }).join('');
  // Atualiza timers ao vivo a cada 30 segundos para pedidos em separação
  clearInterval(window._timerPedidos);
  const pedidosSeparando = lista.filter(p => p.status === 'separando' && p.iniciado_em);
  if (pedidosSeparando.length) {
    window._timerPedidos = setInterval(() => {
      pedidosSeparando.forEach(p => {
        const cel = document.getElementById(`timer-ped-${p.id}`);
        if (cel) cel.innerHTML = badgeTimerAoVivo(p.iniciado_em, p.total_itens||p.itens, p.pontuacao, p.tempo_aguardando_min, p.aguardando_repositor_desde, p.itens);
      });
    }, 30000);
  }
}




/* ── Corredores das SKUs de um pedido (modal) ────────────────────────
   Aberto ao clicar no número de SKUs da tabela de Pedidos — agrupa os
   itens do pedido por rua (letra inicial do endereço, mesmo critério de
   _ruaPrincipalLote em routes/pedidos.js) pra mostrar rápido onde estão
   fisicamente espalhados, sem precisar abrir o rastreio completo. */
async function abrirCorredoresSku(pedidoId, numeroPedido) {
  let modal = document.getElementById('ped-corredores-modal');
  if (!modal) {
    modal = document.createElement('div');
    modal.id = 'ped-corredores-modal';
    modal.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.5);z-index:9999;display:flex;align-items:center;justify-content:center;padding:16px';
    modal.onclick = e => { if (e.target === modal) modal.style.display = 'none'; };
    document.body.appendChild(modal);
  }
  modal.style.display = 'flex';
  modal.innerHTML = `
    <div style="background:var(--surface);border-radius:16px;width:min(440px,96vw);max-height:80vh;overflow-y:auto;box-shadow:0 20px 60px rgba(0,0,0,.4)">
      <div style="display:flex;align-items:center;justify-content:space-between;padding:14px 18px;border-bottom:1px solid var(--border)">
        <div style="font-weight:800;font-size:14px;color:var(--text)">Corredores — Pedido #${pfEsc(numeroPedido)}</div>
        <button onclick="document.getElementById('ped-corredores-modal').style.display='none'" style="background:transparent;border:none;font-size:20px;cursor:pointer;color:var(--text3);line-height:1">✕</button>
      </div>
      <div id="ped-corredores-corpo" style="padding:16px 18px">
        <div style="text-align:center;padding:20px;color:var(--text3)">Carregando...</div>
      </div>
    </div>`;

  const itens = await apiFetch(`/pedidos/${pedidoId}/itens`);
  const corpo = document.getElementById('ped-corredores-corpo');
  if (!corpo) return;
  if (!Array.isArray(itens) || !itens.length) {
    corpo.innerHTML = '<div style="text-align:center;padding:20px;color:var(--text3)">Nenhum item encontrado.</div>';
    return;
  }
  const porRua = {};
  itens.forEach(i => {
    const end = String(i.endereco||'').split(',')[0].trim().toUpperCase();
    const rua = end.match(/^([A-Z]+)/)?.[1] || (end || 'SEM ENDEREÇO');
    (porRua[rua] = porRua[rua] || []).push(i);
  });
  const ruas = Object.keys(porRua).sort((a,b) => a.localeCompare(b, 'pt-BR'));
  corpo.innerHTML = `
    <div style="font-size:11px;color:var(--text3);margin-bottom:10px">${ruas.length} corredor${ruas.length===1?'':'es'} · ${itens.length} SKU${itens.length===1?'':'s'}</div>
    ${ruas.map(rua => `
      <div style="margin-bottom:12px">
        <div style="display:flex;align-items:center;gap:8px;margin-bottom:6px">
          <span style="font-family:'Space Mono',monospace;font-weight:800;font-size:12px;color:var(--accent);background:rgba(79,70,229,.12);border:1px solid var(--accent);border-radius:6px;padding:2px 10px">RUA ${pfEsc(rua)}</span>
          <span style="font-size:11px;color:var(--text3)">${porRua[rua].length} SKU${porRua[rua].length===1?'':'s'}</span>
        </div>
        ${porRua[rua].map(i => `
          <div style="display:flex;justify-content:space-between;gap:10px;padding:5px 8px;font-size:12px;border-bottom:1px solid var(--border)">
            <span style="color:var(--text2);overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${pfEsc(i.descricao||i.codigo||'—')}</span>
            <span style="color:var(--text3);font-family:monospace;white-space:nowrap;flex-shrink:0">${pfEsc(i.endereco||'—')} · x${i.quantidade||1}</span>
          </div>`).join('')}
      </div>`).join('')}`;
}

/* ── Rastreio de pedido (modal) ──────────────────────────────────── */
async function abrirRastreioPedido(numero) {
  // Cria ou reutiliza o modal
  let modal = document.getElementById('ped-rastreio-modal');
  if (!modal) {
    modal = document.createElement('div');
    modal.id = 'ped-rastreio-modal';
    modal.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.5);z-index:9999;display:flex;align-items:center;justify-content:center;padding:16px';
    modal.onclick = e => { if (e.target === modal) fecharRastreioPedido(); };
    document.body.appendChild(modal);
  }
  modal.style.display = 'flex';
  modal.innerHTML = `
    <div style="background:var(--surface);border-radius:16px;width:min(900px,98vw);max-height:92vh;overflow-y:auto;box-shadow:0 20px 60px rgba(0,0,0,.4)">
      <div style="display:flex;align-items:center;justify-content:space-between;padding:16px 20px;border-bottom:1px solid var(--border);flex-shrink:0">
        <div style="font-family:'Space Mono',monospace;font-size:16px;font-weight:800;color:var(--text)">Rastreio do Pedido <span style="color:var(--accent)">#${numero}</span></div>
        <div style="display:flex;align-items:center;gap:10px">
          <button class="btn btn-outline btn-sm" onclick="retornarPedidoParaFila('${numero}')">Voltar pra fila</button>
          <button onclick="fecharRastreioPedido()" style="background:transparent;border:none;font-size:22px;cursor:pointer;color:var(--text3);line-height:1">✕</button>
        </div>
      </div>
      <div id="ped-rastreio-conteudo" style="padding:16px 20px">
        <div style="text-align:center;padding:40px;color:var(--text3)">Buscando...</div>
      </div>
    </div>`;

  const dados = await apiFetch(`/performance/pedido/${encodeURIComponent(numero)}`);
  const cont  = document.getElementById('ped-rastreio-conteudo');
  if (!cont) return;
  if (!dados || dados.erro) {
    cont.innerHTML = `<div style="color:var(--red);padding:20px;text-align:center">${dados?.erro || 'Pedido não encontrado'}</div>`;
    return;
  }
  cont.innerHTML = pfRenderPedidoDetalhe(dados);
}

function fecharRastreioPedido() {
  const modal = document.getElementById('ped-rastreio-modal');
  if (modal) modal.style.display = 'none';
}

// Desfaz a distribuição: volta o pedido pra fila (status=pendente, sem
// separador), pra corrigir atribuição errada. Não mexe em itens já escaneados.
async function retornarPedidoParaFila(numero) {
  let ped;
  try {
    const res = await fetch(`${API}/pedidos?numero_pedido=${encodeURIComponent(numero)}`, { credentials:'include' });
    const rows = await res.json();
    ped = rows?.[0];
  } catch(e) { toast('Erro ao buscar pedido!','erro'); return; }
  if (!ped) { toast('Pedido não encontrado!','erro'); return; }
  if (ped.status === 'pendente' && !ped.separador_id) { toast('Esse pedido já está na fila, sem colaborador.','info'); return; }
  wmsConfirm({
    titulo:     `Voltar pedido #${numero} pra fila?`,
    sub:        `Remove ${ped.separador_nome ? `de "${ped.separador_nome}"` : 'o colaborador atual'} e volta o status pra Pendente. Itens já escaneados não são desfeitos.`,
    btnOk:      'Voltar pra fila',
    btnOkClass: 'btn-danger',
  }, async () => {
    try {
      const res = await fetch(`${API}/pedidos/${ped.id}/redefinir`, { credentials:'include', method:'PUT' });
      const dados = await res.json();
      if (!res.ok) { toast(dados.erro || 'Erro!','erro'); return; }
      toast('Pedido de volta pra fila!','sucesso');
      fecharRastreioPedido();
      carregarPedidos();
    } catch(e) { toast('Erro!','erro'); }
  });
}


async function atribuirSeparador(pid, sid) {
  if (!sid) return;
  try {
    await fetch(`${API}/pedidos/${pid}/separador`, { credentials:'include', method:'PUT', headers:{'Content-Type':'application/json'}, body:JSON.stringify({separador_id:sid}) });
    toast('Usuário atribuído!', 'sucesso');
  } catch(e) { toast('Erro ao atribuir!', 'erro'); }
}

/* ── Reatribuir em lote os pedidos pendentes do colaborador filtrado ──────
   Só mexe em pedidos com status='pendente' — pedidos já em separação não
   são tocados, pra não bagunçar trabalho já em andamento. */
let _reatribuirPedidos = [];

async function abrirReatribuirTodos() {
  const pendentes = (_pedidosListaFiltrada || []).filter(p => p.status === 'pendente');
  if (!pendentes.length) { toast('Nenhum pedido pendente na lista atual.', 'aviso'); return; }
  _reatribuirPedidos = pendentes;

  const nomeAtual = document.getElementById('filtro-ped-sep')?.value || 'colaborador atual';
  const sub = document.getElementById('modal-reatribuir-sub');
  if (sub) sub.textContent = `${pendentes.length} pedido(s) pendente(s) de ${nomeAtual} serão movidos para o novo colaborador.`;

  const sel = document.getElementById('modal-reatribuir-sel');
  if (sel) {
    sel.innerHTML = '<option value="">— Carregando colaboradores...</option>';
    try {
      const res = await fetch(`${API}/usuarios`, { credentials:'include' });
      const users = await res.json();
      const seps = users.filter(u => u.status === 'ativo' && u.perfil === 'separador' && u.nome !== nomeAtual);
      sel.innerHTML = '<option value="">— Selecione o destino —</option>' +
        '<option value="fila">↩ Devolver para a fila (sem separador)</option>' +
        seps.map(s => `<option value="${s.id}">${s.nome}</option>`).join('');
    } catch(e) {
      sel.innerHTML = '<option value="">— Selecione o destino —</option>' +
        '<option value="fila">↩ Devolver para a fila (sem separador)</option>';
    }
  }
  document.getElementById('modal-reatribuir').style.display = 'flex';
}

function _fecharModalReatribuir() {
  document.getElementById('modal-reatribuir').style.display = 'none';
}

async function _confirmarReatribuir() {
  const sid = document.getElementById('modal-reatribuir-sel')?.value;
  if (!sid) { toast('Selecione um destino.', 'aviso'); return; }
  const paraFila = sid === 'fila';
  _fecharModalReatribuir();
  let ok = 0, falhas = 0;
  for (const p of _reatribuirPedidos) {
    try {
      const res = await fetch(`${API}/pedidos/${p.id}/separador`, {
        credentials:'include', method:'PUT', headers:{'Content-Type':'application/json'},
        body: JSON.stringify({ separador_id: paraFila ? null : parseInt(sid) })
      });
      if (res.ok) ok++; else falhas++;
    } catch(e) { falhas++; }
  }
  const acao = paraFila ? 'devolvido(s) para a fila' : 'reatribuído(s)';
  toast(`${ok} pedido(s) ${acao}${falhas ? ` — ${falhas} falharam` : ''}`, falhas ? 'aviso' : 'sucesso');
  _reatribuirPedidos = [];
  carregarPedidos();
}

// Reset em lote — volta status pra 'pendente' e tira o separador de todos os
// pedidos pendente/separando filtrados atualmente (ex.: limpar pedidos de
// teste que ficaram travados em "Separando"). Reusa o mesmo endpoint que já
// existe pra um pedido só (PUT /pedidos/:id/redefinir), só que em lote.
async function confirmarRedefinirTodos() {
  const alvo = (_pedidosListaFiltrada || []).filter(p => p.status === 'pendente' || p.status === 'separando');
  if (!alvo.length) { toast('Nenhum pedido pendente/separando na lista atual.', 'aviso'); return; }
  const nomeAtual = document.getElementById('filtro-ped-sep')?.value || 'colaborador atual';
  wmsConfirm({
    titulo:     `Redefinir ${alvo.length} pedido(s) de ${nomeAtual}?`,
    sub:        `Volta o status pra Pendente e remove o separador de todos os pedidos pendente/separando filtrados. Itens já escaneados não são desfeitos.`,
    btnOk:      'Redefinir todos',
    btnOkClass: 'btn-danger',
  }, async () => {
    let ok = 0, falhas = 0;
    for (const p of alvo) {
      try {
        const res = await fetch(`${API}/pedidos/${p.id}/redefinir`, { credentials:'include', method:'PUT' });
        if (res.ok) ok++; else falhas++;
      } catch(e) { falhas++; }
    }
    toast(`${ok} pedido(s) redefinido(s)${falhas ? ` — ${falhas} falharam` : ''}`, falhas ? 'aviso' : 'sucesso');
    carregarPedidos();
  });
}




/* ══════════════════════════════════════════
   USUÁRIOS
══════════════════════════════════════════ */
function coletarPerfisMarcados() {
  return Array.from(document.querySelectorAll('.usr-perm:checked')).map(el => el.value);
}




let _usrTodos = [];
let _usrFiltroTurno = 'todos';

const _turnoLabel = { Manha:'Manhã', Tarde:'Tarde', Noite:'Noite' };
const _PERFIL_NOME = { supervisor:'Supervisão', separador:'Separação', repositor:'Reposição', checkout:'Checkout', embalador:'Embalagem', gestor:'Gestão' };

function filtrarTurnoUsr(turno) {
  _usrFiltroTurno = turno;
  ['todos','Manha','Tarde','Noite'].forEach(t => {
    document.getElementById(`uf-${t.toLowerCase()}`)?.classList.toggle('ativo', t === turno);
  });
  _renderListaUsuarios();
  const lista = document.getElementById('lista-usuarios');
  if (lista) lista.scrollTop = 0;
}

// Agrupa por turno (Manhã, Tarde, Noite, depois quem não tem turno), cada grupo
// em ordem alfabética. Aceita "Manha"/"Manhã" e variações de caixa.
function _agruparUsuariosPorTurno(lista) {
  const chave = t => {
    const s = String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    return s.startsWith('man') ? 'Manha' : s.startsWith('tar') ? 'Tarde' : s.startsWith('noi') ? 'Noite' : '';
  };
  const grupos = { Manha: [], Tarde: [], Noite: [], '': [] };
  lista.forEach(u => grupos[chave(u.turno)].push(u));
  const rotulo = { Manha:'Manhã', Tarde:'Tarde', Noite:'Noite', '':'Sem turno' };
  return ['Manha','Tarde','Noite',''].map(k => ({
    turno: k, rotulo: rotulo[k],
    itens: grupos[k].sort((a, b) => String(a.nome).localeCompare(String(b.nome), 'pt-BR')),
  })).filter(g => g.itens.length);
}

function _htmlLinhaUsuario(u, ehGestor) {
  const extras = (u.perfis_acesso || '').split(',').filter(Boolean).filter(p => p !== u.perfil);
  const acessos = [u.perfil, ...extras].map(p => _PERFIL_NOME[p] || p).join(' · ');
  const ativo = u.status === 'ativo';
  return `<div class="usr-row ${escHtml(u.status)}">
      <div class="usr-info">
        <div class="usr-name">${escHtml(u.nome)}${ativo ? '' : '<span class="usr-tag-inativo">inativo</span>'}</div>
        <div class="usr-sub">@${escHtml(u.login)} · ${escHtml(acessos)}</div>
      </div>
      <div class="usr-actions">
        <button class="usr-btn edit" onclick="abrirEditarUsuario(${Number(u.id)})">Editar</button>
        <button class="usr-btn" title="${ativo ? 'Desativar' : 'Ativar'}"
          data-nome="${escHtml(u.nome)}" data-login="${escHtml(u.login)}" data-perfil="${escHtml(u.perfil)}" data-turno="${escHtml(u.turno || '')}"
          onclick="alterarStatusUsuario(${Number(u.id)},'${ativo ? 'inativo' : 'ativo'}',this.dataset.nome,this.dataset.login,this.dataset.perfil,this.dataset.turno)">
          <i class="ti ti-${ativo ? 'player-pause' : 'player-play'}" aria-hidden="true"></i>
        </button>
        ${ehGestor ? `<button class="usr-btn" title="Permissões granulares" data-nome="${escHtml(u.nome)}" onclick="abrirPermissoesUsuario(${Number(u.id)},this.dataset.nome)"><i class="ti ti-shield-lock" aria-hidden="true"></i></button>` : ''}
        <button class="usr-btn del" title="Excluir" data-nome="${escHtml(u.nome)}" onclick="excluirUsuario(${Number(u.id)},this.dataset.nome)"><i class="ti ti-trash" aria-hidden="true"></i></button>
      </div>
    </div>`;
}

function _renderListaUsuarios() {
  const el = document.getElementById('lista-usuarios');
  if (!el) return;
  const busca = (document.getElementById('usr-busca')?.value || '').trim().toLowerCase();
  const lista = _usrTodos.filter(u =>
    (_usrFiltroTurno === 'todos' || _agruparUsuariosPorTurno([u])[0]?.turno === _usrFiltroTurno) &&
    (!busca || `${u.nome} ${u.login}`.toLowerCase().includes(busca)));
  const countEl = document.getElementById('usr-count');
  if (countEl) countEl.textContent = `• ${lista.length} de ${_usrTodos.length}`;
  if (!lista.length) {
    el.innerHTML = '<div style="color:var(--text3);text-align:center;padding:24px;font-size:13px">Nenhum usuário encontrado</div>';
    return;
  }
  const ehGestor = typeof usuarioAtual !== 'undefined' && usuarioAtual?.perfil === 'gestor';
  el.innerHTML = _agruparUsuariosPorTurno(lista).map(g =>
    `<div class="usr-grupo-hd"><span>${g.rotulo}</span><span>${g.itens.length}</span></div>` +
    g.itens.map(u => _htmlLinhaUsuario(u, ehGestor)).join('')
  ).join('');
}

// Exporta login + senha inicial (padrão PrimeiroNome@2026) só de quem ainda
// não trocou a senha — depois da troca a senha original vira irrecuperável
// (fica só o hash bcrypt no banco), então não tem como listar a senha atual.
function exportarUsuariosExcel() {
  if (!_usrTodos.length) { toast('Carregue os usuários antes de exportar!','aviso'); return; }
  try {
    const rows = [['NOME','LOGIN','PERFIL','TURNO','STATUS','SENHA INICIAL (' + new Date().getFullYear() + ')']];
    _usrTodos.forEach(u => {
      const primeiroNome = (u.nome||'').trim().split(' ')[0];
      const senhaSugerida = u.senha_temporaria ? `${primeiroNome}@${new Date().getFullYear()}` : 'Já alterada pelo usuário';
      rows.push([u.nome, u.login, u.perfil, _turnoLabel[u.turno]||u.turno||'', u.status, senhaSugerida]);
    });
    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.aoa_to_sheet(rows);
    ws['!cols'] = [{wch:25},{wch:18},{wch:12},{wch:10},{wch:10},{wch:22}];
    XLSX.utils.book_append_sheet(wb, ws, 'Usuários');
    XLSX.writeFile(wb, `usuarios_acessos_${hojeLocal()}.xlsx`);
    toast('Excel exportado! Apague o arquivo depois de distribuir as senhas.','sucesso');
  } catch(e) { toast('Erro ao exportar!','erro'); }
}

// ── V12: Permissões granulares (só gestor) ─────────────────────────────────
const PERM_LABEL = { ver:'Ver', criar:'Criar', editar:'Editar', excluir:'Excluir', executar:'Executar', aprovar:'Aprovar', administrar:'Administrar' };
let _permUsuarioAtualId = null;

async function abrirPermissoesUsuario(id, nome) {
  _permUsuarioAtualId = id;
  let modal = document.getElementById('modal-permissoes');
  if (!modal) {
    modal = document.createElement('div');
    modal.id = 'modal-permissoes';
    modal.style.cssText = 'display:none;position:fixed;inset:0;background:rgba(0,0,0,.45);z-index:9999;align-items:center;justify-content:center';
    modal.onclick = e => { if (e.target === modal) modal.style.display = 'none'; };
    document.body.appendChild(modal);
  }
  modal.style.display = 'flex';
  modal.innerHTML = `
    <div style="background:var(--surface);border-radius:16px;padding:24px;width:420px;max-width:95vw;max-height:85vh;overflow-y:auto;box-shadow:0 8px 32px rgba(0,0,0,.3)" onclick="event.stopPropagation()">
      <div style="font-size:15px;font-weight:700;color:var(--text);margin-bottom:4px">Permissões — ${nome}</div>
      <div style="font-size:12px;color:var(--text3);margin-bottom:14px">Por padrão, o acesso segue o perfil. Revogar aqui bloqueia essa ação especificamente pra este usuário, mesmo que o perfil normalmente permita.</div>
      <div id="perm-lista" style="display:flex;flex-direction:column;gap:8px">Carregando...</div>
      <div style="display:flex;gap:10px;margin-top:16px">
        <button onclick="document.getElementById('modal-permissoes').style.display='none'" class="btn btn-outline" style="flex:1;padding:10px">Fechar</button>
      </div>
    </div>`;
  await _renderPermissoesLista(id);
}

async function _renderPermissoesLista(id) {
  const el = document.getElementById('perm-lista');
  if (!el) return;
  try {
    const [acoes, overrides] = await Promise.all([
      apiFetch('/permissoes/acoes'),
      apiFetch(`/permissoes/usuarios/${id}`),
    ]);
    const porAcao = Object.fromEntries((overrides||[]).map(o => [o.acao, o.concedida]));
    el.innerHTML = acoes.map(a => {
      const estado = porAcao[a] === undefined ? 'padrao' : (porAcao[a] ? 'permitido' : 'revogado');
      const cor = estado === 'revogado' ? 'var(--red)' : estado === 'permitido' ? 'var(--green)' : 'var(--text3)';
      const label = estado === 'revogado' ? 'Revogado' : estado === 'permitido' ? 'Permitido' : 'Padrão (perfil)';
      return `
      <div style="display:flex;align-items:center;justify-content:space-between;padding:8px 10px;background:var(--surface2);border-radius:8px">
        <span style="font-size:13px;font-weight:600;color:var(--text)">${PERM_LABEL[a]||a}</span>
        <div style="display:flex;align-items:center;gap:8px">
          <span style="font-size:11px;font-weight:700;color:${cor}">${label}</span>
          <select onchange="_mudarPermissao('${a}', this.value)" style="font-size:11px;padding:4px 6px;border:1px solid var(--border);border-radius:6px;background:var(--surface)">
            <option value="padrao" ${estado==='padrao'?'selected':''}>Padrão</option>
            <option value="permitido" ${estado==='permitido'?'selected':''}>Permitir</option>
            <option value="revogado" ${estado==='revogado'?'selected':''}>Revogar</option>
          </select>
        </div>
      </div>`;
    }).join('');
  } catch(e) { el.innerHTML = '<div style="color:var(--red);font-size:12px">Erro ao carregar permissões.</div>'; }
}

async function _mudarPermissao(acao, valor) {
  const id = _permUsuarioAtualId;
  if (!id) return;
  const resultado = valor === 'padrao'
    ? await apiFetch(`/permissoes/usuarios/${id}/${acao}`, { method:'DELETE' })
    : await apiFetch(`/permissoes/usuarios/${id}`, {
        method:'PUT', headers:{'Content-Type':'application/json'},
        body: JSON.stringify({ acao, concedida: valor === 'permitido' }),
      });
  if (resultado === null) { await _renderPermissoesLista(id); return; } // apiFetch já mostrou o erro
  toast('Permissão atualizada!', 'info');
  await _renderPermissoesLista(id);
}

async function vincularTodosSeparadores() {
  const btn = event?.target;
  if (btn) { btn.disabled = true; btn.textContent = 'Corrigindo...'; }
  try {
    const res  = await fetch(`${API}/separadores/vincular-todos`, { method:'POST', credentials:'include' });
    const data = await res.json();
    if (!res.ok) { toast(data.erro || 'Erro ao corrigir vínculos', 'erro'); return; }
    const msg = `${data.vinculados_matricula + data.vinculados_nome} vínculo(s) corrigido(s).` +
      (data.sem_vinculo?.length ? ` ${data.sem_vinculo.length} sem correspondência: ${data.sem_vinculo.map(s=>s.nome).join(', ')}` : ' Todos vinculados!');
    toast(msg, data.sem_vinculo?.length ? 'aviso' : 'sucesso');
    carregarUsuarios();
  } catch(e) { toast('Erro de rede', 'erro'); }
  finally { if (btn) { btn.disabled = false; btn.textContent = 'Corrigir vínculos'; } }
}

async function carregarUsuarios() {
  try {
    const res   = await fetch(`${API}/usuarios`, { credentials:'include' });
    const users = await res.json();
    _usrTodos = users;
    filtrarTurnoUsr(_usrFiltroTurno);
  } catch(e) { console.warn(e); }
}




// Sugere LOGIN (nome.sobrenome) e SENHA (PrimeiroNome@AnoAtual) a partir do
// nome completo, só enquanto o supervisor não tiver editado esses campos à
// mão (dataset.editado) — assim ele pode sobrescrever em caso de duplicidade.
function sugerirLoginSenha() {
  const nome = document.getElementById('usr-nome').value.trim();
  if (!nome) return;
  const partes = nome.split(/\s+/).filter(Boolean);
  const norm = p => p.normalize('NFD').replace(/[̀-ͯ]/g,'').replace(/[^a-zA-Z]/g,'').toLowerCase();
  const loginEl = document.getElementById('usr-login');
  if (loginEl && loginEl.dataset.editado !== '1') {
    const primeiro = norm(partes[0]||'');
    const ultimo   = partes.length > 1 ? norm(partes[partes.length-1]) : '';
    loginEl.value = ultimo ? `${primeiro}.${ultimo}` : primeiro;
  }
  const senhaEl = document.getElementById('usr-senha');
  if (senhaEl && senhaEl.dataset.editado !== '1') {
    const p0 = partes[0] || '';
    const primeiroCap = p0.charAt(0).toUpperCase() + p0.slice(1).toLowerCase();
    senhaEl.value = `${primeiroCap}@${new Date().getFullYear()}`;
  }
}

async function cadastrarUsuario() {
  const nome   = document.getElementById('usr-nome').value.trim();
  const login  = document.getElementById('usr-login').value.trim();
  const senha  = document.getElementById('usr-senha').value;
  const perfil = document.getElementById('usr-perfil').value;
  const subtipo_repositor = document.getElementById('usr-subtipo-repositor')?.value || 'geral';
  const turno  = document.getElementById('usr-turno').value;
  const perfis_acesso = coletarPerfisMarcados().filter(p => p !== perfil);
  if (!nome || !login || !senha) { toast('Preencha todos os campos!','aviso'); return; }
  if (senha.length < 6) { toast('Senha mínimo 6 caracteres!','aviso'); return; }
  try {
    const res = await fetch(`${API}/usuarios`, { credentials:'include', method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({ nome, login, senha, perfil, subtipo_repositor, turno, perfis_acesso }) });
    const data = await res.json();
    if (!res.ok) { toast(data.erro || 'Erro ao cadastrar!','erro'); return; }
    toast('Usuário cadastrado!','sucesso');
    document.getElementById('usr-nome').value = '';
    const loginEl = document.getElementById('usr-login'), senhaEl = document.getElementById('usr-senha');
    loginEl.value = ''; delete loginEl.dataset.editado;
    senhaEl.value = ''; delete senhaEl.dataset.editado;
    document.querySelectorAll('.usr-perm').forEach(el => {
      el.checked = false;
      const opt = el.closest('.perm-sel-opt');
      if (opt) opt.classList.remove('selecionado');
    });
    var addWrap = document.querySelector('#cad-usuarios .perm-sel-wrap');
    if (addWrap && typeof _atualizarPermSelValor === 'function') _atualizarPermSelValor(addWrap);
    carregarUsuarios();
  } catch(e) {
    toast('Erro ao cadastrar!','erro');
  }
}




async function alterarStatusUsuario(id, novoStatus, nome, login, perfil, turno) {
  try {
    await fetch(`${API}/usuarios/${id}`, { credentials:'include', method:'PUT', headers:{'Content-Type':'application/json'}, body:JSON.stringify({nome,login,perfil,turno:turno||'Manhã',status:novoStatus}) });
    toast(`Usuário ${novoStatus==='ativo'?'ativado':'desativado'}!`,'sucesso');
    carregarUsuarios();
  } catch(e) { toast('Erro!','erro'); }
}




// Imprime uma etiqueta por pedido (lista filtrada atual da tela) com código de
// barras Code128 do número do pedido — o mesmo valor que /pedidos/bipar espera
// ao escanear. Etiqueta dimensionada pra Zebra ZD-220 (~101,6 x 50,8mm); pra
// ajustar tamanho físico, mexer só no @page/.etiqueta em index.html.
// Agrupada por separador (sort estável — mantém a ordem de aguardando_desde
// dentro de cada grupo) pra sair "todas do colaborador A, depois B, ...".
function imprimirEtiquetas() {
  const lista = [...(_pedidosListaFiltrada || [])];
  if (!lista.length) { toast('Nenhum pedido na lista pra imprimir.','info'); return; }
  lista.sort((a, b) => (a.separador_nome || '~Sem separador').localeCompare(b.separador_nome || '~Sem separador', 'pt-BR'));
  _imprimirEtiquetasLista(lista);
}

// Motor de impressão reaproveitado por imprimirEtiquetas() (lista filtrada da tela de
// Pedidos) e imprimirEtiquetasLote() (pedidos de um lote formado) — mesmo layout de
// etiqueta (Zebra ZD-220) e mesmo código de barras Code128 do número do pedido.
function _imprimirEtiquetasLista(lista) {
  const cont = document.getElementById('etiquetas-print');
  if (!cont) return;
  cont.innerHTML = lista.map(p => `
    <div class="etiqueta">
      <div class="et-topo">
        <span class="et-topo-esq">
          <span class="et-pedido">#${pfEsc(p.numero_pedido)}</span>
          ${p.caixa_lote_num ? `<span class="et-caixa">CX ${pfEsc(p.caixa_lote_num)}</span>` : ''}
        </span>
        <span class="et-envio">${pfEsc(p.transportadora||'—')}${p.estado ? ` · ${pfEsc(p.estado)}` : ''}</span>
      </div>
      <div class="et-cliente">${pfEsc(p.cliente||'—')}</div>
      ${_fiscalLabel(p.estado) ? `<div class="et-fiscal">${pfEsc(_fiscalLabel(p.estado))}</div>` : ''}
      <div class="et-meta">${p.itens||p.skus||0} SKUs · ${p.total_itens||p.itens||0} itens · desde ${pfEsc(p.aguardando_desde||'—')}</div>
      <div class="et-barcode"><svg data-barcode="${pfEsc(p.numero_pedido)}"></svg></div>
    </div>`).join('');
  renderizarBarcodes();
  document.body.classList.add('imprimindo-etiquetas');
  // Força reflow completo antes de imprimir — chamar window.print() logo após
  // inserir muito conteúdo no DOM pode capturar a página antes do navegador
  // terminar de recalcular o layout, paginando só com a 1ª etiqueta.
  void cont.offsetHeight;
  requestAnimationFrame(() => requestAnimationFrame(() => window.print()));
}
window.addEventListener('afterprint', () => document.body.classList.remove('imprimindo-etiquetas'));

// Etiquetas só dos pedidos do(s) lote(s) já calculados no modal Formar Lotes — na
// mesma ordem 1,2,3... de cada lote, batendo com a legenda colorida da tela de
// separação do celular, pra colar uma etiqueta por caixa física na ordem certa.
function imprimirEtiquetasLote() {
  if (!_lotesPlano?.length) { toast('Calcule os lotes primeiro.','aviso'); return; }
  // Nº da caixa = posição do pedido dentro do PRÓPRIO lote (1,2,3...) — mesmo
  // índice que separador.js usa pra colorir o quadradinho de cada pedido na
  // tela de separação (_loteAtual.map((p,idx) => cx = idx+1)). Precisa ser
  // calculado por lote (não no flatMap todo), senão o 2º lote em diante
  // continuaria contando a partir do total do lote anterior.
  const lista = _lotesPlano.flatMap(l => l.pedidos.map((p, idx) => ({ ...p, caixa_lote_num: idx + 1 })));
  if (!lista.length) { toast('Nenhum pedido nos lotes calculados.','info'); return; }
  _imprimirEtiquetasLista(lista);
}




async function marcarEmbaladoLote() {
  const data = prompt('Pedidos aguardando desde (AAAA-MM-DD):', hojeLocal());
  if (!data) return;
  const nomesTxt = prompt('Nome do(s) separador(es), separados por vírgula:', '');
  if (!nomesTxt || !nomesTxt.trim()) return;
  const nomes = nomesTxt.split(',').map(n => n.trim()).filter(Boolean);
  let total = 0;
  try {
    const res = await fetch(`${API}/embalagem/lote/preview?data=${encodeURIComponent(data)}&separadores=${encodeURIComponent(nomes.join(','))}`, { credentials:'include' });
    ({ total } = await res.json());
  } catch(e) { toast('Erro ao verificar pedidos!','erro'); return; }
  if (!total) { toast('Nenhum pedido não embalado encontrado pra esses filtros.','info'); return; }
  wmsConfirm({
    titulo:     `Marcar ${total} pedido(s) como embalado?`,
    sub:        `Aguardando desde ${data}, de: ${nomes.join(', ')}. Quem ainda estava Pendente/Separando vai pra Concluído + Embalado direto, pulando separação e checkout. Ação não afeta pedidos já embalados.`,
    btnOk:      'Marcar embalado',
    btnOkClass: 'btn-primary',
  }, async () => {
    try {
      const res = await fetch(`${API}/embalagem/lote`, {
        credentials:'include', method:'PUT',
        headers:{'Content-Type':'application/json'},
        body: JSON.stringify({ data, separadores: nomes }),
      });
      const dados = await res.json();
      toast(dados.mensagem || 'Pedidos marcados como embalado!','sucesso');
      carregarPedidos();
    } catch(e) { toast('Erro!','erro'); }
  });
}




async function recalcularTempoEstimado() {
  try {
    const res = await fetch(`${API}/pedidos/ritmo-estimativa/recalcular`, { credentials:'include', method:'POST' });
    const dados = await res.json();
    if (!res.ok) { toast(dados.erro || 'Erro ao recalcular!','erro'); return; }
    _ritmoReal = dados;
    const buckets = Object.values(dados.buckets || {});
    const comAmostra = buckets.filter(b => b.ritmo !== null).length;
    toast(`Tempo estimado recalculado! ${comAmostra}/${buckets.length || 6} faixas com dado real.`,'sucesso');
    _renderTabelaPedidos();
  } catch(e) { toast('Erro ao recalcular tempo estimado!','erro'); }
}




function toggleMenuPedidosMais(e) {
  e && e.stopPropagation();
  document.getElementById('menu-pedidos-mais')?.classList.toggle('aberto');
}
function fecharMenuPedidosMais() {
  document.getElementById('menu-pedidos-mais')?.classList.remove('aberto');
}
document.addEventListener('click', fecharMenuPedidosMais);

async function excluirPedidosPendentes() {
  let total = 0;
  try {
    const res = await fetch(`${API}/pedidos?status=pendente`, { credentials:'include' });
    total = (await res.json()).length;
  } catch(e) { toast('Erro ao verificar pedidos pendentes!','erro'); return; }
  if (!total) { toast('Nenhum pedido pendente encontrado.','info'); return; }
  wmsConfirm({
    titulo:     `Excluir ${total} pedido(s) pendente(s)?`,
    sub:        'TODOS os pedidos com status Pendente serão excluídos permanentemente, incluindo cliente, itens e histórico. Ação irreversível.',
    btnOk:      'Excluir tudo',
    btnOkClass: 'btn-danger',
  }, async () => {
    try {
      const res = await fetch(`${API}/pedidos?status=pendente`, { credentials:'include', method:'DELETE' });
      const dados = await res.json();
      toast(dados.mensagem || 'Pedidos pendentes excluídos!','sucesso');
      carregarPedidos();
    } catch(e) { toast('Erro!','erro'); }
  });
}




async function limparPedidosVazios() {
  let total = 0;
  try {
    const res = await fetch(`${API}/pedidos/vazios`, { credentials:'include' });
    ({ total } = await res.json());
  } catch(e) { toast('Erro ao verificar pedidos vazios!','erro'); return; }
  if (!total) { toast('Nenhum pedido vazio encontrado.','info'); return; }
  wmsConfirm({
    titulo:     `Excluir ${total} pedido(s) vazio(s)?`,
    sub:        'Pedidos sem nenhum item, cliente, transportadora ou rua preenchidos, ainda pendentes e nunca distribuídos. Ação permanente.',
    btnOk:      'Excluir',
    btnOkClass: 'btn-danger',
  }, async () => {
    try {
      const res = await fetch(`${API}/pedidos/vazios`, { credentials:'include', method:'DELETE' });
      const dados = await res.json();
      toast(dados.mensagem || 'Pedidos vazios excluídos!','sucesso');
      carregarPedidos();
    } catch(e) { toast('Erro!','erro'); }
  });
}




function excluirUsuario(id, nome) {
  wmsConfirm({
    
    titulo:     `Excluir "${nome}"?`,
    sub:        'O usuário será removido permanentemente do sistema.',
    btnOk:      'Excluir',
    btnOkClass: 'btn-danger',
  }, async () => {
    try {
      await fetch(`${API}/usuarios/${id}`, { credentials:'include', method:'DELETE' });
      toast('Excluído!','sucesso'); carregarUsuarios();
    } catch(e) { toast('Erro!','erro'); }
  });
}




/* ══════════════════════════════════════════
   IMPORTAÇÃO
══════════════════════════════════════════ */
function handleDrop(e) {
  e.preventDefault(); document.getElementById('upload-area').classList.remove('drag');
  const files = Array.from(e.dataTransfer.files);
  if (files.length) processarArquivos(files);
}
function processarArquivo(e) {
  const files = Array.from(e.target.files);
  if (files.length) processarArquivos(files);
}
function processarArquivos(files) {
  mostrarStatus('⏳ Lendo arquivo(s)...', 'carregando');
  document.getElementById('preview-importacao').style.display = 'none';
  const htmls = files.filter(f => /\.html?$/i.test(f.name));
  if (htmls.length >= 2) return processarDoisHTMLs(htmls);
  processarArquivoFile(files[0]);
}




function processarArquivoFile(file) {
  mostrarStatus('⏳ Lendo arquivo...','carregando');
  document.getElementById('preview-importacao').style.display = 'none';
  if (/\.html?$/i.test(file.name)) return processarArquivoHTML(file);
  const reader = new FileReader();
  reader.onload = function(e) {
    try {
      // cellDates:false → datas voltam como número serial, nunca Date object
      const wb = XLSX.read(new Uint8Array(e.target.result), { type:'array', cellDates: false });
      let iItens = -1, iTransp = -1;
      // 1ª tentativa: nome da sheet (simples, sem regex unicode)
      for (let s = 0; s < wb.SheetNames.length; s++) {
        const n = wb.SheetNames[s].toLowerCase();
        if (n.includes('iten') || n.includes('item'))  iItens  = s;
        else if (n.includes('transp'))                  iTransp = s;
      }
      // 2ª tentativa: conteúdo — raw:true garante números brutos, sem conversão p/ Date
      if (iItens < 0) {
        for (let s = 0; s < wb.SheetNames.length; s++) {
          const rr = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[s]], { defval:'', header:1, raw: true });
          if (rr.length < 2) continue;
          const colA = String(rr[1][0]||'').trim();
          const colB = String(rr[1][1]||'').trim();
          if (!/^\d{7,}$/.test(colA) && /^\d{7,}$/.test(colB)) { if (iItens  < 0) iItens  = s; }
          else if (/^\d{7,}$/.test(colA))                       { if (iTransp < 0) iTransp = s; }
        }
      }
      if (iItens >= 0) return _processarSheetsMIESS(wb, null, iItens, iTransp);
      const ws   = wb.Sheets[wb.SheetNames[0]];
      const rows = XLSX.utils.sheet_to_json(ws, { defval:'', header:1 });
      if (!rows.length) throw new Error('Arquivo vazio');
      // Mapeamento flexível: Pedido, Codigo, Descricao, Qtde, Endereço
      const cab = rows[0].map(c => String(c).toLowerCase().trim().normalize('NFD').replace(/[\u0300-\u036f]/g,''));
      const temCab = cab.some(c => c.includes('pedido') || c.includes('codigo') || c.includes('descricao'));
      const ini  = temCab ? 1 : 0;
      const iNum  = temCab ? Math.max(cab.findIndex(c=>c.includes('pedido')||c.includes('numero')), 0) : 0;
      const iCod  = temCab ? (cab.findIndex(c=>c.includes('cod')) >= 0 ? cab.findIndex(c=>c.includes('cod')) : 1) : 1;
      const iQtd  = temCab ? (cab.findIndex(c=>c.includes('qtd')||c.includes('quant')) >= 0 ? cab.findIndex(c=>c.includes('qtd')||c.includes('quant')) : 4) : 4;
      const iEnd  = temCab ? (cab.findIndex(c=>c.includes('end')||c.includes('rua')||c.includes('ender')) >= 0 ? cab.findIndex(c=>c.includes('end')||c.includes('rua')||c.includes('ender')) : 3) : 3;
      // Busca coluna de descricao/nome — nunca usa o mesmo indice que qtd ou cod
      const iDescRaw = temCab ? cab.findIndex(c=>c.includes('desc')||c.includes('nome')||c.includes(' - n')) : -1;
      const iDesc = (iDescRaw >= 0 && iDescRaw !== iQtd && iDescRaw !== iCod) ? iDescRaw
        : [2,3,4,5].find(i => i !== iCod && i !== iNum && i !== iQtd && i !== iEnd) ?? 2;
      const dados = [];
      for (let i = ini; i < rows.length; i++) {
        const r   = rows[i];
        const num = String(r[iNum] || '').trim();
        // Ignora linhas vazias, cabeçalhos repetidos e linhas sem dígitos no número do pedido
        if (!num || !/\d/.test(num)) continue;
        dados.push({ numero_pedido:num, codigo:String(r[iCod]||'').trim(), descricao:String(r[iDesc]||'').trim(), quantidade:parseInt(r[iQtd])||1, endereco:String(r[iEnd]||'').trim() });
      }
      if (!dados.length) { mostrarStatus('Nenhuma linha encontrada!','erro'); return; }
      pedidosImportar = dados;
      const totalP   = new Set(dados.map(d=>d.numero_pedido)).size;
      const totalQtd = dados.reduce((s,d)=>s+(d.quantidade||1),0);
      mostrarStatus(`${dados.length} SKU(s) em ${totalP} pedido(s) — clique Importar`,'sucesso');
      document.getElementById('tbody-prev').innerHTML =
        dados.slice(0,10).map(d=>`<tr><td>${d.numero_pedido}</td><td style="color:var(--accent)">${d.codigo}</td><td style="max-width:120px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${d.descricao}</td><td style="color:var(--amber)">${d.endereco}</td><td style="color:var(--green)">${d.quantidade}</td></tr>`).join('') +
        (dados.length>10?`<tr><td colspan="5" style="color:var(--text3);text-align:center;padding:8px">... +${dados.length-10} linhas</td></tr>`:'');
      document.getElementById('txt-total-import').textContent = `${totalP} pedido(s) • ${dados.length} SKUs • ${totalQtd} itens`;
      document.getElementById('preview-importacao').style.display = 'block';
    } catch(err) { mostrarStatus(`${err.message}`,'erro'); }
  };
  reader.onerror = () => mostrarStatus('Erro ao abrir arquivo!','erro');
  reader.readAsArrayBuffer(file);
}

/* Transportadora é um nome (SEDEX, PAC, Drive Thru…), nunca um número. A exportação do MIESS às vezes traz
   a coluna "Qtde. de produtos" colada ao serviço; quando o cabeçalho do serviço não era reconhecido o
   import pegava a coluna errada e gravava a quantidade (ex.: "60") como transportadora. */
const _RE_SERVICO = /SEDEX|\bPAC\b|DRIVE|RETIRADA|MOTO|CORREIOS|JADLOG|LOGGI|TRANSPORT|EXPRESS/i;
const _ehNumerico = v => /^[\d.,\s]+$/.test(String(v == null ? '' : v)) && /\d/.test(String(v));
// linhas: matriz de textos (só as linhas de pedido, sem cabeçalho); palpite: índice achado pelo cabeçalho (ou -1).
// Mantém o palpite se a coluna tem texto; senão procura a coluna cujo conteúdo parece serviço de entrega.
function _colunaServico(linhas, palpite) {
  const col = i => linhas.map(r => String(r[i] == null ? '' : r[i]).trim()).filter(Boolean);
  if (palpite >= 0) { const v = col(palpite); if (v.length && v.filter(x => !_ehNumerico(x)).length / v.length >= 0.5) return palpite; }
  const larg = Math.max(0, ...linhas.map(r => r.length));
  let melhor = -1, nota = 0;
  for (let i = 0; i < larg; i++) {
    const v = col(i); if (!v.length) continue;
    const n = v.filter(x => _RE_SERVICO.test(x)).length / v.length;
    if (n > nota) { nota = n; melhor = i; }
  }
  return nota >= 0.3 ? melhor : -1;
}
const _normServico = s => { s = String(s || '').trim(); return _ehNumerico(s) ? '' : (/SEDEX/i.test(s) ? 'SEDEX' : /PAC/i.test(s) ? 'PAC' : s); };

function _processarSheetsMIESS(wb, _norm, iItens, iTransp) {
  try {
    // ── Sheet ITENS — índices fixos conforme exportação MIESS ──
    // col 0: Item - Código do produto
    // col 1: Pedido - Número
    // col 2: Item - Nome
    // col 3: Item - Qtde. pedida
    // col 4: Endereço do Produto no Estoque
    const rowsI = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[iItens]], { defval:'', header:1 });
    if (rowsI.length < 2) throw new Error('Sheet itens sem dados (nome da sheet: ' + wb.SheetNames[iItens] + ')');

    const dadosItens = [];
    for (let i = 1; i < rowsI.length; i++) {
      const r   = rowsI[i];
      const num = String(r[1]||'').trim();          // col 1 = Pedido - Número
      if (!num || !/^\d{5,}$/.test(num)) continue;
      dadosItens.push({
        numero_pedido: num,
        codigo:    String(r[0]||'').trim(),          // col 0 = Item - Código do produto
        descricao: String(r[2]||'').trim(),          // col 2 = Item - Nome
        quantidade: parseInt(r[3]) || 1,             // col 3 = Item - Qtde. pedida
        endereco:  String(r[4]||'').trim(),          // col 4 = Endereço do Produto no Estoque
        cliente: '', transportadora: '', aguardando_desde: '', estado: '',
      });
    }
    if (!dadosItens.length) throw new Error('Nenhum item válido na sheet itens — coluna B deve ter o número do pedido (5+ dígitos). Primeiros valores col B: ' + [1,2,3].map(i => rowsI[i] ? String(rowsI[i][1]) : '').join(', '));

    // ── Sheet TRANSPORTADORA — colunas detectadas pelo cabeçalho ──
    // (a exportação MIESS varia entre 4 e 5 colunas dependendo se "Qtde. de produtos"
    // está incluída; índices fixos quebram silenciosamente quando isso muda)
    const transpLookup = {};
    if (iTransp >= 0) {
      const rowsT = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[iTransp]], { defval:'', header:1 });
      const normT = s => String(s||'').toLowerCase().trim().normalize('NFD').replace(/[̀-ͯ]/g,'');
      const hT = (rowsT[0]||[]).map(normT);
      const findT = (fn, fallback) => { const i = hT.findIndex(fn); return i >= 0 ? i : fallback; };
      const iNum = findT(c => c.includes('pedido'), 0);
      const iAg  = findT(c => c.includes('aguard'), 1);
      const iRaz = findT(c => c.includes('razao') || c.includes('social'), 2);
      const linhasT = rowsT.slice(1).filter(r => /^\d{5,}$/.test(String(r[iNum]||'').trim()));
      // sem fallback por índice fixo (o 3 caía na "Qtde. de produtos" quando a coluna do serviço mudava de posição)
      const iSrv = _colunaServico(linhasT, findT(c => c.includes('servico') || c.includes('entrega'), -1));
      // Coluna "Estado" (ou "Destinatário - Estado") — opcional, sem fallback por
      // índice fixo: se não existir no arquivo, fica vazia e não derruba o resto
      // do import. Usada pra imprimir na etiqueta e classificar NF cheia x
      // Declaração (lib/helpers.js classificarFiscal).
      const iEst = findT(c => c.includes('estado') || c.includes(' uf') || c === 'uf', -1);
      for (let i = 1; i < rowsT.length; i++) {
        const r   = rowsT[i];
        const num = String(r[iNum]||'').trim();       // Nº do pedido
        if (!num || !/^\d{5,}$/.test(num)) continue;

        const razao  = String(r[iRaz]||'').trim();    // Razão social
        const cliente = razao.replace(/^[\d.\/-]+\s+/, '');

        const servico = iSrv >= 0 ? String(r[iSrv]||'').trim() : '';   // Serviço de entrega
        const transportadora = _normServico(servico);

        let aguardando = '';
        const val = r[iAg];                           // Aguardando desde (serial Excel)
        if (typeof val === 'number') {
          const d   = new Date(Math.round((val - 25569) * 86400000));
          const pad = n => String(n).padStart(2,'0');
          aguardando = `${pad(d.getUTCDate())}/${pad(d.getUTCMonth()+1)}/${d.getUTCFullYear()} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
        } else {
          aguardando = String(val||'').trim();
        }
        const estado = iEst>=0 ? String(r[iEst]||'').trim().toUpperCase() : '';
        if (!transpLookup[num]) transpLookup[num] = { cliente, transportadora, aguardando_desde: aguardando, estado };
      }
    }

    // ── Merge ──
    for (const item of dadosItens) {
      const tr = transpLookup[item.numero_pedido];
      if (tr) {
        if (tr.cliente)          item.cliente          = tr.cliente;
        if (tr.transportadora)   item.transportadora   = tr.transportadora;
        if (tr.aguardando_desde) item.aguardando_desde = tr.aguardando_desde;
        if (tr.estado)           item.estado           = tr.estado;
      }
    }

    // Filtra: só importa pedidos que existem na aba Transportadora — a aba Itens traz
    // o histórico completo (inclusive pedidos já separados/finalizados de outras datas),
    // enquanto a Transportadora lista apenas quem está de fato aguardando separação.
    let dadosFinal = dadosItens;
    let ignoradosSemTransp = 0;
    if (iTransp >= 0 && Object.keys(transpLookup).length) {
      const antes = new Set(dadosItens.map(d => d.numero_pedido)).size;
      dadosFinal = dadosItens.filter(d => transpLookup[d.numero_pedido]);
      const depois = new Set(dadosFinal.map(d => d.numero_pedido)).size;
      ignoradosSemTransp = antes - depois;
    }

    pedidosImportar = dadosFinal;
    const totalP    = new Set(dadosFinal.map(d => d.numero_pedido)).size;
    const totalQtd  = dadosFinal.reduce((s,d) => s+(d.quantidade||1), 0);
    const comTransp = new Set(dadosFinal.filter(d => d.transportadora).map(d => d.numero_pedido)).size;
    mostrarStatus(`${dadosFinal.length} SKU(s) em ${totalP} pedido(s)${comTransp ? ` • transp. em ${comTransp}` : ''}${ignoradosSemTransp ? ` • ${ignoradosSemTransp} pedido(s) sem correspondência na Transportadora ignorados` : ''} — clique Importar`, 'sucesso');
    document.getElementById('tbody-prev').innerHTML =
      dadosFinal.slice(0,10).map(d => `<tr><td>${d.numero_pedido}</td><td style="color:var(--accent)">${d.codigo}</td><td style="max-width:120px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${d.descricao}</td><td style="color:var(--amber)">${d.endereco}</td><td style="color:var(--green)">${d.quantidade}</td></tr>`).join('') +
      (dadosFinal.length > 10 ? `<tr><td colspan="5" style="color:var(--text3);text-align:center;padding:8px">... +${dadosFinal.length-10} linhas</td></tr>` : '');
    document.getElementById('txt-total-import').textContent = `${totalP} pedido(s) • ${dadosFinal.length} SKUs • ${totalQtd} itens`;
    document.getElementById('preview-importacao').style.display = 'block';
  } catch(err) { mostrarStatus(err.message, 'erro'); }
}

function processarArquivoHTML(file) {
  const reader = new FileReader();
  reader.onload = function(e) {
    try {
      const doc = new DOMParser().parseFromString(e.target.result, 'text/html');
      const rows = Array.from(doc.querySelectorAll('tr'));
      if (!rows.length) throw new Error('Nenhuma linha encontrada no HTML');

      const norm = s => String(s||'').trim().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g,'');

      // Localiza cabeçalho — usa :scope > td para pegar só filhos diretos (evita TRs wrapper com tabelas aninhadas)
      let headerIdx = -1, headerCells = [];
      for (let i = 0; i < rows.length; i++) {
        const cells = Array.from(rows[i].querySelectorAll(':scope > td, :scope > th')).map(c => norm(c.textContent));
        if (cells.length > 3 && cells.some(c => c.includes('pedido'))) { headerIdx = i; headerCells = cells; break; }
      }
      if (headerIdx < 0) throw new Error('Cabeçalho não encontrado no HTML');

      // Detecta formato: item-level (tem "codigo" e "endereco") vs. resumo por pedido
      const temCodigo  = headerCells.some(c => c.includes('codigo') || c.includes('item - c'));
      const temEndereco = headerCells.some(c => c.includes('endereco') || c.includes('estoque'));

      if (temCodigo && temEndereco) {
        // ── FORMATO ITEM-LEVEL (testeixml.html: relatório de itens do MIESS) ──
        // Colunas: Item-Código | Pedido-Número | Item-Nome | Qtde.pedida | Qtde.reservada |
        //          Dat.movto | Dat.liberação | Cliente-Nome | Status | ... | Endereço
        const fi = (test) => headerCells.findIndex(c => test(c));
        const colCod   = fi(c => c.includes('codigo') || c.includes('item - c'));
        const colNum   = fi(c => c.includes('numero') || (c.includes('pedido') && !c.includes('dat') && !c.includes('status') && !c.includes('valor') && !c.includes('custo')));
        const colDesc  = fi(c => c.includes('nome') && !c.includes('cliente'));
        const colQtd   = fi(c => c.includes('qtde. pedida') || (c.includes('qtd') && c.includes('pedid')));
        const colData  = fi(c => c.includes('dat') && c.includes('movto'));
        const colCli   = fi(c => c.includes('cliente'));
        const colSts   = fi(c => c.includes('status'));
        const colEnd   = fi(c => c.includes('endereco') || c.includes('estoque'));

        const dados = [];
        for (let i = headerIdx + 1; i < rows.length; i++) {
          const cells = Array.from(rows[i].querySelectorAll(':scope > td'));
          if (cells.length < 4) continue;
          const num = colNum >= 0 ? cells[colNum]?.textContent.trim() : '';
          if (!num || !/^\d{5,}$/.test(num)) continue;
          const status = colSts >= 0 ? norm(cells[colSts]?.textContent) : '';
          // Importa apenas pedidos aguardando separação — ignora DESPACHADO/ENTREGUE
          if (!status.includes('aguardando') && !status.includes('separac')) continue;
          dados.push({
            numero_pedido: num,
            codigo:    (colCod  >= 0 ? cells[colCod]?.textContent.trim()  : ''),
            descricao: (colDesc >= 0 ? cells[colDesc]?.textContent.trim() : '').replace(/^\s+/,''),
            quantidade: parseInt(colQtd >= 0 ? cells[colQtd]?.textContent.trim() : '') || 1,
            endereco:  (colEnd  >= 0 ? cells[colEnd]?.textContent.trim()  : ''),
            cliente:   (colCli  >= 0 ? cells[colCli]?.textContent.replace(/ /g,' ').trim() : ''),
            aguardando_desde: (colData >= 0 ? cells[colData]?.textContent.trim() : ''),
          });
        }
        if (!dados.length) throw new Error('Nenhum item com "AGUARDANDO SEPARACAO" encontrado — verifique o filtro de status no relatório');
        pedidosImportar = dados;
        const totalP   = new Set(dados.map(d => d.numero_pedido)).size;
        const totalQtd = dados.reduce((s,d) => s + (d.quantidade || 1), 0);
        mostrarStatus(`${dados.length} SKU(s) em ${totalP} pedido(s) do HTML MIESS — clique Importar`, 'sucesso');
        document.getElementById('tbody-prev').innerHTML =
          dados.slice(0,10).map(d=>`<tr><td>${d.numero_pedido}</td><td style="color:var(--accent)">${d.codigo}</td><td style="max-width:120px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${d.descricao}</td><td style="color:var(--amber)">${d.endereco}</td><td style="color:var(--green)">${d.quantidade}</td></tr>`).join('') +
          (dados.length>10?`<tr><td colspan="5" style="color:var(--text3);text-align:center;padding:8px">... +${dados.length-10} linhas</td></tr>`:'');
        document.getElementById('txt-total-import').textContent = `${totalP} pedido(s) • ${dados.length} SKUs • ${totalQtd} itens (somente "Aguardando Separação")`;
        document.getElementById('preview-importacao').style.display = 'block';
      } else {
        // ── FORMATO RESUMO POR PEDIDO (testexml.html: fila de pedidos do MIESS) ──
        const colPedido     = headerCells.findIndex(c => c.includes('pedido'));
        const colCliente    = headerCells.findIndex(c => c.includes('razao') || c.includes('social') || c.includes('cliente'));
        const colQtd        = headerCells.findIndex(c => c.includes('qtd') || c.includes('quant'));
        const colData       = headerCells.findIndex(c => c.includes('data') || c.includes('movim'));
        const colAguardando = headerCells.findIndex(c => c.includes('aguard'));
        const colEstado     = headerCells.findIndex(c => c.includes('estado') || c.includes(' uf') || c === 'uf');
        if (colPedido < 0) throw new Error('Coluna "Nº do pedido" não localizada no cabeçalho');
        // coluna do serviço de entrega: pelo cabeçalho, conferida pelo conteúdo (não pode ser só número)
        const linhasR = [];
        for (let i = headerIdx + 1; i < rows.length; i++) {
          const cs = Array.from(rows[i].querySelectorAll(':scope > td')).map(c => c.textContent.trim());
          if (cs.length >= 4 && /^\d{5,}$/.test(cs[colPedido] || '')) linhasR.push(cs);
        }
        const colServico = _colunaServico(linhasR, headerCells.findIndex(c => c.includes('servi') || c.includes('entrega') || c.includes('frete')));
        const dados = [];
        for (let i = headerIdx + 1; i < rows.length; i++) {
          const cells = Array.from(rows[i].querySelectorAll(':scope > td'));
          if (cells.length < 4) continue;
          const num = cells[colPedido]?.textContent.trim() || '';
          if (!num || !/^\d{5,}$/.test(num)) continue;
          const cliente = colCliente >= 0 ? cells[colCliente]?.textContent.trim() : '';
          const qtd = parseInt(colQtd >= 0 ? cells[colQtd]?.textContent.trim() : '') || 0;
          const data = colData >= 0 ? cells[colData]?.textContent.trim() : '';
          const aguardando = colAguardando >= 0 ? cells[colAguardando]?.textContent.trim() : '';
          const servico = colServico >= 0 ? cells[colServico]?.textContent.trim() : '';
          const transportadora = _normServico(servico);
          const estado = colEstado >= 0 ? cells[colEstado]?.textContent.trim().toUpperCase() : '';
          dados.push({ numero_pedido:num, codigo:'', descricao:'', quantidade:0, endereco:'', cliente, transportadora, aguardando_desde: aguardando||data, total_itens_hint:qtd, estado });
        }
        if (!dados.length) throw new Error('Nenhum pedido válido encontrado no HTML');
        pedidosImportar = dados;
        const totalP   = new Set(dados.map(d => d.numero_pedido)).size;
        const totalQtd = dados.reduce((s,d) => s + (d.total_itens_hint || 0), 0);
        mostrarStatus(`${totalP} pedido(s) lidos do HTML MIESS (resumo) — clique Importar`, 'sucesso');
        document.getElementById('tbody-prev').innerHTML =
          dados.slice(0,10).map(d=>`<tr><td>${d.numero_pedido}</td><td style="color:var(--text3)">—</td><td style="max-width:120px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${d.cliente}</td><td style="color:var(--amber)">${d.transportadora}</td><td style="color:var(--green)">${d.total_itens_hint}</td></tr>`).join('') +
          (dados.length>10?`<tr><td colspan="5" style="color:var(--text3);text-align:center;padding:8px">... +${dados.length-10} pedidos</td></tr>`:'');
        document.getElementById('txt-total-import').textContent = `${totalP} pedido(s) • ${totalQtd} itens totais (sem detalhe SKU)`;
        document.getElementById('preview-importacao').style.display = 'block';
      }
    } catch(err) { mostrarStatus(`${err.message}`, 'erro'); }
  };
  reader.onerror = () => mostrarStatus('Erro ao abrir arquivo HTML!','erro');
  reader.readAsText(file, 'ISO-8859-1');
}

function lerArquivoTexto(file) {
  return new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = e => res(e.target.result);
    r.onerror = rej;
    r.readAsText(file, 'ISO-8859-1');
  });
}

async function processarDoisHTMLs(htmlFiles) {
  try {
    const norm = s => String(s||'').trim().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g,'');
    const textos = await Promise.all(htmlFiles.map(lerArquivoTexto));
    const docs   = textos.map(t => new DOMParser().parseFromString(t, 'text/html'));

    let infoItens = null, infoTransp = null;

    for (const doc of docs) {
      for (const row of doc.querySelectorAll('tr')) {
        const cells = Array.from(row.querySelectorAll(':scope > td, :scope > th')).map(c => norm(c.textContent));
        if (cells.length < 4) continue; // pula TR wrapper (só 1 filho direto)
        const temCod  = cells.some(c => c.includes('codigo') || c.includes('item - c'));
        const temEnd  = cells.some(c => c.includes('endereco') || c.includes('estoque'));
        const temSrv  = cells.some(c => (c.includes('servico') || c.includes('entrega')) && !c.includes('cod'));
        if (temCod && temEnd)  { infoItens = { doc, hdr: cells }; break; }
        if (temSrv)            { infoTransp = { doc, hdr: cells }; break; }
      }
    }

    if (!infoItens) throw new Error('Arquivo de itens não identificado — envie o relatório de itens do MIESS junto com o de pedidos');

    // ── Parseando testei (item-level) ──
    const hI = infoItens.hdr;
    const fi = fn => hI.findIndex(fn);
    const cCod  = fi(c => c.includes('codigo') || c.includes('item - c'));
    const cNum  = fi(c => c.includes('numero') && !c.includes('dat') && !c.includes('status') && !c.includes('valor'));
    const cDesc = fi(c => c.includes('nome') && !c.includes('cliente'));
    const cQtd  = fi(c => c.includes('qtde') && c.includes('pedida'));
    const cData = fi(c => c.includes('dat') && c.includes('movto'));
    const cCli  = fi(c => c.includes('cliente'));
    const cSts  = fi(c => c.includes('status'));
    const cEnd  = fi(c => c.includes('endereco') || c.includes('estoque'));

    const dadosItens = [];
    for (const row of infoItens.doc.querySelectorAll('tr')) {
      const cells = Array.from(row.querySelectorAll(':scope > td'));
      if (cells.length < 4) continue;
      const num = cNum >= 0 ? cells[cNum]?.textContent.trim() : '';
      if (!num || !/^\d{5,}$/.test(num)) continue;
      const status = cSts >= 0 ? norm(cells[cSts]?.textContent) : '';
      if (!status.includes('aguardando') && !status.includes('separac')) continue;
      dadosItens.push({
        numero_pedido:   num,
        codigo:          cCod  >= 0 ? cells[cCod]?.textContent.trim()                                    : '',
        descricao:       cDesc >= 0 ? cells[cDesc]?.textContent.trim().replace(/^\s+/, '')                : '',
        quantidade:      parseInt(cQtd >= 0 ? cells[cQtd]?.textContent.trim() : '') || 1,
        endereco:        cEnd  >= 0 ? cells[cEnd]?.textContent.trim()                                     : '',
        cliente:         cCli  >= 0 ? cells[cCli]?.textContent.replace(/ /g, ' ').trim()            : '',
        aguardando_desde:cData >= 0 ? cells[cData]?.textContent.trim()                                   : '',
        transportadora:  '',
      });
    }
    if (!dadosItens.length) throw new Error('Nenhum item "AGUARDANDO SEPARACAO" encontrado no arquivo de itens');

    // ── Parseando testet (transport) → lookup pedido → dados ──
    const transpLookup = {};
    if (infoTransp) {
      const hT = infoTransp.hdr;
      const ft = fn => hT.findIndex(fn);
      const tNum = ft(c => c.includes('pedido') && !c.includes('dat') && !c.includes('status'));
      const tAgu = ft(c => c.includes('aguard'));
      const tRaz = ft(c => c.includes('razao') || c.includes('social'));
      const linhasT = [];
      for (const row of infoTransp.doc.querySelectorAll('tr')) {
        const cs = Array.from(row.querySelectorAll(':scope > td')).map(c => c.textContent.trim());
        if (cs.length >= 4 && tNum >= 0 && /^\d{5,}$/.test(cs[tNum] || '')) linhasT.push(cs);
      }
      const tSrv = _colunaServico(linhasT, ft(c => c.includes('servico') || c.includes('entrega')));
      // "Destinatário - Estado" — mesma lógica opcional da aba Transportadora do Excel.
      const tEst = ft(c => c.includes('estado') || c.includes(' uf') || c === 'uf');

      for (const row of infoTransp.doc.querySelectorAll('tr')) {
        const cells = Array.from(row.querySelectorAll(':scope > td'));
        if (cells.length < 4) continue;
        const num = tNum >= 0 ? cells[tNum]?.textContent.trim() : '';
        if (!num || !/^\d{5,}$/.test(num)) continue;
        const razao        = tRaz >= 0 ? cells[tRaz]?.textContent.trim() : '';
        const cliente      = razao.replace(/^[\d.\/-]+\s+/, ''); // strip CPF/CNPJ prefix
        const servico      = tSrv >= 0 ? cells[tSrv]?.textContent.trim() : '';
        const transportadora = _normServico(servico);
        const aguardando   = tAgu >= 0 ? cells[tAgu]?.textContent.trim() : '';
        const estado       = tEst >= 0 ? cells[tEst]?.textContent.trim().toUpperCase() : '';
        if (!transpLookup[num]) transpLookup[num] = { cliente, transportadora, aguardando_desde: aguardando, estado };
      }
    }

    // ── Merge ──
    for (const item of dadosItens) {
      const tr = transpLookup[item.numero_pedido];
      if (tr) {
        if (tr.transportadora)   item.transportadora    = tr.transportadora;
        if (tr.aguardando_desde) item.aguardando_desde  = tr.aguardando_desde;
        if (!item.cliente && tr.cliente) item.cliente   = tr.cliente;
        if (tr.estado)            item.estado           = tr.estado;
      }
    }

    pedidosImportar = dadosItens;
    const totalP   = new Set(dadosItens.map(d => d.numero_pedido)).size;
    const totalQtd = dadosItens.reduce((s, d) => s + (d.quantidade || 1), 0);
    const comTransp = dadosItens.filter(d => d.transportadora).length;
    const temTransp = infoTransp ? ` • transportadora em ${new Set(Object.keys(transpLookup)).size} pedido(s)` : ' (sem arquivo de pedidos)';
    mostrarStatus(`${dadosItens.length} SKU(s) em ${totalP} pedido(s)${temTransp} — clique Importar`, 'sucesso');
    document.getElementById('tbody-prev').innerHTML =
      dadosItens.slice(0, 10).map(d => `<tr><td>${d.numero_pedido}</td><td style="color:var(--accent)">${d.codigo}</td><td style="max-width:120px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${d.descricao}</td><td style="color:var(--amber)">${d.endereco}</td><td style="color:var(--green)">${d.quantidade}</td></tr>`).join('') +
      (dadosItens.length > 10 ? `<tr><td colspan="5" style="color:var(--text3);text-align:center;padding:8px">... +${dadosItens.length - 10} linhas</td></tr>` : '');
    document.getElementById('txt-total-import').textContent = `${totalP} pedido(s) • ${dadosItens.length} SKUs • ${totalQtd} itens`;
    document.getElementById('preview-importacao').style.display = 'block';
  } catch(err) { mostrarStatus(err.message, 'erro'); }
}

/* Pedido repetido (mesmo número e nada novo no arquivo) é bloqueado. O servidor decide e bloqueia sempre; aqui a
   verificação roda ANTES de enviar, pra mostrar quantos são e não mandar o que já existe. */
async function _verificarRepetidosImportacao(linhas) {
  const res = await fetch(`${API}/pedidos/importar/verificar`, { method:'POST', credentials:'include', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ linhas }) });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d.erro || 'Erro ao verificar pedidos repetidos');
  return d;   // { importar:[numeros], repetidos:[numeros], diferentes:[numeros], novos, completam }
}
function _msgImportacao(importados, repetidos, diferentes) {
  const partes = [`${importados} pedido(s) importado(s)!`];
  if (repetidos > 0) partes.push(`${repetidos} repetido(s) bloqueado(s) — já estavam no sistema.`);
  if (diferentes > 0) partes.push(`${diferentes} deles com dados diferentes do arquivo (o sistema não foi alterado).`);
  return partes.join(' ');
}

/* Depois de importar: avisa quais colmeias não atendem os pedidos ou vão ficar no mínimo.
   Só informa; se a consulta falhar (ou o perfil não puder ver colmeias), a importação segue normal. */
function _colmeiasEmRisco(colmeias) {
  const porCodigo = new Map();   // várias linhas do mesmo código têm os mesmos totais: avisa uma vez
  for (const c of colmeias) {
    const sobra = c.saldo_codigo - c.pendente;
    const noMinimo = c.minimo_codigo > 0 && sobra <= c.minimo_codigo;
    if (c.pendente > 0 && (sobra <= 0 || noMinimo)) porCodigo.set(String(c.codigo).toUpperCase(), c);
  }
  return [...porCodigo.values()];
}
async function _avisarColmeiasAposImportacao(idStatus) {
  const status = document.getElementById(idStatus);
  if (!status) return;
  const idAviso = `${idStatus}-colmeias`;
  document.getElementById(idAviso)?.remove();
  try {
    const res = await fetch(`${API}/colmeias`, { credentials:'include' });
    if (!res.ok) return;
    const risco = _colmeiasEmRisco(await res.json());
    if (!risco.length) return;
    const el = document.createElement('div');
    el.id = idAviso;
    el.setAttribute('style', 'margin-top:8px;padding:10px;border-radius:8px;font-size:12px;background:rgba(201,82,79,.15);border:1px solid rgba(201,82,79,.35);color:var(--red)');
    el.innerHTML = '<div style="font-weight:700;margin-bottom:4px">Colmeias para repor</div>' + risco.map(c =>
      `<div>${escHtml(c.codigo)}: na colmeia ${c.saldo_codigo.toLocaleString('pt-BR')}, a sair ${c.pendente.toLocaleString('pt-BR')} — ${c.saldo_codigo < c.pendente ? `FALTA ${(c.pendente - c.saldo_codigo).toLocaleString('pt-BR')}` : 'repor'}</div>`
    ).join('');
    status.insertAdjacentElement('afterend', el);
  } catch (e) { /* aviso é opcional */ }
}

async function confirmarImportacao() {
  if (!pedidosImportar.length) return;
  mostrarStatus('⏳ Importando...', 'carregando');




  // Agrupa por pedido antes de enviar — garante que todos os itens ficam juntos
  const pedMapLocal = {};
  pedidosImportar.forEach(l => {
    const n = String(l.numero_pedido||'').trim();
    if (!n) return;
    if (!pedMapLocal[n]) pedMapLocal[n] = [];
    pedMapLocal[n].push(l);
  });
  let numeros = Object.keys(pedMapLocal);
  const LOTE_PEDIDOS = 20; // lote de 20 pedidos completos por vez
  let totalImportados = 0, totalIgnorados = 0, totalDiferentes = 0;
  const totalEnviados = numeros.length;
  try {
    const v = await _verificarRepetidosImportacao(pedidosImportar);
    const liberados = new Set(v.importar);
    numeros = numeros.filter(n => liberados.has(n));
    totalIgnorados = v.repetidos.length; totalDiferentes = v.diferentes.length;
  } catch (e) { /* sem a verificação o servidor ainda bloqueia os repetidos */ }
  if (!numeros.length) {
    mostrarStatus(`Nada a importar: os ${totalEnviados} pedido(s) deste arquivo já estão no sistema (repetidos bloqueados).`, 'aviso');
    toast('Pedidos repetidos bloqueados — nada novo para importar.', 'aviso');
    return;
  }




  try {
    for (let i = 0; i < numeros.length; i += LOTE_PEDIDOS) {
      const loteNums  = numeros.slice(i, i + LOTE_PEDIDOS);
      const linhasLote = [];
      loteNums.forEach(n => linhasLote.push(...pedMapLocal[n]));
      const progresso = Math.round(((i + loteNums.length) / numeros.length) * 100);
      mostrarStatus(`⏳ Importando... ${progresso}% (${Math.min(i+LOTE_PEDIDOS,numeros.length)}/${numeros.length} pedidos)`, 'carregando');




      const res  = await fetch(`${API}/pedidos/importar`, {
        method:'POST', credentials:'include',
        headers:{'Content-Type':'application/json'},
        body: JSON.stringify({ linhas: linhasLote })
      });
      const data = await res.json();
      if (data.erro) { mostrarStatus(`${data.erro}`, 'erro'); return; }
      totalImportados += data.importados || 0;
      totalIgnorados  += (data.repetidos || 0) + (data.ignorados || 0);
      totalDiferentes += data.repetidos_diferentes || 0;
    }




    const reg = {
      data: new Date().toLocaleDateString('pt-BR', {timeZone:'America/Sao_Paulo'}),
      hora: new Date().toLocaleTimeString('pt-BR', { hour:'2-digit', minute:'2-digit', timeZone:'America/Sao_Paulo' }),
      total: totalEnviados, ok: totalImportados, erro: totalIgnorados
    };
    historicoImportacoes.unshift(reg);
    if (historicoImportacoes.length > 20) historicoImportacoes = historicoImportacoes.slice(0, 20);
    localStorage.setItem('historico_importacoes', JSON.stringify(historicoImportacoes));
    renderHistorico();
    mostrarStatus(_msgImportacao(totalImportados, totalIgnorados, totalDiferentes), totalIgnorados > 0 ? 'aviso' : 'sucesso');
    document.getElementById('preview-importacao').style.display = 'none';
    pedidosImportar = [];
    document.getElementById('input-arquivo').value = '';
    toast(`${totalImportados} pedidos na fila!`, 'sucesso');
    _avisarColmeiasAposImportacao('status-leitura');
  } catch(e) {
    mostrarStatus('Erro na importação!', 'erro');
  }
}




function renderHistorico() {
  const el = document.getElementById('hist-importacoes');
  if (!historicoImportacoes.length) { el.innerHTML = '<div style="color:var(--text3);font-size:11px;text-align:center;padding:14px">Nenhuma importação</div>'; return; }
  el.innerHTML = historicoImportacoes.map(h=>`
    <div class="hist-item">
      <div><div style="color:var(--green);font-weight:700">${h.ok} pedido(s)</div>${h.erro>0?`<div style="color:var(--amber);font-size:11px">${h.erro} repetido(s) bloqueado(s)</div>`:''}</div>
      <div style="color:var(--text3);font-size:11px">${h.data} às ${h.hora}</div>
    </div>`).join('');
}




function limparHistorico() {
  if (!confirm('Limpar histórico?')) return;
  historicoImportacoes = []; localStorage.removeItem('historico_importacoes');
  renderHistorico(); toast('Histórico limpo!','info');
}




function mostrarStatus(msg, tipo) {
  const cores = { carregando:'background:rgba(79,70,229,.15);border:1px solid rgba(79,70,229,.35);color:var(--indigo)', sucesso:'background:rgba(87,185,129,.15);border:1px solid rgba(87,185,129,.35);color:var(--green)', erro:'background:rgba(201,82,79,.15);border:1px solid rgba(201,82,79,.35);color:var(--red)', aviso:'background:rgba(224,168,62,.15);border:1px solid rgba(224,168,62,.35);color:var(--amber)' };
  const el = document.getElementById('status-leitura');
  el.setAttribute('style', `display:block;margin-top:10px;padding:10px;border-radius:8px;font-size:12px;font-weight:600;text-align:center;${cores[tipo]}`);
  el.textContent = msg;
}




/* ══════════════════════════════════════════
   PEDIDOS BLOQUEADOS (supervisor)
══════════════════════════════════════════ */
async function carregarPedidosBloqueados() {
  try {
    const res  = await fetch(`${API}/pedidos/bloqueados`, { credentials:'include' });
    const rows = await res.json();
    const wrap = document.getElementById('dash-bloqueados-wrap');
    const lista= document.getElementById('lista-bloqueados');
    // Atualiza badge no menu Pedidos
    const badge = document.getElementById('menu-badge-bloq');
    if (badge) { badge.textContent = rows.length; badge.style.display = rows.length > 0 ? 'inline' : 'none'; }
    if (!wrap || !lista) return;
    if (!rows.length) { wrap.style.display='none'; return; }
    wrap.style.display = 'block';
    lista.innerHTML = rows.map(r => `
      <div style="display:flex;align-items:center;justify-content:space-between;padding:11px 14px;border-bottom:1px solid rgba(201,82,79,.3);flex-wrap:wrap;gap:8px">
        <div>
          <div style="font-weight:700;color:var(--red);font-size:14px">Pedido #${r.numero_pedido}</div>
          <div style="font-size:11px;color:var(--text3);margin-top:2px">
            ${r.separador_nome||'—'} &nbsp;•&nbsp; 
            Itens bloqueados: <b style="color:var(--text)">${r.codigos_bloqueados||'—'}</b>
          </div>
        </div>
        <button class="btn btn-success btn-sm" onclick="desbloquearPedido(${r.id},'${r.numero_pedido}')">Liberar Pedido</button>
      </div>`).join('');
  } catch(e) { console.warn(e); }
}




async function desbloquearPedido(id, num) {
  if (!confirm(`Liberar pedido #${num}? Ele será marcado como concluído.`)) return;
  try {
    await fetch(`${API}/pedidos/${id}/desbloquear`, { credentials:'include', method:'PUT' });
    toast(`Pedido #${num} liberado!`,'sucesso');
    carregarPedidosBloqueados();
    carregarKPIs();
  } catch(e) { toast('Erro!','erro'); }
}




async function reenviarParaEmbalagem() {
  const num = (document.getElementById('lib-reenviar-numero')?.value || '').trim();
  if (!num) { toast('Informe o número do pedido','aviso'); return; }
  try {
    const res  = await fetch(`${API}/pedidos/embalagem/reenviar`, {
      method: 'PUT', credentials: 'include',
      headers: {'Content-Type':'application/json'},
      body: JSON.stringify({numero_pedido: num})
    });
    const data = await res.json();
    if (!res.ok) { toast(data.erro || 'Erro ao reenviar','erro'); return; }
    toast(data.mensagem || `Pedido #${num} reenviado!`, 'sucesso');
    document.getElementById('lib-reenviar-numero').value = '';
  } catch(e) { toast('Erro de rede','erro'); }
}

async function liberarCaixaDesktop(id) {
  if (!confirm('Liberar esta caixa? Ela ficará disponível para uso.')) return;
  try {
    const res = await fetch(`${API}/checkout/${id}/liberar`, { credentials:'include', method:'PUT' });
    const data = await res.json();
    if (data.erro) { toast(data.erro,'erro'); return; }
    toast('Caixa liberada!','sucesso');
    carregarCheckoutLista();
  } catch(e) { toast('Erro!','erro'); }
}
function exportarExcel(tipo) {
  let rows = [];
  let nomeArq = 'exportacao';
  try {
    if (tipo === 'pedidos') {
      rows = [['Nº Pedido','Usuário','Status','Itens','Data','Hora']];
      document.querySelectorAll('#tbody-ped tr').forEach(tr => {
        const tds = tr.querySelectorAll('td');
        if (tds.length > 1) rows.push([tds[0].textContent.trim(), tds[1].textContent.trim(), tds[2].textContent.trim(), tds[3].textContent.trim(), tds[4].textContent.trim(), tds[5].textContent.trim()]);
      });
      nomeArq = `pedidos_${hoje}`;
    } else if (tipo === 'stats-repositor') {
      rows = [['Repositor','Hoje','Repostos','Não Encontrados','Total']];
      document.querySelectorAll('#tbody-srep-prod tr').forEach(tr => {
        const tds = tr.querySelectorAll('td');
        if (tds.length > 1) rows.push([tds[0].textContent.trim(), tds[1].textContent.trim(), tds[2].textContent.trim(), tds[3].textContent.trim(), tds[4].textContent.trim()]);
      });
      nomeArq = `estatisticas_repositor_${hoje}`;
    } else if (tipo === 'stats-checkout') {
      rows = [['Caixa','Nº Pedido','Separador','Status','Data','Hora']];
      document.querySelectorAll('#tbody-sck-lista tr').forEach(tr => {
        const tds = tr.querySelectorAll('td');
        if (tds.length > 1) rows.push([tds[0].textContent.trim(), tds[1].textContent.trim(), tds[2].textContent.trim(), tds[3].textContent.trim(), tds[4].textContent.trim(), tds[5].textContent.trim()]);
      });
      nomeArq = `stats_checkout_${hoje}`;
    }
    if (rows.length <= 1) { toast('Nenhum dado para exportar!','aviso'); return; }
    const ws = XLSX.utils.aoa_to_sheet(rows);
    // Define largura das colunas automaticamente baseado no conteúdo
    const colWidths = rows[0].map((_, ci) => ({
      wch: Math.max(...rows.map(r => String(r[ci]||'').length), String(rows[0][ci]||'').length) + 2
    }));
    ws['!cols'] = colWidths;
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Dados');
    XLSX.writeFile(wb, `${nomeArq}.xlsx`);
    toast('Excel exportado!','sucesso');
  } catch(e) { toast('Erro ao exportar!','erro'); }
}




function exportarAvisosExcel() {
  try {
    // Collect from current avisos state via the carregarAvisos data
    const rows = [['Código','Descrição','Endereço','Pedido','Qtde','Status','Hora Aviso']];
    document.querySelectorAll('#lista-avisos .aviso-card').forEach(card => {
      const cod    = card.querySelector('.aviso-cod')?.textContent?.trim().split('\n')[0]?.split(' ')[0] || '—';
      const pedido = card.querySelector('.aviso-cod span')?.textContent?.replace('Pedido #','').trim() || '—';
      const desc   = card.querySelector('.aviso-desc')?.textContent?.trim() || '—';
      const det    = card.querySelector('.aviso-det')?.textContent?.trim() || '';
      const cls    = [...card.classList].find(c => ['pendente','reposto','nao_encontrado','protocolo'].includes(c)) || '—';
      const hora   = card.querySelector('[style*="hora_aviso"], [style*="hora_reposto"]')?.textContent?.trim() || '—';
      rows.push([cod, desc, det, pedido, '', cls, hora]);
    });
    if (rows.length <= 1) { toast('Nenhum aviso para exportar!','aviso'); return; }
    const ws = XLSX.utils.aoa_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Avisos');
    XLSX.writeFile(wb, `avisos_reposicao_${hoje}.xlsx`);
    toast('Excel exportado!','sucesso');
  } catch(e) { toast('Erro ao exportar!','erro'); }
}




async function confirmarPedido() {
  const num = document.getElementById('input-pedido').value.trim();
  if (!num) { toast('Digite o número!','aviso'); return; }
  await _confirmarPedidoCore(num, 'input-pedido', 'status-atual', 'cl-wrap', carregarChecklist, carregarFila);
}




async function carregarChecklist() {
  if (!pedidoAtualId) return;
  if (!caixaJaVinculada) return; // não mostra itens sem caixa vinculada
  try {
    const res = await fetch(`${API}/pedidos/${pedidoAtualId}/itens`, { credentials:'include' });
    itensAtuais = await res.json();
    const wrap = document.getElementById('cl-wrap');
    if (!itensAtuais.length) { wrap.style.display = 'none'; return; }
    itensAtuais.sort((a,b) => {
      const ra = String(a.endereco||'').split(',')[0].trim();
      const rb = String(b.endereco||'').split(',')[0].trim();
      const rua_a = ra.match(/^([A-Z]+)/)?.[1] || '';
      const rua_b = rb.match(/^([A-Z]+)/)?.[1] || '';
      const num_a = parseInt(ra.match(/\d+/)?.[0]||0);
      const num_b = parseInt(rb.match(/\d+/)?.[0]||0);
      const ri = rua_a.localeCompare(rua_b);
      return ri !== 0 ? ri : num_a - num_b;
    });
    wrap.style.display = 'block';
    renderChecklist('cl');
  } catch(e) { toast('Erro ao carregar itens!','erro'); }
}




async function concluirPedido() {
  await _concluirCore('cl', carregarChecklist, carregarFila, carregarContadoresSep, 'input-pedido', 'status-atual');
}

async function concluirComFaltaDesk() {
  await _concluirComFaltaCore('cl', carregarChecklist, carregarFila, carregarContadoresSep, 'input-pedido', 'status-atual');
}




async function carregarContadoresSep() {
  try {
    const ini = document.getElementById('sep-ini')?.value || '';
    const fim = document.getElementById('sep-fim')?.value || '';
    const res = await fetch(`${API}/pedidos`, { credentials:'include' });
    let ps = await res.json();
    if (ini) ps = ps.filter(p => (p.data_pedido||'') >= ini);
    if (fim) ps = ps.filter(p => (p.data_pedido||'') <= fim);
    const total     = ps.length;
    const separados = ps.filter(p => p.status === 'concluido').length;
    const pendentes = total - separados;
    const setEl = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
    setEl('sep-cnt-total',     total);
    setEl('sep-cnt-pendentes', pendentes);
    setEl('sep-cnt-separados', separados);
  } catch(e) { console.warn(e); }
}




async function carregarFila() {
  try {
    const res   = await fetch(`${API}/pedidos`, { credentials:'include' });
    const todos = await res.json();
    const ativos = todos.filter(p=>p.status!=='concluido');
    const meus   = separadorAtual ? ativos.filter(p=>p.separador_id===separadorAtual.id) : [];
    const bdFila = document.getElementById('badge-fila-d');
    const bdMeus = document.getElementById('badge-meus-d');
    if (bdFila) bdFila.textContent = `${ativos.length} total`;
    if (bdMeus) bdMeus.textContent = meus.length > 0 ? `${meus.length} meus` : '';
    // Só mostra pedidos atribuídos a mim, ordenados por itens ASC (menor primeiro)
    const meusFila = separadorAtual ? ativos.filter(p=>p.separador_id===separadorAtual.id) : ativos;
    const ordenadosFila = [...meusFila].sort((a,b)=>(a.itens||0)-(b.itens||0));
    if (bdFila) bdFila.textContent = `${meusFila.length} meus`;
    const html = !ordenadosFila.length
      ? '<tr><td colspan="4" style="color:var(--text3);text-align:center;padding:18px">Nenhum pedido na fila</td></tr>'
      : ordenadosFila.map(p => {
          return `<tr class="meu" onclick="selecionarPedidoFila('${p.numero_pedido}')" style="cursor:pointer">
            <td style="font-weight:700;color:var(--accent)">${p.numero_pedido}</td>
            <td style="color:var(--green);font-weight:600">${p.itens||'—'}</td>
            <td><span class="pill ${(p.status||'').replace(' ','-')}">${p.status}</span></td>
            <td><span class="pill separando">Meu</span></td>
          </tr>`;
        }).join('');
    const el = document.getElementById('tbody-fila-d');
    if (el) el.innerHTML = html;
  } catch(e) { console.warn(e); }
}




function selecionarPedidoFila(num) {
  // Reseta estado do pedido anterior antes de iniciar novo
  caixaJaVinculada = false;
  const caixaInp = document.getElementById('cl-input-caixa');
  const caixaSt  = document.getElementById('cl-caixa-status');
  if (caixaInp) caixaInp.value = '';
  if (caixaSt)  { caixaSt.style.display = 'none'; caixaSt.innerHTML = ''; }
  document.getElementById('input-pedido').value = num;
  confirmarPedido();
}




/* ══════════════════════════════════════════
   PEDIDOS PENDENTES DE REPOSIÇÃO (separador)
══════════════════════════════════════════ */
async function carregarPedidosPendentesReposicao() {
  if (!separadorAtual) return;
  const el = document.getElementById('sep-pedidos-reposicao');
  if (!el) return;
  el.innerHTML = '<div style="color:var(--text3);text-align:center;padding:16px;font-size:13px">Carregando...</div>';
  try {
    // Busca todos os avisos pendentes do repositor para este separador
    const res = await fetch(`${API}/repositor/avisos?status=pendente`, { credentials:'include' });
    const avisos = await res.json();

    // Filtra apenas os do separador atual
    const meus = avisos.filter(a => String(a.separador_id) === String(separadorAtual.id));

    if (!meus.length) {
      el.innerHTML = '<div style="background:rgba(87,185,129,.1);border:1px solid rgba(87,185,129,.35);border-radius:10px;padding:14px 16px;text-align:center;">' +
        '<div style="font-size:13px;font-weight:500;color:var(--green);">Nenhum item aguardando reposição</div>' +
        '<div style="font-size:11px;color:var(--green);margin-top:4px;">Todos os seus pedidos estão completos</div>' +
        '</div>';
      return;
    }

    // Agrupa por pedido
    const porPedido = {};
    meus.forEach(a => {
      if (!porPedido[a.numero_pedido]) porPedido[a.numero_pedido] = [];
      porPedido[a.numero_pedido].push(a);
    });

    const numPedidos = Object.keys(porPedido).length;
    const totalItens = meus.length;

    // Atualiza badge da aba
    const badge = document.getElementById('stab-avisos-sep-badge');
    if (badge) { badge.textContent = totalItens; badge.style.display = totalItens > 0 ? 'inline' : 'none'; }

    let html = `<div style="display:flex;gap:8px;margin-bottom:10px;">
      <div style="flex:1;background:rgba(201,82,79,.1);border:1px solid rgba(201,82,79,.35);border-radius:8px;padding:10px;text-align:center;">
        <div style="font-size:20px;font-weight:500;color:var(--red);">${numPedidos}</div>
        <div style="font-size:11px;color:var(--red);letter-spacing:.5px;">PEDIDOS</div>
      </div>
      <div style="flex:1;background:rgba(201,82,79,.1);border:1px solid rgba(201,82,79,.35);border-radius:8px;padding:10px;text-align:center;">
        <div style="font-size:20px;font-weight:500;color:var(--red);">${totalItens}</div>
        <div style="font-size:11px;color:var(--red);letter-spacing:.5px;">ITENS</div>
      </div>
    </div>`;

    Object.entries(porPedido).forEach(([numPed, itensAviso]) => {
      const tempoMaisAntigo = itensAviso.reduce((m, a) => a.hora_aviso < m ? a.hora_aviso : m, itensAviso[0].hora_aviso);
      html += `<div style="background:var(--surface);border:1px solid rgba(201,82,79,.35);border-left:3px solid var(--red);border-radius:0 10px 10px 0;margin-bottom:8px;overflow:hidden;">
        <div style="display:flex;align-items:center;justify-content:space-between;padding:10px 14px;background:rgba(201,82,79,.06);">
          <div>
            <span style="font-family:'Space Mono',monospace;font-size:14px;font-weight:500;color:var(--text);">#${numPed}</span>
            <span style="font-size:11px;color:var(--text3);margin-left:8px;">desde ${tempoMaisAntigo||'—'}</span>
          </div>
          <span style="font-size:11px;font-weight:700;padding:3px 9px;border-radius:20px;background:rgba(201,82,79,.15);color:var(--red);border:1px solid rgba(201,82,79,.35);">${itensAviso.length} item${itensAviso.length>1?'s':''}</span>
        </div>`;

      itensAviso.forEach(a => {
        html += `<div style="padding:10px 14px;border-top:0.5px solid rgba(201,82,79,.25);">
          <div style="display:flex;align-items:flex-start;justify-content:space-between;gap:8px;">
            <div style="flex:1;min-width:0;">
              <div style="display:flex;align-items:center;gap:6px;margin-bottom:2px;">
                <span style="font-family:'Space Mono',monospace;font-size:12px;font-weight:500;color:var(--text);">${a.endereco||'—'}</span>
                <span style="font-size:11px;font-weight:500;padding:1px 6px;border-radius:4px;background:rgba(201,82,79,.15);color:var(--red);">aguardando</span>
              </div>
              <div style="font-size:11px;color:var(--text3);font-family:monospace;">${a.codigo||'—'}</div>
              <div style="font-size:12px;color:var(--text);line-height:1.3;margin-top:1px;">${a.descricao||'—'}</div>
            </div>
            <div style="font-size:20px;font-weight:500;color:var(--text);flex-shrink:0;">×${a.quantidade||1}</div>
          </div>
        </div>`;
      });

      // Botão para ir ao pedido
      html += `<div style="padding:10px 14px;border-top:0.5px solid rgba(201,82,79,.25);background:rgba(201,82,79,.06);">
        <button onclick="irParaPedidoComFalta('${numPed}')" style="width:100%;padding:9px;border-radius:8px;border:1px solid rgba(201,82,79,.35);background:rgba(201,82,79,.15);color:var(--red);font-size:12px;font-weight:500;cursor:pointer;font-family:'DM Sans',sans-serif;">
          Abrir pedido #${numPed}
        </button>
      </div></div>`;
    });

    el.innerHTML = html;
  } catch(e) {
    el.innerHTML = '<div style="color:var(--red);text-align:center;padding:16px;font-size:13px">Erro ao carregar</div>';
  }
}

function irParaPedidoComFalta(numPed) {
  mudarTabSep('separar');
  document.getElementById('m-input-pedido').value = numPed;
  confirmarPedidoMobile();
}

/* Adapta ao redimensionar */
window.addEventListener('resize', () => {
  if (!usuarioAtual) return;
  const perfil = usuarioAtual.perfil;
  const mob = isMobile();




  if (perfil === 'separador') {
    document.body.classList.toggle('sep-mobile', mob);
    document.getElementById('sep-mobile-root').style.display = mob ? 'flex' : 'none';
    document.getElementById('sep-tabbar').style.display      = mob ? 'flex' : 'none';
    document.getElementById('conteudo').style.display = mob ? 'none' : 'block';
    const sidebar = document.getElementById('sidebar');
    if (sidebar) sidebar.style.display = mob ? 'none' : '';
  } else if (perfil === 'repositor') {
    const repRoot = document.getElementById('rep-mobile-root');
    const repBar  = document.getElementById('rep-tabbar');
    document.body.classList.toggle('rep-mobile', mob);
    if (repRoot) repRoot.style.display = mob ? 'flex' : 'none';
    if (repBar)  repBar.style.display  = mob ? 'flex' : 'none';
    document.getElementById('conteudo').style.display = mob ? 'none' : 'block';
  } else if (perfil === 'checkout') {
    const ckRoot = document.getElementById('ck-mobile-root');
    const ckBar  = document.getElementById('ck-tabbar');
    document.body.classList.toggle('ck-mobile', mob);
    if (ckRoot) ckRoot.style.display = mob ? 'flex' : 'none';
    if (ckBar)  ckBar.style.display  = mob ? 'flex' : 'none';
    document.getElementById('conteudo').style.display = mob ? 'none' : 'block';
  }
});




/* ══════════════════════════════════════════
   MODAL IMPORTAR (na tela de Pedidos)
══════════════════════════════════════════ */
let pedidosImportarModal = [];

function abrirModalImportar() {
  document.getElementById('modal-importar').style.display = 'flex';
  renderHistoricoModal();
}
function fecharModalImportar() {
  document.getElementById('modal-importar').style.display = 'none';
  pedidosImportarModal = [];
  document.getElementById('modal-preview-importacao').style.display = 'none';
  document.getElementById('modal-input-arquivo').value = '';
  mostrarStatusModal('', '');
}
function handleDropModal(e) {
  e.preventDefault();
  document.getElementById('modal-upload-area').classList.remove('drag');
  const f = e.dataTransfer.files[0];
  if (f) processarArquivoModalFile(f);
}
function processarArquivoModal(e) {
  const f = e.target.files[0];
  if (f) processarArquivoModalFile(f);
}
function processarArquivoModalFile(file) {
  mostrarStatusModal('⏳ Lendo arquivo...','carregando');
  document.getElementById('modal-preview-importacao').style.display = 'none';
  const reader = new FileReader();
  reader.onload = function(evt) {
    try {
      const wb = XLSX.read(new Uint8Array(evt.target.result), { type:'array' });
      // Busca por nome de sheet ignorando maiusculas/minusculas — a exportacao MIESS usa
      // nomes em minusculas ("itens"/"transportadora"), mas o codigo antigo exigia match exato.
      const nomeItensSheet  = wb.SheetNames.find(n => n.toLowerCase().includes('iten'));
      const nomeTranspSheet = wb.SheetNames.find(n => n.toLowerCase().includes('transp'));
      let itensSheet = nomeItensSheet ? wb.Sheets[nomeItensSheet] : wb.Sheets[wb.SheetNames[0]];
      let transpSheet = nomeTranspSheet ? wb.Sheets[nomeTranspSheet] : null;
      const rows = XLSX.utils.sheet_to_json(itensSheet, { defval:'', header:1 });
      if (!rows.length) throw new Error('Arquivo vazio');
      const cab = rows[0].map(c => String(c).toLowerCase().trim().normalize('NFD').replace(/[\u0300-\u036f]/g,''));
      const temCab = cab.some(c => c.includes('pedido') || c.includes('codigo') || c.includes('descricao'));
      const ini  = temCab ? 1 : 0;
      const iCod  = Math.max(cab.findIndex(c=>c.includes('cod')), 0);
      const iNum  = cab.findIndex(c=>c.includes('pedido')||c.includes('numero')) >= 0 ? cab.findIndex(c=>c.includes('pedido')||c.includes('numero')) : 1;
      const iDesc = cab.findIndex(c=>c.includes('desc')||c.includes('nome')||c.includes('item - n')) >= 0 ? cab.findIndex(c=>c.includes('desc')||c.includes('nome')||c.includes('item - n')) : 2;
      const iQtd  = cab.findIndex(c=>c.includes('qtd')||c.includes('quant')) >= 0 ? cab.findIndex(c=>c.includes('qtd')||c.includes('quant')) : 3;
      const iEnd  = cab.findIndex(c=>c.includes('end')||c.includes('rua')||c.includes('ender')||c.includes('estoque')) >= 0 ? cab.findIndex(c=>c.includes('end')||c.includes('rua')||c.includes('ender')||c.includes('estoque')) : 4;
      const dados = [];
      for (let i = ini; i < rows.length; i++) {
        const r = rows[i];
        const num = String(r[iNum] || '').trim();
        // Ignora linhas vazias, cabeçalhos repetidos e linhas sem dígitos no número do pedido
        if (!num || !/\d/.test(num)) continue;
        dados.push({ numero_pedido:num, codigo:String(r[iCod]||'').trim(), descricao:String(r[iDesc]||'').trim(), quantidade:parseInt(r[iQtd])||1, endereco:String(r[iEnd]||'').trim() });
      }
      let transpData = {};
      if (transpSheet) {
        const tRows = XLSX.utils.sheet_to_json(transpSheet, { defval:'', header:1 });
        const tCab = (tRows[0]||[]).map(c => String(c).toLowerCase().trim().normalize('NFD').replace(/[\u0300-\u036f]/g,''));
        const iPed  = tCab.findIndex(c=>c.includes('pedido')) >= 0 ? tCab.findIndex(c=>c.includes('pedido')) : 0;
        const iCli  = tCab.findIndex(c=>c.includes('razao')||c.includes('cliente')||c.includes('nome')) >= 0 ? tCab.findIndex(c=>c.includes('razao')||c.includes('cliente')||c.includes('nome')) : 2;
        const iServ = tCab.findIndex(c=>c.includes('servico')||c.includes('entrega')||c.includes('transport')) >= 0 ? tCab.findIndex(c=>c.includes('servico')||c.includes('entrega')||c.includes('transport')) : 3;
        // Coluna "Destinatário - Estado" — opcional (sem valor default: se não vier no
        // arquivo, não sobrescreve o que já existe no pedido). Usada pra imprimir na
        // etiqueta e classificar NF cheia x Declaração (lib/helpers.js classificarFiscal).
        const iEst  = tCab.findIndex(c=>c.includes('estado')||c.includes(' uf')||c==='uf');
        for (let i = 1; i < tRows.length; i++) {
          const r = tRows[i];
          const num = String(r[iPed]||'').trim();
          if (!num) continue;
          // Aba Transportadora: Nº pedido | Aguardando desde | Razão social | Qtde | Tipo entrega
          const iAg = tCab.findIndex(c=>c.includes('aguardando')||c.includes('desde')) >= 0 
            ? tCab.findIndex(c=>c.includes('aguardando')||c.includes('desde')) : 1;
          let agVal = '';
          if (r[iAg] !== undefined && r[iAg] !== null && r[iAg] !== '') {
            const raw = r[iAg];
            const pad = n => String(n).padStart(2,'0');
            if (typeof raw === 'number') {
              // Serial Excel: parte inteira = dias desde 1899-12-30
              // parte decimal = fração do dia (0.5 = 12:00)
              // Converte para ms: (serial - 25569) * 86400000 → UTC
              // Ajusta para horário de Brasília (UTC-3)
              try {
                const d = XLSX.SSF.parse_date_code(raw, {date1904: false});
                if (d && d.y > 2000) {
                  agVal = `${pad(d.d)}/${pad(d.m)}/${d.y} ${pad(d.H)}:${pad(d.M)}`;
                } else {
                  // Fallback: conversão manual
                  const ms = Math.round((raw - 25569) * 86400 * 1000);
                  const dt = new Date(ms);
                  // Ajusta UTC-3 (Brasília)
                  const brMs = ms - 3 * 3600 * 1000;
                  const brDt = new Date(brMs);
                  agVal = `${pad(brDt.getUTCDate())}/${pad(brDt.getUTCMonth()+1)}/${brDt.getUTCFullYear()} ${pad(brDt.getUTCHours())}:${pad(brDt.getUTCMinutes())}`;
                }
              } catch(ex) { agVal = String(raw); }
            } else if (raw instanceof Date) {
              // Date JS — usar horário local do browser
              agVal = `${pad(raw.getDate())}/${pad(raw.getMonth()+1)}/${raw.getFullYear()} ${pad(raw.getHours())}:${pad(raw.getMinutes())}`;
            } else {
              agVal = String(raw).trim();
            }
          }
          transpData[num] = { cliente:String(r[iCli]||'').trim(), transportadora:String(r[iServ]||'').trim(), aguardando_desde:agVal, estado: iEst>=0 ? String(r[iEst]||'').trim().toUpperCase() : '' };
        }
      }
      // Filtra: só importa pedidos que existem na aba Transportadora
      // (pedidos sem correspondência são de outros lotes/datas e devem ser ignorados)
      let dadosFiltrados = dados;
      if (transpSheet && Object.keys(transpData).length > 0) {
        const antes = new Set(dados.map(d=>d.numero_pedido)).size;
        dadosFiltrados = dados.filter(d => transpData[d.numero_pedido]);
        dadosFiltrados.forEach(d => { const t = transpData[d.numero_pedido]; d.cliente = t.cliente; d.transportadora = t.transportadora; d.aguardando_desde = t.aguardando_desde||''; d.estado = t.estado||''; });
        const depois = new Set(dadosFiltrados.map(d=>d.numero_pedido)).size;
        const ignorados = antes - depois;
        if (ignorados > 0) {
          mostrarStatusModal(`${ignorados} pedido(s) da aba Itens não encontrados na aba Transportadora foram ignorados.`, 'aviso');
          setTimeout(() => mostrarStatusModal('', ''), 4000);
        }
        // Inclui pedidos da Transportadora que não têm itens na aba Itens
        // (serão importados com 0 itens para constar na fila)
        const pedidosComItens = new Set(dadosFiltrados.map(d => d.numero_pedido));
        let semItens = 0;
        Object.keys(transpData).forEach(num => {
          if (!pedidosComItens.has(num)) {
            const t = transpData[num];
            dadosFiltrados.push({ numero_pedido:num, codigo:'', descricao:'', quantidade:0, endereco:'', cliente:t.cliente, transportadora:t.transportadora, aguardando_desde:t.aguardando_desde||'', estado:t.estado||'' });
            semItens++;
          }
        });
        if (semItens > 0) {
          mostrarStatusModal(`${semItens} pedido(s) da Transportadora sem itens — serão importados com 0 itens.`, 'aviso');
          setTimeout(() => mostrarStatusModal('', ''), 5000);
        }
      } else {
        dadosFiltrados.forEach(d => { const t = transpData[d.numero_pedido]; if (t) { d.cliente = t.cliente; d.transportadora = t.transportadora; d.aguardando_desde = t.aguardando_desde||''; } });
      }
      const dados_final = dadosFiltrados;
      const dadosUsar = (typeof dados_final !== 'undefined') ? dados_final : dados;
      if (!dadosUsar.length) { mostrarStatusModal('Nenhuma linha encontrada!','erro'); return; }
      pedidosImportarModal = dadosUsar;
      const totalP    = new Set(dadosUsar.map(d=>d.numero_pedido)).size;
      const totalQtd  = dadosUsar.reduce((s,d)=>s+(d.quantidade||1),0);
      mostrarStatusModal(`${dadosUsar.length} SKU(s) em ${totalP} pedido(s)${transpSheet?' — Transportadora OK':''}`, 'sucesso');
      document.getElementById('modal-tbody-prev').innerHTML =
        dadosUsar.slice(0,10).map(d=>`<tr><td>${d.numero_pedido}</td><td style="color:var(--accent)">${d.codigo}</td><td style="max-width:120px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${d.descricao}</td><td style="color:var(--amber)">${d.endereco}</td><td style="color:var(--green)">${d.quantidade}</td></tr>`).join('') +
        (dadosUsar.length>10?`<tr><td colspan="5" style="color:var(--text3);text-align:center;padding:8px">... +${dadosUsar.length-10} linhas</td></tr>`:'');
      document.getElementById('modal-txt-total-import').textContent = `${totalP} pedido(s) • ${dadosUsar.length} SKUs • ${totalQtd} itens${transpSheet?' • Transportadora OK':''}`;
      document.getElementById('modal-preview-importacao').style.display = 'block';
    } catch(err) { mostrarStatusModal(`${err.message}`,'erro'); }
  };
  reader.onerror = () => mostrarStatusModal('Erro ao abrir arquivo!','erro');
  reader.readAsArrayBuffer(file);
}
async function confirmarImportacaoModal() {
  if (!pedidosImportarModal.length) return;
  mostrarStatusModal('⏳ Importando...', 'carregando');
  const pedMapLocal = {};
  pedidosImportarModal.forEach(l => { const n = String(l.numero_pedido||'').trim(); if (!n) return; if (!pedMapLocal[n]) pedMapLocal[n] = []; pedMapLocal[n].push(l); });
  let numeros = Object.keys(pedMapLocal);
  let totalImportados = 0, totalIgnorados = 0, totalDiferentes = 0;
  const totalEnviados = numeros.length;
  try {
    const v = await _verificarRepetidosImportacao(pedidosImportarModal);
    const liberados = new Set(v.importar);
    numeros = numeros.filter(n => liberados.has(n));
    totalIgnorados = v.repetidos.length; totalDiferentes = v.diferentes.length;
  } catch (e) { /* sem a verificação o servidor ainda bloqueia os repetidos */ }
  if (!numeros.length) {
    mostrarStatusModal(`Nada a importar: os ${totalEnviados} pedido(s) deste arquivo já estão no sistema (repetidos bloqueados).`, 'aviso');
    toast('Pedidos repetidos bloqueados — nada novo para importar.', 'aviso');
    return;
  }
  try {
    for (let i = 0; i < numeros.length; i += 20) {
      const loteNums = numeros.slice(i, i + 20);
      const linhasLote = [];
      loteNums.forEach(n => linhasLote.push(...pedMapLocal[n]));
      mostrarStatusModal(`⏳ Importando... ${Math.round(((i+loteNums.length)/numeros.length)*100)}%`, 'carregando');
      const res  = await fetch(`${API}/pedidos/importar`, { method:'POST', credentials:'include', headers:{'Content-Type':'application/json'}, body:JSON.stringify({ linhas: linhasLote }) });
      const data = await res.json();
      if (data.erro) { mostrarStatusModal(`${data.erro}`, 'erro'); return; }
      totalImportados += data.importados || 0;
      totalIgnorados  += (data.repetidos || 0) + (data.ignorados || 0);
      totalDiferentes += data.repetidos_diferentes || 0;
    }
    const reg = { data:new Date().toLocaleDateString('pt-BR',{timeZone:'America/Sao_Paulo'}), hora:new Date().toLocaleTimeString('pt-BR',{hour:'2-digit',minute:'2-digit',timeZone:'America/Sao_Paulo'}), total:totalEnviados, ok:totalImportados, erro:totalIgnorados };
    historicoImportacoes.unshift(reg);
    if (historicoImportacoes.length > 20) historicoImportacoes = historicoImportacoes.slice(0,20);
    localStorage.setItem('historico_importacoes', JSON.stringify(historicoImportacoes));
    renderHistoricoModal();
    mostrarStatusModal(_msgImportacao(totalImportados, totalIgnorados, totalDiferentes), totalIgnorados > 0 ? 'aviso' : 'sucesso');
    document.getElementById('modal-preview-importacao').style.display = 'none';
    pedidosImportarModal = [];
    document.getElementById('modal-input-arquivo').value = '';
    toast(`${totalImportados} pedidos na fila!`, 'sucesso');
    carregarPedidos();
    _avisarColmeiasAposImportacao('modal-status-leitura');
  } catch(e) { mostrarStatusModal('Erro na importação!', 'erro'); }
}
function renderHistoricoModal() {
  const el = document.getElementById('modal-hist-importacoes');
  if (!el) return;
  if (!historicoImportacoes.length) { el.innerHTML = '<div style="color:var(--text3);font-size:11px;text-align:center;padding:14px">Nenhuma importação</div>'; return; }
  el.innerHTML = historicoImportacoes.map(h=>`<div class="hist-item"><div><div style="color:var(--green);font-weight:700">${h.ok} pedido(s)</div>${h.erro>0?`<div style="color:var(--amber);font-size:11px">${h.erro} repetido(s) bloqueado(s)</div>`:''}</div><div style="color:var(--text3);font-size:11px">${h.data} às ${h.hora}</div></div>`).join('');
}
function mostrarStatusModal(msg, tipo) {
  const cores = { carregando:'background:rgba(79,70,229,.15);border:1px solid rgba(79,70,229,.35);color:var(--indigo)', sucesso:'background:rgba(87,185,129,.15);border:1px solid rgba(87,185,129,.35);color:var(--green)', erro:'background:rgba(201,82,79,.15);border:1px solid rgba(201,82,79,.35);color:var(--red)', aviso:'background:rgba(224,168,62,.15);border:1px solid rgba(224,168,62,.35);color:var(--amber)' };
  const el = document.getElementById('modal-status-leitura');
  if (!el) return;
  if (!msg) { el.style.display='none'; return; }
  el.setAttribute('style', `display:block;margin-top:10px;padding:10px;border-radius:8px;font-size:12px;font-weight:600;text-align:center;${cores[tipo]||''}`);
  el.textContent = msg;
}

/* ══════════════════════════════════════════
   MODAL DISTRIBUIÇÃO JUSTA
══════════════════════════════════════════ */
let distribuicaoPlano = null;
let _modoPrime = false;
let _cenarioDistrib = 'balanceado';

const _CENARIO_DESC = {
  balanceado:   'Score por corredor: itens × dificuldade + deslocamento por localização. LPT balanceia pontuação e volume.',
  por_itens:    'Equaliza apenas a quantidade total de itens entre os separadores. Ignora dificuldade dos corredores.',
  complexidade: 'Score completo: pontuação base + bônus por ruas extras (≥3 ruas) + bônus por SKUs distintos (≥2 SKUs). O mais justo para pedidos de alto esforço.',
};

function selecionarCenario(c) {
  _cenarioDistrib = c;
  ['balanceado','por_itens','complexidade'].forEach(x => {
    const btn = document.getElementById('btn-cen-' + x);
    if (!btn) return;
    const ativo = x === c;
    btn.style.background = ativo ? 'var(--surface)' : 'transparent';
    btn.style.color      = ativo ? 'var(--text)' : 'var(--text3)';
    btn.style.border     = ativo ? '1px solid var(--text3)' : '1px solid var(--border)';
  });
  const el = document.getElementById('dist-cenario-desc');
  if (el) el.textContent = _CENARIO_DESC[c] || '';
  // Reset resultado anterior
  const resEl = document.getElementById('dist-resultado');
  if (resEl) resEl.style.display = 'none';
  document.getElementById('btn-confirmar-dist').style.display = 'none';
  document.getElementById('btn-calcular-dist').style.display  = 'inline-flex';
  distribuicaoPlano = null;
}

async function abrirModalDistribuicao() {
  document.getElementById('modal-distribuicao').style.display = 'flex';
  _distSessao = 0; _distResumo = null; // contador "distribuídos agora" recomeça a cada abertura
  restaurarCriteriosDist();
  // Sempre volta pra aba Automática ao (re)abrir — sem isso, fechar o modal
  // numa aba diferente (Turno/Manual/Lotes) deixava aquele painel ainda
  // marcado como visível na reabertura, "vazando" por baixo do conteúdo novo.
  distSetModo('auto');
  document.getElementById('dist-resultado').style.display = 'none';
  document.getElementById('btn-confirmar-dist').style.display = 'none';
  document.getElementById('btn-calcular-dist').style.display = 'inline-flex';
  distribuicaoPlano = null;
  _turnoAtivoDistribuicao = '';
  // Reseta modo Prime
  _modoPrime = false;
  _aplicarEstadoPrime();
  // Pré-preenche intervalo de datas com hoje (se ainda não tiver valor)
  const _hoje = new Date();
  const _hojeStr = `${_hoje.getFullYear()}-${String(_hoje.getMonth()+1).padStart(2,'0')}-${String(_hoje.getDate()).padStart(2,'0')}`;
  const _ddDe = document.getElementById('dist-data-de');
  const _ddAte = document.getElementById('dist-data-ate');
  if (_ddDe && !_ddDe.value) _ddDe.value = _hojeStr;
  if (_ddAte && !_ddAte.value) _ddAte.value = _hojeStr;
  // Recalcula pontuação de pedidos antigos em background
  fetch(`${API}/pedidos/recalcular-pontuacao`, { method:'POST', credentials:'include' }).catch(()=>{});
  // Reseta cenário para o padrão
  _cenarioDistrib = 'balanceado';
  selecionarCenario('balanceado');
  await carregarSeparadoresDistribuicao();
  await carregarPedidosDistribuicao();
}

function togglePrimeDistribuicao() {
  _modoPrime = !_modoPrime;
  _aplicarEstadoPrime();
  // Reseta cálculo anterior ao trocar de modo
  document.getElementById('dist-resultado').style.display = 'none';
  document.getElementById('btn-confirmar-dist').style.display = 'none';
  document.getElementById('btn-calcular-dist').style.display = 'inline-flex';
  distribuicaoPlano = null;
  carregarPedidosDistribuicao();
}

function _aplicarEstadoPrime() {
  const btn   = document.getElementById('btn-prime-dist');
  const aviso = document.getElementById('dist-prime-aviso');
  if (!btn) return;
  if (_modoPrime) {
    btn.style.background = 'var(--amber)';
    btn.style.color      = '#fff';
    btn.innerHTML        = '<i class="ti ti-star-filled" aria-hidden="true"></i> Modo Prime ativo';
    if (aviso) aviso.style.display = 'block';
  } else {
    btn.style.background = 'transparent';
    btn.style.color      = 'var(--amber)';
    btn.innerHTML        = '<i class="ti ti-star-filled" aria-hidden="true"></i> Incluir Prime';
    if (aviso) aviso.style.display = 'none';
  }
}
function fecharModalDistribuicao() {
  document.getElementById('modal-distribuicao').style.display = 'none';
  distribuicaoPlano = null;
  _turnoAtivoDistribuicao = '';
}

/* ══ FORMAR LOTES (separação por lote — teste) ══════════════════════════ */
let _todosSepsLote = [];
let _turnoAtivoLote = '';
let _lotesPlano = null;
let _cenarioLote = 'balanceado';
let _modoPrimeLote = false;

// Mesmo alterna-entre-só-Prime-ou-só-normal do "Incluir Prime" em Automática
// (togglePrimeDistribuicao), só que pro Formar Lotes.
function togglePrimeLote() {
  _modoPrimeLote = !_modoPrimeLote;
  _aplicarEstadoPrimeLote();
  atualizarResumoLote();
  document.getElementById('lote-resultado').style.display = 'none';
  document.getElementById('btn-confirmar-lote').style.display = 'none';
  document.getElementById('btn-imprimir-etiquetas-lote').style.display = 'none';
  document.getElementById('btn-calcular-lote').style.display = 'inline-flex';
  _lotesPlano = null;
}

function _aplicarEstadoPrimeLote() {
  const btn   = document.getElementById('btn-prime-lote');
  const aviso = document.getElementById('lote-prime-aviso');
  if (!btn) return;
  if (_modoPrimeLote) {
    btn.style.background = 'var(--amber)';
    btn.style.color      = '#fff';
    btn.innerHTML        = '<i class="ti ti-star-filled" aria-hidden="true"></i> Modo Prime ativo';
    if (aviso) aviso.style.display = 'block';
  } else {
    btn.style.background = 'transparent';
    btn.style.color      = 'var(--amber)';
    btn.innerHTML        = '<i class="ti ti-star-filled" aria-hidden="true"></i> Incluir Prime';
    if (aviso) aviso.style.display = 'none';
  }
}

/* ── Resumo: disponíveis / entram agora / ficarão pendentes ─────────────── */
// Pura: dado o total elegível e a quantidade digitada (vazio/0 = todos), quantos
// entram agora e quantos sobram pendentes.
function _resumoQuantidade(total, qtd) {
  const t = Math.max(0, Number(total) || 0);
  const q = Math.max(0, parseInt(qtd) || 0);
  const entram = q > 0 ? Math.min(q, t) : t;
  return { total: t, entram, pendentes: t - entram, excedeu: q > t };
}

// Quadro numérico usado nos resumos de contagem da Distribuição
function _chipResumo(valor, rotulo, cor) {
  return `<div style="flex:1;min-width:120px;background:var(--surface2);border:1px solid var(--border);border-left:3px solid ${cor};border-radius:8px;padding:8px 12px">
      <div style="font-family:'Space Mono',monospace;font-size:20px;font-weight:800;color:var(--text)">${valor}</div>
      <div style="font-size:11px;font-weight:700;color:var(--text3);letter-spacing:.5px;text-transform:uppercase">${rotulo}</div>
    </div>`;
}

// Resumo geral — fica no topo do modal e vale pra TODAS as abas (Automática, Por
// Turno, Manual, Lotes): o que já foi distribuído e o que falta no período filtrado.
function _htmlResumoGlobalDist(r, sessao) {
  if (!r) return '';
  const detalhe = [
    r.faltam_normais ? `${r.faltam_normais} normais` : '',
    r.faltam_prime   ? `${r.faltam_prime} Prime` : '',
    r.faltam_drive   ? `${r.faltam_drive} Drive Thru` : '',
  ].filter(Boolean).join(' · ');
  return `<div style="display:flex;gap:8px;flex-wrap:wrap">
      ${_chipResumo(r.distribuidos, 'Já distribuídos', 'var(--green)')}
      ${_chipResumo(r.faltam, 'Faltam distribuir', r.faltam > 0 ? 'var(--amber)' : 'var(--border)')}
      ${sessao > 0 ? _chipResumo('+' + sessao, 'Distribuídos agora', 'var(--accent)') : ''}
    </div>
    ${detalhe ? `<div style="font-size:11px;color:var(--text3);margin-top:6px">Faltam: ${detalhe}</div>` : ''}
    ${r.marcados_turno ? `<div style="font-size:11px;color:var(--text3);margin-top:2px">${r.marcados_turno} deles já marcados por turno, ainda sem colaborador.</div>` : ''}`;
}

let _distSessao = 0;   // pedidos distribuídos desde que o modal foi aberto
let _distResumo = null;

function _renderResumoGlobalDist() {
  const el = document.getElementById('dist-resumo-global');
  if (!el) return;
  el.innerHTML = _distResumo ? _htmlResumoGlobalDist(_distResumo, _distSessao) : '';
}

// Busca (no período do filtro de data) quanto já foi distribuído e quanto falta.
async function atualizarResumoGlobalDist() {
  if (!document.getElementById('dist-resumo-global')) return;
  const q = new URLSearchParams();
  const dataDe  = document.getElementById('dist-data-de')?.value  || '';
  const dataAte = document.getElementById('dist-data-ate')?.value || '';
  if (dataDe)  q.set('data_de', dataDe);
  if (dataAte) q.set('data_ate', dataAte);
  try {
    const res = await fetch(`${API}/pedidos/distribuicao/resumo?${q}`, { credentials:'include' });
    if (!res.ok) throw new Error('falha');
    _distResumo = await res.json();
  } catch(e) { _distResumo = null; }
  _renderResumoGlobalDist();
  return _distResumo;
}

// Chamado depois de qualquer distribuição confirmada: soma ao contador da abertura
// e atualiza o que falta.
function registrarDistribuidos(n) {
  _distSessao += Math.max(0, parseInt(n) || 0);
  return atualizarResumoGlobalDist();
}

function _htmlResumoContagem(r, rotuloEntram, extra, rotuloTotal) {
  return `<div style="display:flex;gap:8px;flex-wrap:wrap">
      ${_chipResumo(r.total, rotuloTotal || 'Disponíveis', 'var(--accent)')}
      ${_chipResumo(r.entram, rotuloEntram, 'var(--green)')}
      ${_chipResumo(r.pendentes, 'Ficarão pendentes', r.pendentes > 0 ? 'var(--amber)' : 'var(--border)')}
    </div>
    ${r.excedeu ? `<div style="font-size:11px;color:var(--amber);margin-top:6px">A quantidade informada é maior que a disponível — todos os ${r.total} entram.</div>` : ''}
    ${extra ? `<div style="font-size:11px;color:var(--text3);margin-top:6px">${extra}</div>` : ''}`;
}

// Texto corrido (sem quadros de número) pra aba Automática: quantos pedidos
// entram AGORA, quantos esperam, e por que o total do topo é maior que este.
function _htmlPendentesDist(r, modoPrime, qtdPrimeFora) {
  const n = v => `<b style="color:var(--text)">${v}</b>`;
  const plural = (v, s, p) => v === 1 ? s : p;
  let linha2;
  if (r.total === 0) linha2 = 'Não há pedidos na fila com essas opções.';
  else if (r.pendentes > 0) linha2 = `Você limitou a quantidade: ${n(r.pendentes)} ${plural(r.pendentes, 'pedido fica esperando', 'pedidos ficam esperando')} para a próxima distribuição.`;
  else linha2 = 'É tudo o que está na fila — nenhum fica esperando.';
  const aviso = r.excedeu ? `<div style="font-size:12px;color:var(--amber);margin-top:4px">A quantidade informada é maior que a da fila — entram todos os ${r.total}.</div>` : '';
  const tipo = modoPrime
    ? 'Só pedidos <b style="color:var(--amber)">Prime</b>. Os pedidos normais não entram aqui — para distribuí-los, desligue “Incluir Prime”.'
    : `Pedidos normais e Drive Thru. ${qtdPrimeFora > 0 ? `Os ${n(qtdPrimeFora)} pedidos <b style="color:var(--amber)">Prime</b>` : 'Os pedidos <b style="color:var(--amber)">Prime</b>'} não entram aqui — para distribuí-los, clique em “Incluir Prime”.`;
  return `<div style="padding:12px 14px;background:var(--surface2);border:1px solid var(--border);border-left:3px solid var(--green);border-radius:8px">
      <div style="font-size:15px;color:var(--text)"><span style="font-family:'Space Mono',monospace;font-size:22px;font-weight:800">${r.entram}</span> ${plural(r.entram, 'pedido vai', 'pedidos vão')} ser distribuído${r.entram === 1 ? '' : 's'} agora</div>
      <div style="font-size:12px;color:var(--text2);margin-top:4px">${linha2}</div>${aviso}
      <div style="font-size:11px;color:var(--text3);margin-top:6px">${tipo}</div>
    </div>`;
}

let _loteElegiveis = null; // última contagem vinda de /pedidos/lote/elegiveis

function _renderResumoLote() {
  const el = document.getElementById('lote-resumo-contagem');
  if (!el) return;
  if (!_loteElegiveis) { el.style.display = 'none'; return; }
  const r = _resumoQuantidade(_loteElegiveis.total_disponivel, document.getElementById('lote-quantidade')?.value);
  const extra = _loteElegiveis.drive_thru_excluidos
    ? `${_loteElegiveis.drive_thru_excluidos} pedido(s) Drive Thru ficam de fora (vão individual).` : '';
  el.style.display = '';
  el.innerHTML = _htmlResumoContagem(r, 'A formar agora', extra);
}

async function atualizarResumoLote() {
  if (!document.getElementById('lote-resumo-contagem')) return;
  const q = new URLSearchParams();
  const dataDe  = document.getElementById('dist-data-de')?.value  || '';
  const dataAte = document.getElementById('dist-data-ate')?.value || '';
  if (dataDe)  q.set('data_de', dataDe);
  if (dataAte) q.set('data_ate', dataAte);
  if (_modoPrimeLote) q.set('apenas_prime', 'true');
  try {
    const res = await fetch(`${API}/pedidos/lote/elegiveis?${q}`, { credentials:'include' });
    if (!res.ok) throw new Error('falha');
    _loteElegiveis = await res.json();
  } catch(e) { _loteElegiveis = null; }
  _renderResumoLote();
}

function selecionarCenarioLote(c) {
  _cenarioLote = c;
  ['balanceado','por_itens','complexidade'].forEach(x => {
    const btn = document.getElementById('btn-lcen-' + x);
    if (!btn) return;
    const ativo = x === c;
    btn.style.background = ativo ? 'var(--surface)' : 'transparent';
    btn.style.color      = ativo ? 'var(--text)' : 'var(--text3)';
    btn.style.border     = ativo ? '1px solid var(--text3)' : '1px solid var(--border)';
  });
  document.getElementById('lote-resultado').style.display = 'none';
  document.getElementById('btn-confirmar-lote').style.display = 'none';
  document.getElementById('btn-imprimir-etiquetas-lote').style.display = 'none';
  document.getElementById('btn-calcular-lote').style.display  = 'inline-flex';
  _lotesPlano = null;
}

// Inicializa a aba "Lotes" do modal de Distribuição (chamado por distSetModo
// quando essa aba é selecionada) — mesmo papel que renderTurnoConfig() tem
// pra aba "Por Turno": preenche datas/cenário padrão e busca os colaboradores.
async function _initPainelLotes() {
  document.getElementById('lote-resultado').style.display = 'none';
  document.getElementById('btn-confirmar-lote').style.display = 'none';
  document.getElementById('btn-imprimir-etiquetas-lote').style.display = 'none';
  document.getElementById('btn-calcular-lote').style.display = 'inline-flex';
  const qtdEl = document.getElementById('lote-quantidade');
  if (qtdEl) qtdEl.value = '';
  _lotesPlano = null;
  _turnoAtivoLote = '';
  _modoPrimeLote = false;
  _aplicarEstadoPrimeLote();
  // Data vem do filtro compartilhado (dist-data-de/ate, já preenchido por
  // abrirModalDistribuicao) — não reseta aqui pra não "voltar pra hoje" toda
  // vez que essa aba é aberta, sobrescrevendo uma data antiga que o
  // supervisor tenha escolhido (fila de trabalho normalmente é de dias atrás).
  selecionarCenarioLote('balanceado');
  loteSetModo('auto');
  atualizarResumoLote();
  _loteManualPedidos = [];
  _renderLoteManualLista();
  document.getElementById('lote-resultado-manual').style.display = 'none';
  document.getElementById('btn-montar-lote-manual').style.display = 'inline-flex';
  document.getElementById('btn-confirmar-lote-manual').style.display = 'none';
  document.getElementById('btn-imprimir-etiquetas-lote-manual').style.display = 'none';
  const inpManual = document.getElementById('lote-manual-input');
  if (inpManual) inpManual.value = '';
  try {
    const res = await fetch(`${API}/usuarios`, { credentials:'include' });
    const users = await res.json();
    _todosSepsLote = users.filter(u => u.status === 'ativo');
    filtrarTurnoLote('');
    _popularSepsLoteManual();
  } catch(e) { console.warn(e); }
}

/* ── Sub-modo do painel Lotes: Automático x Manual ─────────────────────── */
function loteSetModo(modo) {
  const btnAuto   = document.getElementById('btn-lote-modo-auto');
  const btnManual = document.getElementById('btn-lote-modo-manual');
  const subAuto   = document.getElementById('lote-sub-auto');
  const subManual = document.getElementById('lote-sub-manual');
  // Troca de aba invalida qualquer prévia pendente (Automático e Manual
  // compartilham _lotesPlano/_loteFlowAtivo) — evita confirmar, pela aba
  // errada, uma prévia calculada antes de trocar de modo.
  _lotesPlano = null;
  document.getElementById('lote-resultado').style.display = 'none';
  document.getElementById('btn-confirmar-lote').style.display = 'none';
  document.getElementById('btn-imprimir-etiquetas-lote').style.display = 'none';
  document.getElementById('btn-calcular-lote').style.display = 'inline-flex';
  const resManual = document.getElementById('lote-resultado-manual');
  if (resManual) resManual.style.display = 'none';
  const btnMontarM = document.getElementById('btn-montar-lote-manual');
  if (btnMontarM) btnMontarM.style.display = 'inline-flex';
  const btnConfM = document.getElementById('btn-confirmar-lote-manual');
  if (btnConfM) btnConfM.style.display = 'none';
  const btnImpM = document.getElementById('btn-imprimir-etiquetas-lote-manual');
  if (btnImpM) btnImpM.style.display = 'none';
  if (modo === 'manual') {
    if (btnManual) { btnManual.style.background='var(--surface)'; btnManual.style.color='var(--text)'; }
    if (btnAuto)   { btnAuto.style.background='transparent';      btnAuto.style.color='var(--text3)'; }
    if (subManual) subManual.style.display = '';
    if (subAuto)   subAuto.style.display   = 'none';
  } else {
    if (btnAuto)   { btnAuto.style.background='var(--surface)'; btnAuto.style.color='var(--text)'; }
    if (btnManual) { btnManual.style.background='transparent';  btnManual.style.color='var(--text3)'; }
    if (subAuto)   subAuto.style.display   = '';
    if (subManual) subManual.style.display = 'none';
  }
}

function _popularSepsLoteManual() {
  const sel = document.getElementById('lote-manual-sep');
  if (!sel) return;
  const atual = sel.value;
  sel.innerHTML = '<option value="">— Selecione o colaborador —</option>' +
    (_todosSepsLote || []).map(s => `<option value="${s.id}">${s.nome}</option>`).join('');
  if (atual) sel.value = atual;
}

/* ── Lote Manual: adicionar/remover pedidos e confirmar ────────────────── */
let _loteManualPedidos = [];
// Não é mais "o lote inteiro" — é o POOL que o supervisor bipa antes de pedir
// pro sistema montar os melhores grupos de até TAMANHO_LOTE (4) cada. Limite alto
// só pra evitar bipagem descontrolada; o agrupamento em si não tem limite de pool.
const LOTE_MANUAL_MAX_PEDIDOS = 40;

function _renderLoteManualLista() {
  const el   = document.getElementById('lote-manual-lista');
  const cEl  = document.getElementById('lote-manual-count');
  const iEl  = document.getElementById('lote-manual-itens');
  const lotesPrevistos = Math.ceil(_loteManualPedidos.length / 4) || 0;
  if (cEl) cEl.textContent = _loteManualPedidos.length;
  const lEl = document.getElementById('lote-manual-previsto');
  if (lEl) lEl.textContent = lotesPrevistos;
  if (iEl) iEl.textContent = _loteManualPedidos.reduce((s,p) => s + (parseInt(p.total_itens||p.itens)||0), 0);
  const btnMontar = document.getElementById('btn-montar-lote-manual');
  if (btnMontar) btnMontar.disabled = !_loteManualPedidos.length;
  // Pool mudou (adicionou/removeu pedido) — qualquer prévia já montada fica
  // desatualizada, então invalida e volta pro passo "Montar Melhores Lotes".
  const resManual = document.getElementById('lote-resultado-manual');
  if (resManual && resManual.style.display !== 'none') {
    resManual.style.display = 'none';
    document.getElementById('btn-confirmar-lote-manual').style.display = 'none';
    document.getElementById('btn-imprimir-etiquetas-lote-manual').style.display = 'none';
    document.getElementById('btn-montar-lote-manual').style.display = 'inline-flex';
    if (_loteFlowAtivo === 'manual') _lotesPlano = null;
  }
  if (!el) return;
  if (!_loteManualPedidos.length) {
    el.innerHTML = '<div style="color:var(--text3);font-size:12px;text-align:center;padding:12px">Nenhum pedido adicionado ainda</div>';
    return;
  }
  el.innerHTML = _loteManualPedidos.map((p, idx) => `
    <div style="display:flex;align-items:center;gap:10px;padding:8px 12px;border:1px solid var(--border);border-radius:8px;background:var(--surface2)">
      <span style="width:20px;height:20px;border-radius:5px;background:var(--accent);color:#fff;font-size:11px;font-weight:700;display:flex;align-items:center;justify-content:center;flex-shrink:0">${idx+1}</span>
      <div style="flex:1;min-width:0">
        <div style="font-size:12px;font-weight:700;color:var(--text)">#${pfEsc(p.numero_pedido)}</div>
        <div style="font-size:11px;color:var(--text3);overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${pfEsc(p.cliente||'—')} · ${p.total_itens||p.itens||0} itens</div>
      </div>
      <button onclick="loteManualRemoverPedido(${idx})" style="background:transparent;border:none;color:var(--text3);font-size:16px;cursor:pointer;padding:2px 6px" title="Remover">✕</button>
    </div>`).join('');
}

function loteManualRemoverPedido(idx) {
  _loteManualPedidos.splice(idx, 1);
  _renderLoteManualLista();
}

async function loteManualAdicionarPedido() {
  const input  = document.getElementById('lote-manual-input');
  const sepSel = document.getElementById('lote-manual-sep');
  const raw    = (input?.value || '').trim();
  if (input) input.value = '';
  if (!raw) return;
  if (!sepSel?.value) { toast('Selecione o colaborador antes de adicionar pedidos.', 'aviso'); input?.focus(); return; }

  // Aceita tanto o número puro quanto o código de barras completo bipado da folha.
  const m = raw.match(/\d{5,}/);
  const numero = m ? m[0] : raw;

  if (_loteManualPedidos.length >= LOTE_MANUAL_MAX_PEDIDOS) {
    toast(`Pool cheio: máximo de ${LOTE_MANUAL_MAX_PEDIDOS} pedidos bipados por vez.`, 'aviso'); input?.focus(); return;
  }
  if (_loteManualPedidos.some(p => String(p.numero_pedido) === String(numero))) {
    toast(`Pedido #${numero} já está no pool.`, 'aviso'); input?.focus(); return;
  }

  try {
    const res  = await fetch(`${API}/pedidos?numero_pedido=${encodeURIComponent(numero)}`, { credentials:'include' });
    const rows = await res.json();
    const ped  = rows?.[0];
    if (!ped) { toast(`Pedido #${numero} não encontrado.`, 'erro'); input?.focus(); return; }
    if (ped.status !== 'pendente') { toast(`Pedido #${numero} não está pendente (status: ${ped.status}).`, 'erro'); input?.focus(); return; }
    if (ped.separador_id) { toast(`Pedido #${numero} já tem separador atribuído.`, 'erro'); input?.focus(); return; }
    _loteManualPedidos.push(ped);
    _renderLoteManualLista();
  } catch(e) {
    toast('Erro de conexão ao buscar pedido.', 'erro');
  } finally {
    input?.focus();
  }
}

// Pede pro sistema identificar, dentro do pool bipado, o melhor agrupamento em
// lotes de até 4 (mesmo algoritmo de proximidade de rua + SKU em comum do
// Formar Lotes automático — ver _prepararEAgruparPedidos no backend). Só monta
// a prévia; confirmar/imprimir reaproveitam confirmarLotes()/imprimirEtiquetasLote()
// (mesmas funções do fluxo Automático, compartilhando _lotesPlano).
async function montarMelhorLoteManual() {
  const sepId = parseInt(document.getElementById('lote-manual-sep')?.value);
  if (!sepId) { toast('Selecione o colaborador.', 'aviso'); return; }
  if (!_loteManualPedidos.length) { toast('Bipe pelo menos um pedido antes.', 'aviso'); return; }
  _loteFlowAtivo = 'manual';
  try {
    const res = await fetch(`${API}/pedidos/lote/formar-manual`, {
      credentials:'include', method:'POST', headers:{'Content-Type':'application/json'},
      body: JSON.stringify({ pedido_ids: _loteManualPedidos.map(p => p.id), separador_id: sepId })
    });
    const data = await res.json();
    if (data.erro) { toast(data.erro, 'erro'); return; }
    _lotesPlano = data.lotes;
    const resEl = document.getElementById('lote-resultado-manual');
    resEl.style.display = 'block';
    resEl.innerHTML = _htmlPreviewLotes(data);
    document.getElementById('btn-confirmar-lote-manual').style.display = data.lotes.length ? 'inline-flex' : 'none';
    document.getElementById('btn-imprimir-etiquetas-lote-manual').style.display = 'none';
  } catch(e) { toast('Erro ao montar os lotes.', 'erro'); }
}

function filtrarTurnoLote(turno) {
  _turnoAtivoLote = turno;
  const el = document.getElementById('lote-separadores-lista');
  if (!el) return;
  ['todos','manha','tarde','noite'].forEach(t => {
    const btn = document.getElementById('lote-turno-' + t);
    if (!btn) return;
    btn.classList.toggle('ativo', (turno === '' && t === 'todos') || turno.toLowerCase() === t);
  });
  const seps = turno ? _todosSepsLote.filter(s => {
    const t = (s.turno || '').toLowerCase().replace('ã','a').replace('â','a');
    return t.startsWith(turno.toLowerCase().replace('ã','a').replace('â','a').substring(0,4));
  }) : _todosSepsLote;
  _renderListaColabs(el, seps, 'lote-sep-check');
}

// Colaboradores em lista (uma linha por pessoa, rolável) em vez de todos os
// chips de uma vez — com contagem de marcados e atalhos Todos/Nenhum.
function _renderListaColabs(el, seps, cls) {
  if (!seps.length) { el.innerHTML = '<div style="color:var(--text3);font-size:12px">Nenhum colaborador neste turno</div>'; return; }
  const linhas = seps.map(s =>
    `<label style="display:flex;align-items:center;gap:8px;padding:6px 10px;border-bottom:1px solid var(--border);cursor:pointer;font-size:12px;font-weight:600"><input type="checkbox" class="${cls}" value="${escHtml(s.id)}" data-nome="${escHtml(s.nome)}" checked style="accent-color:var(--accent)" onchange="_atualizarContagemColabs('${cls}')"><span style="flex:1">${escHtml(s.nome)}</span><span style="font-size:11px;font-weight:600;color:var(--text3)">${escHtml(s.turno || '')}</span></label>`
  ).join('');
  const btn = 'padding:2px 8px;border:1px solid var(--border);border-radius:6px;background:transparent;color:var(--text2);font-size:11px;font-weight:700;cursor:pointer';
  el.innerHTML =
    `<div style="border:1.5px solid var(--border);border-radius:8px;background:var(--surface2);overflow:hidden">` +
      `<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:6px 10px;border-bottom:1px solid var(--border);background:var(--surface)">` +
        `<span class="colabs-contagem" data-cls="${cls}" style="font-size:11px;font-weight:700;color:var(--text2)"></span>` +
        `<span style="display:flex;gap:4px"><button type="button" style="${btn}" onclick="_marcarColabs('${cls}',true)">Todos</button><button type="button" style="${btn}" onclick="_marcarColabs('${cls}',false)">Nenhum</button></span>` +
      `</div>` +
      `<div style="max-height:180px;overflow-y:auto">${linhas}</div>` +
    `</div>`;
  _atualizarContagemColabs(cls);
}

function _atualizarContagemColabs(cls) {
  const total = document.querySelectorAll('.' + cls).length;
  const marcados = document.querySelectorAll('.' + cls + ':checked').length;
  document.querySelectorAll('.colabs-contagem[data-cls="' + cls + '"]').forEach(e => {
    e.textContent = marcados + ' de ' + total + ' selecionados';
  });
}

function _marcarColabs(cls, marcar) {
  document.querySelectorAll('.' + cls).forEach(c => { c.checked = marcar; });
  _atualizarContagemColabs(cls);
}

// Critérios de distribuição: o supervisor esconde/mostra e a escolha fica salva.
function toggleCriteriosDist(forcar) {
  const corpo = document.getElementById('dist-criterios-corpo');
  const btn = document.getElementById('btn-toggle-criterios');
  if (!corpo || !btn) return;
  const mostrar = typeof forcar === 'boolean' ? forcar : corpo.style.display === 'none';
  corpo.style.display = mostrar ? '' : 'none';
  btn.textContent = mostrar ? 'Ocultar' : 'Mostrar';
  btn.setAttribute('aria-expanded', String(mostrar));
  try { localStorage.setItem('wms_dist_criterios', mostrar ? '1' : '0'); } catch (_) {}
}
function restaurarCriteriosDist() {
  let v = null;
  try { v = localStorage.getItem('wms_dist_criterios'); } catch (_) {}
  toggleCriteriosDist(v !== '0');
}

// Controla, após confirmar/imprimir, QUAL conjunto de botões/painel mexer —
// o fluxo Automático e o Manual (bipado) compartilham _lotesPlano e as funções
// de confirmar/imprimir, mas cada um tem seus próprios ids de botão/resultado.
let _loteFlowAtivo = 'auto'; // 'auto' | 'manual'
const _LOTE_FLOW_IDS = {
  auto:   { resultado:'lote-resultado',        btnCalcular:'btn-calcular-lote',        btnConfirmar:'btn-confirmar-lote',        btnImprimir:'btn-imprimir-etiquetas-lote' },
  manual: { resultado:'lote-resultado-manual', btnCalcular:'btn-montar-lote-manual',   btnConfirmar:'btn-confirmar-lote-manual', btnImprimir:'btn-imprimir-etiquetas-lote-manual' },
};

// HTML da prévia de lotes — reaproveitado pelo cálculo Automático e pelo Lote
// Manual (depois de bipar o pool e mandar o sistema montar os melhores grupos).
function _htmlPreviewLotes(data) {
  if (!data.lotes.length) {
    return `<div style="text-align:center;color:var(--text3);font-size:12px;padding:12px">Nenhum lote formado — sem pedidos elegíveis${data.drive_thru_excluidos ? ` (${data.drive_thru_excluidos} Drive Thru ignorado(s))` : ''}.</div>`;
  }
  const totalPedidos = data.lotes.reduce((s,l) => s+l.pedidos.length, 0);
  const cenarioLabel = { balanceado:'BALANCEADO', por_itens:'POR VOLUME', complexidade:'COMPLEXIDADE TOTAL' };
  return `
    <div style="font-size:11px;font-weight:700;color:var(--accent);letter-spacing:1px;margin-bottom:10px">
      PRÉVIA — ${data.lotes.length} lote(s), ${totalPedidos} de ${data.total_disponivel ?? totalPedidos} pedido(s) elegíveis
      ${data.cenario ? `<span style="font-size:11px;font-weight:700;background:var(--surface);border:1px solid var(--border);border-radius:4px;padding:2px 7px;color:var(--text2);letter-spacing:.5px;margin-left:4px">${cenarioLabel[data.cenario]||'AUTOMÁTICO'}</span>` : ''}
      ${data.drive_thru_excluidos ? ` · ${data.drive_thru_excluidos} Drive Thru fora (individual)` : ''}
      ${data.ignorados ? ` · ${data.ignorados} pedido(s) do pool ignorado(s)${data.ignorados_numeros?.length ? ` (#${data.ignorados_numeros.join(', #')})` : ''}` : ''}
    </div>
    <div class="tabela-wrap"><table><thead><tr><th>SEPARADOR</th><th>PEDIDOS NO LOTE</th><th>ROTA (ORDEM DE CAMINHADA)</th><th>ITENS</th><th>PONTUAÇÃO</th><th>⏱ TEMPO EST.</th>${data.lotes.some(l=>l.pedidos_hoje_total!=null)?'<th>PEDIDOS HOJE (TOTAL)</th>':''}</tr></thead><tbody>
      ${data.lotes.map(l => {
        // V6 — mesma lógica que o algoritmo já usa internamente pra montar o lote,
        // só exibida: rota real de caminhada (não alfabética) e tempo estimado
        // (mesma fórmula calibrada por dados reais já usada na coluna Tempo Est.
        // da tela de Pedidos — ver estimarTempoSep em config.js).
        const skusTotal = l.pedidos.reduce((s,p) => s + (p.skus||0), 0);
        const tempoEst = estimarTempoSep(l.itens_total, l.pontuacao_total, skusTotal) || '—';
        return `<tr>
        <td style="font-weight:700;color:var(--text)">${l.separador_nome}</td>
        <td style="color:var(--green);font-weight:700">${l.pedidos.length} <span style="font-size:11px;color:var(--text3);font-weight:400">(${l.pedidos.map(p=>'#'+p.numero_pedido).join(', ')})</span></td>
        <td style="font-family:'Space Mono',monospace;font-size:11px;color:var(--indigo)" title="Distância ponderada do algoritmo: ${l.distancia_ponderada ?? '—'} (não é metros — unidade abstrata de distância×dificuldade)">${(l.rota||l.ruas).join(' → ')}</td>
        <td style="font-weight:600">${l.itens_total}</td>
        <td><span style="font-family:'Space Mono',monospace;color:var(--indigo);font-weight:700">${l.pontuacao_total}</span></td>
        <td style="font-family:'Space Mono',monospace;font-weight:700;color:var(--amber)">${tempoEst}</td>
        ${l.pedidos_hoje_total!=null?`<td style="font-family:'Space Mono',monospace;font-weight:800">${l.pedidos_hoje_total}</td>`:''}
      </tr>`;
      }).join('')}
    </tbody></table></div>`;
}

async function calcularLotes() {
  const checks = document.querySelectorAll('.lote-sep-check:checked');
  if (!checks.length) { toast('Selecione pelo menos um separador!', 'aviso'); return; }
  const seps = Array.from(checks).map(c => parseInt(c.value));
  const quantidade = parseInt(document.getElementById('lote-quantidade')?.value) || 0;
  // Data compartilhada com a aba Automática (dist-data-de/ate) — não existe mais
  // um filtro de data próprio do Lotes, pra não ficar dois campos divergentes
  // na mesma "Distribuição de Pedidos" (um resetava pra hoje, outro não).
  const dataDe  = document.getElementById('dist-data-de')?.value  || null;
  const dataAte = document.getElementById('dist-data-ate')?.value || null;
  _loteFlowAtivo = 'auto';
  try {
    const res = await fetch(`${API}/pedidos/lote/formar`, {
      credentials:'include', method:'POST', headers:{'Content-Type':'application/json'},
      body: JSON.stringify({ separadores: seps, quantidade: quantidade||null, cenario: _cenarioLote, data_de: dataDe, data_ate: dataAte, apenas_prime: _modoPrimeLote })
    });
    const data = await res.json();
    if (data.erro) { toast(data.erro, 'erro'); return; }
    _lotesPlano = data.lotes;
    const resEl = document.getElementById('lote-resultado');
    resEl.style.display = 'block';
    resEl.innerHTML = _htmlPreviewLotes(data);
    document.getElementById('btn-confirmar-lote').style.display = data.lotes.length ? 'inline-flex' : 'none';
    document.getElementById('btn-imprimir-etiquetas-lote').style.display = 'none';
  } catch(e) { toast('Erro ao calcular lotes', 'erro'); }
}

// Ordem certa: Calcular/Montar → Confirmar → Imprimir. As etiquetas só liberam
// depois de confirmar — se imprimisse antes, recalcular com outro cenário/pool
// podia trocar os pedidos e deixar etiquetas já impressas erradas. Compartilhada
// pelos fluxos Automático e Manual — _loteFlowAtivo diz quais botões mexer.
async function confirmarLotes() {
  if (!_lotesPlano?.length) return;
  const ids = _LOTE_FLOW_IDS[_loteFlowAtivo] || _LOTE_FLOW_IDS.auto;
  try {
    const res = await fetch(`${API}/pedidos/lote/formar/confirmar`, {
      credentials:'include', method:'POST', headers:{'Content-Type':'application/json'},
      body: JSON.stringify({ lotes: _lotesPlano })
    });
    const data = await res.json();
    if (data.erro) { toast(data.erro, 'erro'); return; }
    toast(`${data.lotes} lote(s) formado(s), ${data.pedidos} pedido(s) atribuído(s)!`, 'sucesso');
    atualizarResumoLote(); // o que sobrou pendente depois desta confirmação
    registrarDistribuidos(data.pedidos);
    document.getElementById(ids.resultado).innerHTML = `
      <div style="text-align:center;padding:16px">
        <div style="font-size:32px;margin-bottom:8px">✅</div>
        <div style="font-size:14px;font-weight:700;color:var(--green);margin-bottom:6px">${data.lotes} lote(s) confirmado(s) — ${data.pedidos} pedido(s) atribuídos!</div>
        <div style="font-size:12px;color:var(--text3)">Agora clique em "Imprimir Etiquetas" e cole uma em cada caixa, na ordem 1, 2, 3...</div>
      </div>`;
    document.getElementById(ids.btnCalcular).style.display = 'none';
    document.getElementById(ids.btnConfirmar).style.display = 'none';
    document.getElementById(ids.btnImprimir).style.display = 'inline-flex';
    if (typeof carregarPedidos === 'function') carregarPedidos();
  } catch(e) { toast('Erro ao confirmar lotes', 'erro'); }
}

/* ══ DISTRIBUIÇÃO MANUAL / POR TURNO ══════════════════════════════════ */
let _distModoAtual = 'auto';

function distSetModo(modo) {
  _distModoAtual = modo;
  const btnAuto   = document.getElementById('btn-modo-auto');
  const btnManual = document.getElementById('btn-modo-manual');
  const btnTurno  = document.getElementById('btn-modo-turno');
  const btnLotes  = document.getElementById('btn-modo-lotes');
  const painelAuto   = document.getElementById('dist-painel-auto');
  const painelManual = document.getElementById('dist-painel-manual');
  const painelTurno  = document.getElementById('dist-painel-turno');
  const painelLotes  = document.getElementById('dist-painel-lotes');
  const botoesAuto   = document.getElementById('dist-botoes-auto');
  const resultado    = document.getElementById('dist-resultado');

  // Reset all buttons
  [btnAuto, btnManual, btnTurno, btnLotes].forEach(b => { if (b) { b.style.background='transparent'; b.style.color='var(--text3)'; } });
  if (painelAuto)   painelAuto.style.display   = 'none';
  if (painelManual) painelManual.style.display = 'none';
  if (painelTurno)  painelTurno.style.display  = 'none';
  if (painelLotes)  painelLotes.style.display  = 'none';
  if (botoesAuto)   botoesAuto.style.display   = 'none';
  if (resultado)    resultado.style.display     = 'none';

  if (modo === 'auto') {
    if (btnAuto) { btnAuto.style.background='var(--surface)'; btnAuto.style.color='var(--text)'; }
    if (painelAuto) painelAuto.style.display = '';
    if (botoesAuto) botoesAuto.style.display = 'flex';
    if (resultado)  resultado.style.display  = distribuicaoPlano ? '' : 'none';
  } else if (modo === 'turno') {
    if (btnTurno) { btnTurno.style.background='var(--surface)'; btnTurno.style.color='var(--text)'; }
    if (painelTurno) { painelTurno.style.display = ''; renderTurnoConfig(); }
  } else if (modo === 'lotes') {
    if (btnLotes) { btnLotes.style.background='var(--surface)'; btnLotes.style.color='var(--text)'; }
    if (painelLotes) { painelLotes.style.display = ''; _initPainelLotes(); }
  } else {
    if (btnManual) { btnManual.style.background='var(--surface)'; btnManual.style.color='var(--text)'; }
    if (painelManual) painelManual.style.display = '';
    const r = document.getElementById('dist-manual-resultado');
    const inp = document.getElementById('dist-manual-busca');
    if (inp) inp.value = '';
    if (r) r.innerHTML = '<div style="text-align:center;padding:32px;color:var(--text3);font-size:13px">Digite o número do pedido ou nome do cliente para buscar</div>';
    distManualSubModo('buscar');
  }
}

/* ── Distribuição Manual: sub-modo "Bipar Código de Barras" ──────────────── */
function distManualSubModo(modo) {
  const buscarWrap = document.getElementById('dist-manual-busca-wrap');
  const bipeWrap    = document.getElementById('dist-manual-bipe-wrap');
  const btnBuscar   = document.getElementById('btn-dm-buscar');
  const btnBipar    = document.getElementById('btn-dm-bipar');
  const ativo   = { background:'var(--surface)', color:'var(--text)' };
  const inativo = { background:'transparent', color:'var(--text3)' };
  const aplicar = (el, s) => { if (el) { el.style.background = s.background; el.style.color = s.color; } };

  if (modo === 'bipar') {
    if (buscarWrap) buscarWrap.style.display = 'none';
    if (bipeWrap)   bipeWrap.style.display   = '';
    aplicar(btnBuscar, inativo);
    aplicar(btnBipar, ativo);
    _dmBipeReset();
    _dmPopularSepsBipe();
    setTimeout(() => document.getElementById('dist-bipe-input')?.focus(), 50);
  } else {
    if (buscarWrap) buscarWrap.style.display = '';
    if (bipeWrap)   bipeWrap.style.display   = 'none';
    aplicar(btnBuscar, ativo);
    aplicar(btnBipar, inativo);
  }
}

function _dmPopularSepsBipe() {
  const sel = document.getElementById('dist-bipe-sep');
  if (!sel) return;
  const seps = (_todosSepsDistribuicao || []).filter(u => u.status === 'ativo' && u.perfil !== 'supervisor');
  const atual = sel.value;
  sel.innerHTML = '<option value="">— Selecione o colaborador —</option>' +
    seps.map(s => `<option value="${s.id}">${s.nome}</option>`).join('');
  if (atual) sel.value = atual;
}

let _dmBipeOk = 0, _dmBipeErro = 0;

function _dmBipeReset() {
  _dmBipeOk = 0; _dmBipeErro = 0;
  const elOk = document.getElementById('dist-bipe-count-ok');
  const elErro = document.getElementById('dist-bipe-count-erro');
  const log = document.getElementById('dist-bipe-log');
  if (elOk) elOk.textContent = '0';
  if (elErro) elErro.textContent = '0';
  if (log) log.innerHTML = '';
}

async function distBipePedido() {
  const input  = document.getElementById('dist-bipe-input');
  const sepSel = document.getElementById('dist-bipe-sep');
  const sepId  = sepSel?.value;
  const raw    = (input?.value || '').trim();
  if (input) input.value = '';
  if (!raw) return;

  if (!sepId) {
    toast('Selecione o colaborador antes de bipar os pedidos.', 'aviso');
    input?.focus();
    return;
  }

  // O código bipado pode vir só com o número do pedido ou com prefixo/sufixo do
  // código de barras impresso na folha — extrai a sequência numérica do pedido.
  const m = raw.match(/\d{5,}/);
  const numeroPedido = m ? m[0] : raw;
  const sepNome = sepSel.selectedOptions[0]?.textContent || '';

  try {
    const res = await fetch(`${API}/pedidos/distribuicao/confirmar`, {
      credentials:'include', method:'POST',
      headers:{'Content-Type':'application/json'},
      body: JSON.stringify({
        plano: [{ separador_id: parseInt(sepId), pedidos: [numeroPedido] }],
        turno_lote: null
      })
    });
    const data = await res.json();
    if (!res.ok || data.distribuidos === 0) {
      _dmBipeRegistrar(numeroPedido, false, data.erro || 'Pedido não encontrado ou já atribuído');
    } else {
      _dmBipeRegistrar(numeroPedido, true, `Atribuído para ${sepNome}`);
      registrarDistribuidos(1);
      if (typeof carregarPedidos === 'function') carregarPedidos();
    }
  } catch(e) {
    _dmBipeRegistrar(numeroPedido, false, 'Erro de conexão');
  } finally {
    input?.focus();
  }
}

function _dmBipeRegistrar(numeroPedido, sucesso, msg) {
  if (sucesso) _dmBipeOk++; else _dmBipeErro++;
  const elOk = document.getElementById('dist-bipe-count-ok');
  const elErro = document.getElementById('dist-bipe-count-erro');
  if (elOk) elOk.textContent = _dmBipeOk;
  if (elErro) elErro.textContent = _dmBipeErro;

  const log = document.getElementById('dist-bipe-log');
  if (!log) return;
  const cor    = sucesso ? 'var(--green)' : 'var(--red)';
  const icone  = sucesso ? '✅' : '❌';
  const linha  = document.createElement('div');
  linha.style.cssText = `display:flex;align-items:center;gap:10px;padding:8px 12px;background:var(--surface2);border-left:3px solid ${cor};border-radius:6px;font-size:12px`;
  linha.innerHTML = `<span style="font-size:14px">${icone}</span>
    <span style="font-weight:700;color:var(--accent);font-family:'Space Mono',monospace">${numeroPedido}</span>
    <span style="color:var(--text3)">${msg}</span>`;
  log.insertBefore(linha, log.firstChild);
}

/* ══ DISTRIBUIÇÃO POR TURNO ═══════════════════════════════════════════ */
let _turnosConfig = [
  { nome: 'Manhã',  separadores: 3 },
  { nome: 'Tarde',  separadores: 3 },
  { nome: 'Noite',  separadores: 2 },
];
let _turnosPlanoCurrent = null;

function renderTurnoConfig() {
  const el = document.getElementById('dist-turno-config');
  if (!el) return;
  const colors = ['var(--accent)','var(--amber)','var(--indigo)'];
  el.innerHTML = _turnosConfig.map((t,i) => `
    <div style="display:flex;align-items:center;gap:10px;padding:10px 14px;background:var(--surface2);border:1px solid var(--border);border-left:3px solid ${colors[i]};border-radius:6px">
      <input value="${t.nome}" oninput="_turnosConfig[${i}].nome=this.value"
        style="flex:1;padding:7px 10px;border:1px solid var(--border);border-radius:6px;background:var(--surface);color:var(--text);font-size:13px;font-weight:700"/>
      <div style="display:flex;align-items:center;gap:6px;white-space:nowrap">
        <span style="font-size:11px;color:var(--text3)">Separadores:</span>
        <input type="number" min="1" max="20" value="${t.separadores}" oninput="_turnosConfig[${i}].separadores=Math.max(1,parseInt(this.value)||1)"
          style="width:60px;padding:7px 8px;border:1px solid var(--border);border-radius:6px;background:var(--surface);color:var(--text);font-size:14px;font-weight:800;text-align:center"/>
      </div>
    </div>`).join('');
  // Reseta resultado e botão confirmar ao reconfigurar
  _turnosPlanoCurrent = null;
  const btnConf = document.getElementById('btn-confirmar-turnos');
  if (btnConf) btnConf.style.display = 'none';
  document.getElementById('dist-turno-resultado').style.display = 'none';
}

async function calcularDistribuicaoTurnos() {
  const btn = document.getElementById('btn-calcular-turnos');
  if (btn) { btn.disabled = true; btn.textContent = 'Calculando...'; }
  try {
    const apenasSem = document.getElementById('dist-apenas-sem-sep')?.checked !== false;
    const quantidade = parseInt(document.getElementById('dist-quantidade')?.value) || 0;
    const res = await fetch(`${API}/pedidos/distribuicao-turnos`, {
      credentials: 'include', method: 'POST',
      headers: {'Content-Type':'application/json'},
      body: JSON.stringify({ turnos: _turnosConfig, cenario: _cenarioDistrib, apenas_sem_sep: apenasSem, quantidade: quantidade||null }),
    });
    const data = await res.json();
    if (data.erro) { toast(data.erro, 'erro'); return; }
    renderResultadoTurnos(data);
  } catch(e) { toast('Erro ao calcular distribuição por turno!', 'erro'); }
  finally { if (btn) { btn.disabled = false; btn.textContent = 'Calcular por Turno'; } }
}

function renderResultadoTurnos(data) {
  _turnosPlanoCurrent = data.plano;
  const btnConf = document.getElementById('btn-confirmar-turnos');
  if (btnConf) btnConf.style.display = 'inline-flex';
  const el = document.getElementById('dist-turno-resultado');
  if (!el) return;

  // Hex literal (não var()) de propósito — mais abaixo o código concatena sufixo
  // de opacidade no hex (colors[ti]+'99'), o que só funciona com string hex crua.
  // Mesmas cores de --accent/--amber/--indigo em app.css.
  const colors  = ['#4F46E5','#E0A83E','#8B5CF6'];
  const plano   = data.plano || [];
  const totalPed = plano.reduce((s,t) => s + t.pedidos_count, 0);
  const totalIts = plano.reduce((s,t) => s + (t.itens_total||0), 0);
  const totalPts = plano.reduce((s,t) => s + (t.pontuacao_total||0), 0);
  const maxIts   = Math.max(...plano.map(t => t.itens_total||0), 1);
  const maxPts   = Math.max(...plano.map(t => t.pontuacao_total||0), 1);
  const maxPed   = Math.max(...plano.map(t => t.pedidos_count||0), 1);

  // Cards dos turnos
  let html = `<div style="font-size:11px;font-weight:700;color:var(--accent);letter-spacing:1px;margin-bottom:10px">RESULTADO — DISTRIBUIÇÃO POR TURNO</div>`;
  html += `<div style="display:grid;grid-template-columns:repeat(3,1fr);gap:10px;margin-bottom:16px">`;
  plano.forEach((t,i) => {
    const ptsPorSep = t.separadores ? Math.round(t.pontuacao_total / t.separadores) : 0;
    html += `<div style="background:var(--surface);border:1px solid var(--border);border-top:3px solid ${colors[i]};border-radius:8px;padding:12px">
      <div style="font-size:11px;font-weight:800;color:${colors[i]};margin-bottom:8px;letter-spacing:.5px">${t.nome.toUpperCase()}</div>
      <div style="font-size:22px;font-weight:900;color:var(--text);line-height:1">${t.pedidos_count}</div>
      <div style="font-size:11px;color:var(--text3);margin-bottom:8px">pedidos</div>
      <div style="font-size:13px;font-weight:700;color:var(--text)">${t.itens_total||0} itens</div>
      <div style="font-size:11px;color:var(--text3);margin-bottom:6px">${t.pontuacao_total} pts · ${t.separadores} sep</div>
      <div style="font-size:11px;font-weight:700;color:var(--text2)">${ptsPorSep} pts/sep</div>
      <div style="font-size:11px;color:var(--text3)">~${t.ruas_media} ruas/ped · ${t.skus_media} SKUs/ped</div>
    </div>`;
  });
  html += `</div>`;

  // Gráfico comparativo SVG
  html += renderGraficoTurnos(plano, colors, maxIts, maxPts, maxPed);

  // Lista de pedidos por turno (colapsável)
  html += `<div style="margin-top:14px">`;
  plano.forEach((t,i) => {
    const id = `turno-peds-${i}`;
    html += `<details style="margin-bottom:6px;background:var(--surface2);border:1px solid var(--border);border-radius:6px;overflow:hidden">
      <summary style="padding:10px 14px;cursor:pointer;font-size:12px;font-weight:700;color:${colors[i]};list-style:none;display:flex;align-items:center;justify-content:space-between">
        <span>${t.nome} — ${t.pedidos_count} pedidos</span>
        <span style="font-size:11px;font-weight:400;color:var(--text3)">clique para ver</span>
      </summary>
      <div style="padding:8px 14px 12px;font-size:11px;color:var(--text2);line-height:1.8">${t.pedidos.join(', ') || '—'}</div>
    </details>`;
  });
  html += `</div>`;

  html += `<div style="margin-top:12px;padding:10px 14px;background:var(--surface2);border-radius:6px;font-size:12px;color:var(--text2);display:flex;gap:16px;flex-wrap:wrap">
    <span><b style="color:var(--green)">${totalPed}</b> pedidos distribuídos</span>
    <span><b style="color:var(--text)">${totalIts}</b> itens no total</span>
    <span><b style="color:var(--accent)">${totalPts}</b> pts no total</span>
    ${data.total_pedidos > totalPed ? `<span style="color:var(--amber)">⏳ ${data.total_pedidos - totalPed} pedidos ficam na fila</span>` : ''}
  </div>`;

  el.innerHTML = html;
  el.style.display = '';
}

function renderGraficoTurnos(plano, colors, maxIts, maxPts, maxPed) {
  const W = 540, H = 200, PAD = 40, BAR_G = 60, BAR_W = 16, GAP = 6;
  const nTurnos = plano.length;
  const groupW = BAR_W * 3 + GAP * 2;
  const totalGroupW = groupW * nTurnos + BAR_G * (nTurnos - 1);
  const startX = (W - PAD * 2 - totalGroupW) / 2 + PAD;

  let bars = '';
  plano.forEach((t, ti) => {
    const gx = startX + ti * (groupW + BAR_G);
    const metrics = [
      { val: t.pedidos_count, max: maxPed,  color: colors[ti], label: `${t.pedidos_count} ped` },
      { val: t.itens_total,   max: maxIts,  color: colors[ti]+'99', label: `${t.itens_total} its` },
      { val: t.pontuacao_total, max: maxPts, color: colors[ti]+'66', label: `${t.pontuacao_total} pts` },
    ];
    metrics.forEach((m, mi) => {
      const bh = Math.max(4, Math.round(((H - PAD * 2)) * m.val / m.max));
      const bx = gx + mi * (BAR_W + GAP);
      const by = H - PAD - bh;
      bars += `<rect x="${bx}" y="${by}" width="${BAR_W}" height="${bh}" rx="3" fill="${m.color}"/>`;
      bars += `<text x="${bx + BAR_W/2}" y="${by - 3}" text-anchor="middle" font-size="8" fill="currentColor" opacity=".7">${m.label}</text>`;
    });
    // turno label
    bars += `<text x="${gx + groupW/2}" y="${H - PAD + 14}" text-anchor="middle" font-size="10" font-weight="700" fill="${colors[ti]}">${t.nome}</text>`;
    bars += `<text x="${gx + groupW/2}" y="${H - PAD + 25}" text-anchor="middle" font-size="9" fill="currentColor" opacity=".5">${t.separadores} sep</text>`;
  });

  // legenda
  const legenda = ['Pedidos','Itens','Pontuação'].map((lb,li) => {
    const lx = PAD + li * 110;
    return `<rect x="${lx}" y="${H - 8}" width="10" height="10" rx="2" fill="${li===0?'#a1a1aa':li===1?'#a1a1aa66':'#a1a1aa44'}"/>
            <text x="${lx + 14}" y="${H + 1}" font-size="9" fill="currentColor" opacity=".6">${lb}</text>`;
  }).join('');

  return `<div style="overflow-x:auto;margin-bottom:4px">
    <svg viewBox="0 0 ${W} ${H + 14}" width="100%" style="max-width:${W}px;display:block;margin:0 auto;color:var(--text)">
      <line x1="${PAD}" y1="${PAD}" x2="${PAD}" y2="${H-PAD}" stroke="currentColor" opacity=".15" stroke-width="1"/>
      <line x1="${PAD}" y1="${H-PAD}" x2="${W-PAD}" y2="${H-PAD}" stroke="currentColor" opacity=".15" stroke-width="1"/>
      ${bars}
      ${legenda}
    </svg>
  </div>`;
}

async function confirmarDistribuicaoTurnos() {
  if (!_turnosPlanoCurrent) return;
  const btn = document.getElementById('btn-confirmar-turnos');
  if (btn) { btn.disabled = true; btn.textContent = 'Confirmando...'; }
  try {
    const res = await fetch(`${API}/pedidos/distribuicao-turnos/confirmar`, {
      credentials: 'include', method: 'POST',
      headers: {'Content-Type':'application/json'},
      body: JSON.stringify({ plano: _turnosPlanoCurrent }),
    });
    const data = await res.json();
    if (data.erro) { toast(data.erro, 'erro'); return; }
    const resumo = _turnosPlanoCurrent.map(t => `${t.nome}: ${t.pedidos_count} ped`).join(' · ');
    toast(`${data.marcados} pedidos marcados por turno — ${resumo}`, 'sucesso');
    _turnosPlanoCurrent = null;
    if (btn) btn.style.display = 'none';
    // Não fecha mais o modal: mostra o que foi e o que falta (resumo no topo)
    const calcT = document.getElementById('btn-calcular-turnos');
    if (calcT) calcT.style.display = 'inline-flex';
    const resT = document.getElementById('dist-turno-resultado');
    if (resT) {
      resT.style.display = '';
      resT.innerHTML = `
        <div style="text-align:center;padding:16px">
          <div style="font-size:32px;margin-bottom:8px">✅</div>
          <div style="font-size:14px;font-weight:700;color:var(--green);margin-bottom:6px">${data.marcados} pedido(s) marcados por turno — ${resumo}</div>
          <div style="font-size:12px;color:var(--text3)">Eles ainda não têm colaborador: o resumo acima mostra quantos faltam receber separador.</div>
        </div>`;
    }
    atualizarResumoGlobalDist();
    carregarPedidos();
  } catch(e) { toast('Erro ao confirmar distribuição por turno!', 'erro'); }
  finally { if (btn) { btn.disabled = false; btn.textContent = 'Confirmar por Turno'; } }
}

async function distManualBuscar() {
  const termo = document.getElementById('dist-manual-busca')?.value?.trim() || '';
  const el    = document.getElementById('dist-manual-resultado');
  if (!el) return;
  if (!termo) {
    el.innerHTML = '<div style="text-align:center;padding:32px;color:var(--text3);font-size:13px">Digite o número do pedido ou nome do cliente para buscar</div>';
    return;
  }
  el.innerHTML = '<div style="text-align:center;padding:20px;color:var(--text3)">⏳ Buscando...</div>';

  try {
    const res  = await fetch(`${API}/pedidos?status=pendente`, { credentials:'include' });
    const todos = await res.json();
    const t = termo.toLowerCase();
    const filtrados = todos.filter(p =>
      String(p.numero_pedido||'').toLowerCase().includes(t) ||
      String(p.cliente||'').toLowerCase().includes(t)
    ).slice(0, 30);

    if (!filtrados.length) {
      el.innerHTML = `<div style="text-align:center;padding:32px;color:var(--text3);font-size:13px">
        Nenhum pedido pendente encontrado para "<b>${termo}</b>"</div>`;
      return;
    }

    // Lista de separadores para o select
    const seps = (_todosSepsDistribuicao || []).filter(u => u.status === 'ativo' && u.perfil !== 'supervisor');
    const sepsOpts = seps.map(s => `<option value="${s.id}">${s.nome}</option>`).join('');

    const toISO = v => {
      if (!v) return '';
      const m = v.match(/^(\d{2})\/(\d{2})\/(\d{4})[\s,T]?(\d{2}:\d{2})?/);
      if (m) return `${m[3]}-${m[2]}-${m[1]} ${m[4]||'00:00'}`;
      return v;
    };

    el.innerHTML = `
      <div style="font-size:11px;color:var(--text3);margin-bottom:10px">${filtrados.length} pedido(s) encontrado(s)</div>
      <table style="width:100%;border-collapse:collapse;font-size:12px">
        <thead>
          <tr style="background:var(--surface2)">
            <th style="padding:8px 10px;text-align:left;font-size:11px;font-weight:800;color:var(--text3)">PEDIDO</th>
            <th style="padding:8px 10px;text-align:left;font-size:11px;font-weight:800;color:var(--text3)">CLIENTE</th>
            <th style="padding:8px 10px;text-align:center;font-size:11px;font-weight:800;color:var(--text3)">ITENS</th>
            <th style="padding:8px 10px;text-align:center;font-size:11px;font-weight:800;color:var(--text3)">SKUs</th>
            <th style="padding:8px 10px;text-align:center;font-size:11px;font-weight:800;color:var(--text3)">⏱ TEMPO EST.</th>
            <th style="padding:8px 10px;text-align:left;font-size:11px;font-weight:800;color:var(--text3)">HORÁRIO</th>
            <th style="padding:8px 10px;text-align:left;font-size:11px;font-weight:800;color:var(--text3)">ATRIBUIR PARA</th>
            <th style="padding:8px 4px"></th>
          </tr>
        </thead>
        <tbody>
          ${filtrados.map(p => `
            <tr style="border-bottom:1px solid rgba(51,65,85,.2)">
              <td style="padding:8px 10px;font-weight:700;color:var(--accent);font-family:'Space Mono',monospace">${p.numero_pedido}</td>
              <td style="padding:8px 10px;color:var(--text2);max-width:130px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${p.cliente||'—'}</td>
              <td style="padding:8px 10px;text-align:center;font-weight:700;color:var(--info)">${p.total_itens||p.itens||0}</td>
              <td style="padding:8px 10px;text-align:center;font-size:11px;color:var(--amber)">${p.itens||0}</td>
              <td style="padding:8px 10px;text-align:center">${badgeTempoSep(p.total_itens||p.itens, p.pontuacao, p.itens)}</td>
              <td style="padding:8px 10px;color:var(--amber);font-size:11px;white-space:nowrap">${toISO(p.aguardando_desde||p.hora_pedido||'').slice(0,16)}</td>
              <td style="padding:8px 10px">
                <select id="sep-sel-${p.id}" style="padding:5px 8px;background:var(--surface2);border:1px solid var(--border);border-radius:6px;color:var(--text);font-size:11px;outline:none;min-width:140px">
                  <option value="">— Selecione —</option>${sepsOpts}
                </select>
              </td>
              <td style="padding:8px 4px">
                <button onclick="distManualAtribuir(${p.id},'${p.numero_pedido}')"
                  style="background:var(--accent);color:#fff;border:none;border-radius:6px;padding:5px 12px;font-size:11px;font-weight:700;cursor:pointer;white-space:nowrap">
                  Atribuir
                </button>
              </td>
            </tr>`).join('')}
        </tbody>
      </table>`;
  } catch(e) {
    el.innerHTML = '<div style="padding:16px;color:var(--red)">Erro ao buscar pedidos.</div>';
  }
}

async function distManualAtribuir(pedidoId, numeroPedido) {
  const sepId = document.getElementById(`sep-sel-${pedidoId}`)?.value;
  if (!sepId) { toast('Selecione um colaborador para atribuir.', 'aviso'); return; }
  try {
    const res = await fetch(`${API}/pedidos/distribuicao/confirmar`, {
      credentials:'include', method:'POST',
      headers:{'Content-Type':'application/json'},
      body: JSON.stringify({
        plano: [{ separador_id: parseInt(sepId), pedidos: [numeroPedido] }],
        turno_lote: null
      })
    });
    const data = await res.json();
    if (!res.ok) { toast(data.erro || 'Erro ao atribuir pedido.', 'erro'); return; }
    if (data.distribuidos === 0) {
      toast(`Pedido ${numeroPedido} não foi atribuído — verifique se ainda está pendente.`, 'aviso');
      return;
    }
    toast(`Pedido ${numeroPedido} atribuído com sucesso!`, 'sucesso');
    registrarDistribuidos(1);
    // Remove a linha da tabela
    const tr = document.getElementById(`sep-sel-${pedidoId}`)?.closest('tr');
    if (tr) tr.remove();
    // Atualiza lista de pedidos no fundo
    if (typeof carregarPedidos === 'function') carregarPedidos();
  } catch(e) {
    toast('Erro ao atribuir pedido.', 'erro');
  }
}
async function carregarSeparadoresDistribuicao() {
  try {
    const res = await fetch(`${API}/usuarios`, { credentials:'include' });
    const users = await res.json();
    _todosSepsDistribuicao = users.filter(u => u.status === 'ativo');
    // Mostra contagem por turno nos botões
    _atualizarBadgesTurnoDistribuicao();
    // Auto-seleciona o turno atual pelo horário
    filtrarTurnoDistribuicao(_turnoAtualParaDistribuicao());
  } catch(e) { console.warn(e); }
}
async function carregarPedidosDistribuicao() {
  // O filtro de data vale pra todas as abas: atualiza o resumo geral (distribuídos /
  // faltam) e, na aba Lotes, a contagem de elegíveis
  atualizarResumoGlobalDist();
  if (_distModoAtual === 'lotes') atualizarResumoLote();
  try {
    const dataFiltroDE  = document.getElementById('dist-data-de')?.value || '';
    const dataFiltroATE = document.getElementById('dist-data-ate')?.value || '';
    const res = await fetch(`${API}/pedidos?status=pendente`, { credentials:'include' });
    const pedidos = await res.json();
    const el = document.getElementById('dist-preview');
    if (!pedidos.length) { el.innerHTML = '<div style="color:var(--text3);font-size:12px;text-align:center;padding:20px">Nenhum pedido pendente para distribuir</div>'; return; }
    const qtdInput       = parseInt(document.getElementById('dist-quantidade')?.value)||0;
    const apenasSemCheck = document.getElementById('dist-apenas-sem-sep')?.checked !== false;
    const respHora       = document.getElementById('dist-respeitar-hora')?.checked !== false;
    let lista = apenasSemCheck ? pedidos.filter(p=>!p.separador_id) : pedidos;
    // Filtro Prime obrigatório — nunca mistura
    if (_modoPrime) {
      lista = lista.filter(p => p.tem_prime);
    } else {
      lista = lista.filter(p => !p.tem_prime);
    }
    // Filtro por intervalo de data: compara com aguardando_desde (formato DD/MM/YYYY HH:MM)
    let naData = () => true;
    if (dataFiltroDE || dataFiltroATE) {
      const toBR = v => { if (!v) return ''; const [a,m,d] = v.split('-'); return `${d}/${m}/${a}`; };
      const toNum = v => { if (!v) return null; const [d,m,a] = v.split('/'); return parseInt(`${a}${m}${d}`); };
      const deNum  = dataFiltroDE  ? toNum(toBR(dataFiltroDE))  : null;
      const ateNum = dataFiltroATE ? toNum(toBR(dataFiltroATE)) : null;
      naData = p => {
        const ds = String(p.aguardando_desde||'');
        const partes = ds.match(/^(\d{2})\/(\d{2})\/(\d{4})/);
        if (!partes) return false;
        const pNum = parseInt(`${partes[3]}${partes[2]}${partes[1]}`);
        if (deNum  && pNum < deNum)  return false;
        if (ateNum && pNum > ateNum) return false;
        return true;
      };
      lista = lista.filter(naData);
    }
    // Converte DD/MM/YYYY HH:MM → YYYY-MM-DD HH:MM para comparação cronológica correta
    const toISO = v => {
      if (!v) return '';
      const m = v.match(/^(\d{2})\/(\d{2})\/(\d{4})[\s,T]?(\d{2}:\d{2})?/);
      if (m) return `${m[3]}-${m[2]}-${m[1]} ${m[4]||'00:00'}`;
      return v;
    };
    if (respHora) lista.sort((a,b) => toISO(a.aguardando_desde||a.data_pedido||'').localeCompare(toISO(b.aguardando_desde||b.data_pedido||'')));
    const totalDisponivel = lista.length;
    if (qtdInput > 0) lista = lista.slice(0, qtdInput);
    const labelModo = _htmlPendentesDist(
      _resumoQuantidade(totalDisponivel, qtdInput), _modoPrime,
      pedidos.filter(p => p.tem_prime && (!apenasSemCheck || !p.separador_id) && naData(p)).length
    );
    if (!lista.length) {
      el.innerHTML = `<div style="font-size:11px;color:var(--text3);margin-bottom:8px">${labelModo}</div><div style="color:var(--text3);font-size:12px;text-align:center;padding:20px">${_modoPrime ? 'Nenhum pedido Prime pendente' : 'Nenhum pedido normal pendente'}</div>`;
      return;
    }
    el.innerHTML = `<div style="font-size:11px;color:var(--text3);margin-bottom:8px">${labelModo}</div><div class="tabela-wrap" style="max-height:240px;overflow-y:auto"><table><thead><tr><th>PEDIDO</th><th>CLIENTE</th><th>HORÁRIO</th><th>ITENS</th><th>PONTUAÇÃO</th><th>⏱ TEMPO EST.</th><th>STATUS</th></tr></thead><tbody>${lista.map(p=>`<tr${p.tem_prime?' style="background:rgba(217,119,6,.06)"':''}><td style="font-weight:700;color:var(--text);font-family:'Space Mono',monospace;font-size:11px">${p.numero_pedido}${p.tem_prime?' <span class="badge badge-warning"><i class="ti ti-star-filled" aria-hidden="true"></i>Prime</span>':''}</td><td style="font-size:11px;color:var(--text2);max-width:110px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${p.cliente||'—'}</td><td style="font-size:11px;color:var(--amber);font-weight:600;white-space:nowrap">${p.aguardando_desde||p.hora_pedido||'—'}</td><td style="font-weight:600">${p.itens||0}</td><td><span style="font-family:'Space Mono',monospace;color:var(--indigo);font-weight:700">${p.pontuacao||'—'}</span></td><td>${badgeTempoSep(p.total_itens||p.itens, p.pontuacao, p.itens)}</td><td><span class="pill ${(p.status||'pendente')}">${p.status||'pendente'}</span></td></tr>`).join('')}</tbody></table></div>`;
  } catch(e) { console.warn(e); }
}

function imprimirPedidosDistribuicao() {
  const el = document.getElementById('dist-preview');
  if (!el) return;
  const dataValDE  = document.getElementById('dist-data-de')?.value  || '';
  const dataValATE = document.getElementById('dist-data-ate')?.value || '';
  const fmtBR = v => v ? new Date(v + 'T12:00:00').toLocaleDateString('pt-BR', { day:'2-digit', month:'2-digit', year:'numeric' }) : '';
  const dataFmt = (dataValDE || dataValATE)
    ? (dataValDE === dataValATE ? fmtBR(dataValDE) : `${fmtBR(dataValDE)||'início'} até ${fmtBR(dataValATE)||'hoje'}`)
    : 'Todos os dias';
  const tabela = el.querySelector('table');
  if (!tabela) { toast('Nenhum pedido para imprimir.', 'aviso'); return; }
  const w = window.open('', '_blank', 'width=900,height=700');
  w.document.write(`<!DOCTYPE html><html><head>
    <meta charset="UTF-8">
    <title>Pedidos — ${dataFmt}</title>
    <style>
      body { font-family: Arial, sans-serif; font-size: 12px; margin: 20px; color: #111; }
      h2 { font-size: 15px; margin-bottom: 4px; }
      p.sub { font-size: 11px; color: #666; margin-bottom: 14px; }
      table { width: 100%; border-collapse: collapse; }
      th { background: #f0f0f0; font-size: 11px; font-weight: 700; text-transform: uppercase; padding: 6px 10px; border: 1px solid #ccc; text-align: left; letter-spacing: .5px; }
      td { padding: 6px 10px; border: 1px solid #ddd; font-size: 12px; }
      tr:nth-child(even) td { background: #f9f9f9; }
      @media print { body { margin: 8px; } }
    </style>
  </head><body>
    <h2>Pedidos para Distribuição</h2>
    <p class="sub">Data: <b>${dataFmt}</b> &nbsp;·&nbsp; Gerado em: ${new Date().toLocaleString('pt-BR')}</p>
    ${tabela.outerHTML}
    <script>window.onload=()=>{ window.print(); }<\/script>
  </body></html>`);
  w.document.close();
}

async function calcularDistribuicao() {
  const checks = document.querySelectorAll('.dist-sep-check:checked');
  if (!checks.length) { toast('Selecione pelo menos um separador!', 'aviso'); return; }
  const seps = Array.from(checks).map(c => ({ id:parseInt(c.value), nome:c.dataset.nome }));
  try {
    const quantidade = parseInt(document.getElementById('dist-quantidade')?.value) || 0;
    const apenasSem = document.getElementById('dist-apenas-sem-sep')?.checked !== false;
    const respeitarHora = document.getElementById('dist-respeitar-hora')?.checked !== false;
    // turno_filtro não é enviado no modo Automática — o botão de turno nos colaboradores
    // é filtro de UI (mostra/oculta nomes), não filtra os pedidos a distribuir.
    const res = await fetch(`${API}/pedidos/distribuicao`, { credentials:'include', method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({ separadores:seps.map(s=>s.id), quantidade: quantidade||null, apenas_sem_sep:apenasSem, respeitar_hora:respeitarHora, apenas_prime:_modoPrime, cenario:_cenarioDistrib, turno_filtro: null }) });
    const data = await res.json();
    if (data.erro) { toast(data.erro, 'erro'); return; }
    distribuicaoPlano = data.plano;
    const resEl = document.getElementById('dist-resultado');
    resEl.style.display = 'block';
    const totalDist  = data.total_distribuidos ?? data.plano.reduce((s,p)=>s+p.pedidos.length,0);
    const totalItens = data.plano.reduce((s,p)=>s+(p.itens_total||0),0);
    const restantes  = data.total_pedidos - totalDist;
    const temCargaPrevia = data.plano.some(p => (p.pontuacao_ja||0) > 0);
    // Calcula desvio de pontuação total (carga real = já tinha + novo)
    const avgPts = data.plano.length ? data.plano.reduce((s,p)=>s+(p.pontuacao_total||0),0) / data.plano.length : 0;
    const avgPedidos = data.plano.length ? data.plano.reduce((s,p)=>s+(p.pedidos_total||0),0) / data.plano.length : 0;
    const cenarioLabel = { balanceado:'BALANCEADO', por_itens:'POR VOLUME', complexidade:'COMPLEXIDADE TOTAL' };
    const cenarioUsado = cenarioLabel[data.cenario || _cenarioDistrib] || 'AUTOMÁTICO';
    const turnoLabel = { Manha:'MANHÃ', Tarde:'TARDE', Noite:'NOITE' };
    const turnoAtivo = _turnoAtivoDistribuicao;
    let html = `<div style="display:flex;align-items:center;gap:8px;margin-bottom:10px">
      <span style="font-size:11px;font-weight:700;color:${_modoPrime?'var(--amber)':'var(--accent)'};letter-spacing:1px">${_modoPrime?'RESULTADO PRIME':'RESULTADO DA DISTRIBUIÇÃO'}</span>
      <span style="font-size:11px;font-weight:700;background:var(--surface);border:1px solid var(--border);border-radius:4px;padding:2px 7px;color:var(--text2);letter-spacing:.5px">${cenarioUsado}</span>
      ${turnoAtivo ? `<span style="font-size:11px;font-weight:700;background:rgba(79,70,229,.15);border:1px solid rgba(79,70,229,.4);border-radius:4px;padding:2px 7px;color:var(--accent);letter-spacing:.5px">TURNO ${turnoLabel[turnoAtivo]||turnoAtivo}</span>` : ''}
    </div>`;
    if (turnoAtivo) {
      html += `<div style="background:rgba(79,70,229,.08);border:1px solid rgba(79,70,229,.25);border-left:3px solid var(--accent);border-radius:6px;padding:8px 12px;margin-bottom:10px;font-size:11px;color:var(--accent)">
        Distribuindo apenas pedidos do turno <b>${turnoLabel[turnoAtivo]||turnoAtivo}</b> — pedidos dos outros turnos não serão afetados.
      </div>`;
    }
    if (temCargaPrevia) {
      html += `<div style="background:rgba(79,70,229,.08);border:1px solid rgba(79,70,229,.2);border-radius:8px;padding:8px 12px;margin-bottom:10px;font-size:11px;color:var(--accent)">
        Carga anterior considerada — novos pedidos nivelam o que cada colaborador já tem.
      </div>`;
    }
    html += `<div class="tabela-wrap"><table><thead><tr><th>COLABORADOR</th><th>PEDIDOS AGORA</th><th>PEDIDOS HOJE (TOTAL)</th><th>ITENS AGORA</th><th>CARGA TOTAL</th><th>LISTA</th></tr></thead><tbody>`;
    data.plano.forEach(item => {
      const ptsTotais = item.pontuacao_total || 0;
      const ptsNovos  = ptsTotais - (item.pontuacao_ja || 0);
      const desvio    = avgPts > 0 ? Math.abs(ptsTotais - avgPts) / avgPts : 0;
      const corCarga  = desvio < 0.08 ? 'var(--green)' : desvio < 0.2 ? 'var(--amber)' : 'var(--red)';
      const pedidosTotais = item.pedidos_total || 0;
      const desvioPed  = avgPedidos > 0 ? Math.abs(pedidosTotais - avgPedidos) / avgPedidos : 0;
      const corPed     = desvioPed < 0.08 ? 'var(--green)' : desvioPed < 0.2 ? 'var(--amber)' : 'var(--red)';
      const infoPrevia = (item.pontuacao_ja||0) > 0
        ? `<div style="font-size:11px;color:var(--text3);margin-top:2px">+${Math.round(ptsNovos)} pts novos · já tinha ${Math.round(item.pontuacao_ja)} pts</div>` : '';
      html += `<tr>
        <td style="font-weight:700;color:var(--text)">${item.separador_nome}</td>
        <td style="color:var(--green);font-weight:700">${item.pedidos.length}</td>
        <td style="font-family:'Space Mono',monospace;color:${corPed};font-size:13px;font-weight:800">${pedidosTotais}${pedidosTotais<65?` <span style="font-size:11px;color:var(--text3);font-weight:400">(falta ${65-pedidosTotais} p/ mín.)</span>`:''}</td>
        <td style="font-weight:800;font-size:14px;color:var(--green)">${item.itens_total||0} itens</td>
        <td><span style="font-family:'Space Mono',monospace;color:${corCarga};font-size:11px;font-weight:700">${ptsTotais} pts</span>${infoPrevia}</td>
        <td style="font-size:11px;color:var(--text3);max-width:220px">${item.pedidos.slice(0,12).join(', ')}${item.pedidos.length>12 ? ` <span style="color:var(--text2);font-weight:700">e mais ${item.pedidos.length-12}</span>` : ''}</td>
      </tr>`;
    });
    html += `</tbody></table></div>`;
    html += `<div style="margin-top:10px;display:flex;gap:16px;flex-wrap:wrap;align-items:center">`;
    html += `<span style="font-size:13px;font-weight:700;color:var(--green)">${totalDist} pedido(s) · ${totalItens} itens distribuídos para ${seps.length} colaborador(es)</span>`;
    if (restantes > 0) html += `<span style="font-size:12px;color:var(--amber)">⏳ ${restantes} pedido(s) ficam na fila</span>`;
    html += `</div>`;
    resEl.innerHTML = html;
    document.getElementById('btn-calcular-dist').style.display = 'none';
    document.getElementById('btn-confirmar-dist').style.display = 'inline-flex';
  } catch(e) { toast('Erro ao calcular distribuição!', 'erro'); }
}
async function confirmarDistribuicao() {
  if (!distribuicaoPlano) return;
  try {
    // Passa o turno do botão ativo para que os pedidos entrem no lote correto
    const turnoLote = _turnoAtivoDistribuicao || null;
    const res = await fetch(`${API}/pedidos/distribuicao/confirmar`, { credentials:'include', method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({ plano:distribuicaoPlano, turno_lote: turnoLote }) });
    const data = await res.json();
    if (data.erro) { toast(data.erro, 'erro'); return; }
    const turnoLabel = turnoLote ? ` · Lote ${turnoLote}` : '';
    toast(`${data.distribuidos} pedidos distribuídos!${turnoLabel}`, 'sucesso');
    // Não fecha mais o modal: mostra o que foi e o que falta (resumo no topo) e deixa
    // calcular de novo pra distribuir o restante.
    distribuicaoPlano = null;
    document.getElementById('dist-resultado').innerHTML = `
      <div style="text-align:center;padding:16px">
        <div style="font-size:32px;margin-bottom:8px">✅</div>
        <div style="font-size:14px;font-weight:700;color:var(--green);margin-bottom:6px">${data.distribuidos} pedido(s) distribuído(s)${turnoLabel}</div>
        <div style="font-size:12px;color:var(--text3)">O resumo acima mostra quantos já foram distribuídos e quantos ainda faltam. Para distribuir o restante, calcule de novo.</div>
      </div>`;
    document.getElementById('btn-confirmar-dist').style.display = 'none';
    document.getElementById('btn-calcular-dist').style.display = 'inline-flex';
    registrarDistribuidos(data.distribuidos);
    carregarPedidosDistribuicao();
    carregarPedidos();
  } catch(e) { toast('Erro ao confirmar distribuição!', 'erro'); }
}

window.addEventListener('click', e => {
  if (e.target.id === 'modal-importar') fecharModalImportar();
  if (e.target.id === 'modal-distribuicao') fecharModalDistribuicao();
});
let _todosSepsDistribuicao = [];
let _turnoAtivoDistribuicao = ''; // '' = Todos

// Retorna o turno atual com base no hor\u00e1rio do rel\u00f3gio
function _turnoAtualParaDistribuicao() {
  var h = new Date().getHours();
  if (h >= 6 && h < 14) return 'Manha';
  if (h >= 14 && h < 22) return 'Tarde';
  return 'Noite';
}

// Atualiza os badges de contagem nos bot\u00f5es de turno
function _atualizarBadgesTurnoDistribuicao() {
  var counts = { '': 0, Manha: 0, Tarde: 0, Noite: 0 };
  _todosSepsDistribuicao.forEach(function(s) {
    counts['']++;
    var t = s.turno || 'Manha';
    if (counts[t] !== undefined) counts[t]++;
    else counts[t] = 1;
  });
  var map = {
    todos: 'Todos (' + counts[''] + ')',
    manha: 'Manh\u00e3 (' + (counts['Manha'] || 0) + ')',
    tarde: 'Tarde (' + (counts['Tarde'] || 0) + ')',
    noite: 'Noite (' + (counts['Noite'] || 0) + ')'
  };
  Object.keys(map).forEach(function(k) {
    var btn = document.getElementById('dist-turno-' + k);
    if (btn) btn.textContent = map[k];
  });
}

function filtrarTurnoDistribuicao(turno) {
  _turnoAtivoDistribuicao = turno; // '' = Todos, 'Manha'/'Tarde'/'Noite' = turno espec\u00edfico
  var el = document.getElementById('dist-separadores-lista');
  if (!el) return;
  ['todos','manha','tarde','noite'].forEach(function(t) {
    var btn = document.getElementById('dist-turno-' + t);
    if (!btn) return;
    var ativo = (turno === '' && t === 'todos') || turno.toLowerCase() === t;
    btn.classList.toggle('ativo', ativo);
    btn.style.background = btn.style.color = btn.style.border = '';
  });
  var seps = turno ? _todosSepsDistribuicao.filter(function(s) {
    var t = (s.turno || '').toLowerCase();
    var tb = turno.toLowerCase().replace('\u00e3','a').replace('\u00e2','a');
    var tc = t.replace('\u00e3','a').replace('\u00e2','a');
    return tc.startsWith(tb.substring(0,4));
  }) : _todosSepsDistribuicao;
  _renderListaColabs(el, seps, 'dist-sep-check');
}
