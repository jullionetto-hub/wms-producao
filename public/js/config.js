const API = window.location.origin;
let usuarioAtual     = null;

// ── Estimativa de tempo de separação ──────────────────────────────────────
// Ritmo (pontos/min) vem do backend (/pedidos/ritmo-estimativa), calculado a
// partir da mediana real dos pedidos já concluídos, segmentado por faixa de
// dificuldade (pontuação/item) × concentração (itens totais ÷ nº de SKUs).
// Usa PONTUAÇÃO como driver do tempo, não itens crus — a pontuação
// (lib/pontuacao.js) já pondera cada endereço único visitado por peso do
// corredor + custo fixo de deslocamento. Mas isso sozinho não bastava: um
// pedido com muitos itens concentrados em poucos SKUs (ex.: 200 itens em 2
// SKUs) é pego bem mais rápido por item do que um pedido espalhado com a
// mesma pontuação, porque o custo fixo de deslocamento (+20/endereço) fica
// diluído quando a quantidade por SKU é grande — por isso a concentração
// entra como uma segunda dimensão do balde, não só a dificuldade da rua.
// Enquanto um balde não tem amostras suficientes, usa a fórmula fixa abaixo
// como fallback (curva antiga de itens/min, reexpressa em pontos/min, com um
// ajuste conservador pra concentração alta — o valor exato só a mediana real
// confirma conforme o balde acumula amostras).
//   ratio 1.0 (fácil)   → 7.0 pontos/min (~9s/ponto)
//   ratio 1.5 (médio)   → 5.0 pontos/min (~12s/ponto)
//   ratio 2.0 (difícil) → 3.5 pontos/min (~17s/ponto)

let _ritmoReal = null; // { buckets: { facil_alta, facil_baixa, ... }, min_amostras, calculado_em }
const RITMO_CONC_LIMIAR = 8; // itens/SKU a partir daqui = concentração "alta" (bate com o backend)

function carregarTaxaSeparacao() {
  return Promise.resolve(null); // sem chamada ao servidor
}

async function carregarRitmoReal() {
  try {
    const res = await fetch(`${API}/pedidos/ritmo-estimativa`, { credentials: 'include' });
    if (res.ok) _ritmoReal = await res.json();
  } catch(e) { /* mantém fallback fixo */ }
}

function _bucketDificuldade(ratio) {
  if (ratio <= 1.2) return 'facil';
  if (ratio <= 1.7) return 'medio';
  return 'dificil';
}

function _bucketConcentracao(itensPorSku) {
  return itensPorSku >= RITMO_CONC_LIMIAR ? 'alta' : 'baixa';
}

function _ritmoPontosMin(totalItens, pontos, skus) {
  if (!totalItens || totalItens <= 0) return 7.0;
  const ratio = pontos > 0 ? pontos / totalItens : 1.0;
  const itensPorSku = skus > 0 ? totalItens / skus : 1.0;
  const bucket = _bucketDificuldade(ratio) + '_' + _bucketConcentracao(itensPorSku);
  const real = _ritmoReal?.buckets?.[bucket];
  if (real?.ritmo) return real.ritmo; // já em pontos/min (calibrado pelo backend)
  // Fallback: curva fixa de itens/min de sempre, reexpressa em pontos/min
  // (× ratio), com um ajuste pra concentração alta até haver amostra real.
  const base = Math.max(3.5, 7.0 - (ratio - 1.0) * 3.5) * ratio;
  return itensPorSku >= RITMO_CONC_LIMIAR ? base * 1.4 : base;
}

// Minutos estimados de separação — usa pontuação (rua+dificuldade) e a
// concentração (itens/SKU) como driver; cai pra itens só se o pedido não
// tiver pontuação calculada.
function _minutosEstimados(totalItens, pontuacao, skus) {
  const itens = parseInt(totalItens) || 0;
  if (itens <= 0) return 0;
  const pontos = (parseFloat(pontuacao) || 0) > 0 ? parseFloat(pontuacao) : itens;
  const ritmo  = _ritmoPontosMin(itens, pontos, parseInt(skus) || 0);
  return Math.max(1, Math.ceil(pontos / ritmo));
}

function estimarTempoSep(totalItens, pontuacao, skus) {
  const min = _minutosEstimados(totalItens, pontuacao, skus);
  if (!min) return null;
  if (min < 60) return `~${min} min`;
  const h = Math.floor(min / 60);
  const m = min % 60;
  return m > 0 ? `~${h}h ${m}min` : `~${h}h`;
}

/* ══════════════════════════════════════════
   FEEDBACK DO COLETOR — vibração + flash visual
   V7 da evolução do WMS: o briefing original pedia validação "dura" por
   scan de posição/SKU, mas nem posição nem SKU têm código de barras
   consistente no estoque ainda (confirmado com o usuário) — essa parte fica
   pra quando o código de barras existir de verdade. O que dá pra entregar
   já, sem mudar o fluxo de toque em botão que já funciona: feedback tátil e
   visual mais forte nas confirmações (sucesso/parcial/falta), como o
   briefing também pedia ("usar feedback visual e, quando suportado: som;
   vibração"). Sem som — a maioria dos coletores fica no silencioso no chão
   de fábrica; vibração + flash cobre o mesmo objetivo sem incomodar.
   Silencioso (não quebra nada) em navegador/aparelho sem suporte a vibração.
══════════════════════════════════════════ */
const _FEEDBACK_VIBRACAO = {
  sucesso: [60],
  parcial: [50, 40, 50],
  falta:   [80, 50, 80],
};
function feedbackColetor(tipo) {
  try { navigator.vibrate && navigator.vibrate(_FEEDBACK_VIBRACAO[tipo] || _FEEDBACK_VIBRACAO.sucesso); } catch(e) {}
  const cor = tipo === 'falta' ? 'var(--red)' : tipo === 'parcial' ? 'var(--amber)' : 'var(--green)';
  const flash = document.createElement('div');
  flash.style.cssText = `position:fixed;inset:0;z-index:9998;pointer-events:none;background:${cor};opacity:0.18;transition:opacity .3s ease-out`;
  document.body.appendChild(flash);
  requestAnimationFrame(() => { flash.style.opacity = '0'; });
  setTimeout(() => flash.remove(), 350);
}

function badgeTempoSep(totalItens, pontuacao, skus) {
  const t = estimarTempoSep(totalItens, pontuacao, skus);
  if (!t) return '';
  const min = _minutosEstimados(totalItens, pontuacao, skus);
  const cor = min <= 10 ? 'var(--green)' : min <= 20 ? 'var(--amber)' : 'var(--red)';
  const bg  = min <= 10 ? 'rgba(87,185,129,.1)' : min <= 20 ? 'rgba(224,168,62,.1)' : 'rgba(201,82,79,.1)';
  return `<span style="background:${bg};color:${cor};border-radius:20px;padding:2px 8px;font-size:11px;font-weight:700;white-space:nowrap">⏱ ${t}</span>`;
}

// Timer ao vivo: mostra tempo REAL de separação (exclui espera por repositor)
// - Para quando entra em aguardando_repositor (exibe badge pausado)
// - Subtrai tempo já acumulado de espera (tempo_aguardando_min)
// - Subtrai espera atual se aguardando_repositor_desde estiver preenchido
function badgeTimerAoVivo(iniciadoEm, totalItens, pontuacao, tempoAguardandoMin, aguardandoRepositorDesde, skus) {
  if (!iniciadoEm) return '';
  const inicio = new Date(iniciadoEm);
  if (isNaN(inicio)) return '';
  const agora = new Date();

  // Tempo total decorrido desde início
  const totalDecorMin = Math.floor((agora - inicio) / 60000);

  // Subtrai tempo acumulado de espera por repositores já resolvidos
  const jaAguardou = parseInt(tempoAguardandoMin) || 0;

  // Subtrai espera atual (se ainda aguardando repositor agora)
  let aguardandoAgoraMin = 0;
  const aguardandoDesde = aguardandoRepositorDesde && String(aguardandoRepositorDesde).trim();
  if (aguardandoDesde) {
    const dAguard = new Date(aguardandoDesde);
    if (!isNaN(dAguard)) {
      aguardandoAgoraMin = Math.floor((agora - dAguard) / 60000);
    }
  }

  // Se está aguardando repositor agora: mostra badge pausado
  if (aguardandoDesde && aguardandoAgoraMin >= 0) {
    const decorReal = Math.max(0, totalDecorMin - jaAguardou - aguardandoAgoraMin);
    const decorTxt  = decorReal < 60 ? `${decorReal}min` : `${Math.floor(decorReal/60)}h${decorReal%60>0?decorReal%60+'m':''}`;
    return `<span style="background:rgba(224,168,62,.12);color:var(--amber);border-radius:20px;padding:2px 8px;font-size:11px;font-weight:700;white-space:nowrap">⏸ ${decorTxt} (aguard. rep.)</span>`;
  }

  // Tempo real de separação (sem espera)
  const decorMin = Math.max(0, totalDecorMin - jaAguardou);
  const estimMin = _minutosEstimados(totalItens, pontuacao, skus);
  const atrasado = decorMin > estimMin;
  const decorTxt = decorMin < 60 ? `${decorMin}min` : `${Math.floor(decorMin/60)}h${decorMin%60>0?decorMin%60+'m':''}`;
  const estimTxt = estimMin < 60 ? `${estimMin}min` : `${Math.floor(estimMin/60)}h${estimMin%60>0?estimMin%60+'m':''}`;
  if (atrasado) {
    return `<span style="background:rgba(201,82,79,.1);color:var(--red);border-radius:20px;padding:2px 8px;font-size:11px;font-weight:700;white-space:nowrap">${decorTxt} +${decorMin-estimMin}min</span>`;
  }
  return `<span style="background:rgba(79,70,229,.1);color:var(--accent);border-radius:20px;padding:2px 8px;font-size:11px;font-weight:700;white-space:nowrap">⏱ ${decorTxt} / ${estimTxt} est.</span>`;
}
let separadorAtual   = null;
let pedidoAtualId    = null;
let pedidoAtualNum   = null;
let itensAtuais      = [];
let todosSeparadores = [];
let pedidosImportar  = [];
let caixaJaVinculada = false;
let historicoImportacoes = JSON.parse(localStorage.getItem('historico_importacoes') || '[]');
let isMobile = () => window.innerWidth <= 768;
let _turnoFiltro = '';

function hojeLocal() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
}
const hoje = hojeLocal();
// Dia operacional (data do turno): a Noite vai de 22:00 a 06:48 e conta como o dia em que ENTROU,
// então antes das 06:48 o "dia de hoje" ainda é o de ontem. Mesma regra de lib/helpers.js (diaOperacional).
function hojeOperacional() {
  const d = new Date(Date.now() - (6 * 60 + 48) * 60000);
  return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
}

function labelSubtipoRepositor(v) {
  if (v === 'busca') return 'REPOSITOR BUSCA';
  if (v === 'abastecimento') return 'REPOSITOR ABASTECIMENTO';
  return 'REPOSITOR';
}
function modoRepositorAtual() {
  return usuarioAtual?.subtipo_repositor || 'geral';
}
function toggleSubtipoRepositor() {
  const perf = document.getElementById('usr-perfil');
  const wrap = document.getElementById('usr-subtipo-wrap');
  if (!perf || !wrap) return;
  wrap.style.display = perf.value === 'repositor' ? 'block' : 'none';
}

/* ══════════════════════════════════════════
   ABAS MOBILE/COLETOR — helpers compartilhados
   Extraídos na V2 da evolução do WMS: separador/checkout/embalagem/repositor
   tinham cada um sua própria cópia (~10-15 linhas quase idênticas) da lógica
   de "ativar shell mobile" e "trocar de aba". Duas famílias de troca de aba
   coexistem de propósito (uma alterna classes .ativa/.ativo, a outra alterna
   style.display) — são padrões de DOM genuinamente diferentes entre as telas,
   então NÃO foram forçadas pra um helper só (ver comentário em cada chamada).
══════════════════════════════════════════ */
function _wmsAtivarShellMobile(rootId, tabbarId, bodyClass) {
  document.body.classList.add(bodyClass);
  const root = document.getElementById(rootId);
  if (root) root.style.display = 'flex';
  const bar = document.getElementById(tabbarId);
  if (bar) bar.style.display = 'flex';
}

// Família "classe" — usada pelas abas mobile de Checkout/Separador/Repositor:
// a página ganha/perde a classe .ativa, o botão ganha/perde .ativo.
function _wmsAlternarAbaClasse(tabs, tab, pagePrefix, btnPrefix, onChange) {
  tabs.forEach(t => {
    const page = document.getElementById(pagePrefix + t);
    const btn  = document.getElementById(btnPrefix + t);
    if (page) page.classList.toggle('ativa', t === tab);
    if (btn)  btn.classList.toggle('ativo', t === tab);
  });
  if (onChange) onChange(tab);
}

// Família "display" — usada pelas abas de mesa (Desk) de todo mundo e pela
// aba mobile de Embalagem: a página alterna style.display '' / 'none', o
// botão ganha/perde .ativo.
function _wmsAlternarAbaDisplay(tabs, tab, pagePrefix, btnPrefix, onChange) {
  tabs.forEach(t => {
    const el  = document.getElementById(pagePrefix + t);
    const btn = document.getElementById(btnPrefix + t);
    if (el)  el.style.display = t === tab ? '' : 'none';
    if (btn) btn.classList.toggle('ativo', t === tab);
  });
  if (onChange) onChange(tab);
}

function toast(msg, tipo='info') {
  const el = document.createElement('div');
  el.className = `toast ${tipo}`;
  el.textContent = msg;
  const root = document.getElementById('toast-root');
  if (root) root.appendChild(el);
  setTimeout(() => el.remove(), 3500);
}

function fmtData(iso){if(!iso)return'';const[y,m,d]=iso.split('-');return d+'/'+m+'/'+y;}

// Escapa texto vindo do usuário antes de entrar em innerHTML (diário de bordo, etc.)
function escHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

async function apiFetch(path, opts={}) {
  try {
    const res = await fetch(`${API}${path}`, { credentials:'include', ...opts });
    if (!res.ok) { const e = await res.json().catch(()=>({erro:'Erro'})); toast(e.erro||'Erro na requisição','erro'); return null; }
    return await res.json();
  } catch(e) { toast('Erro ao conectar com o servidor','erro'); return null; }
}

function formatarData(iso) {
  if (!iso) return '-';
  const p = iso.split('-');
  if (p.length === 3) return `${p[2]}/${p[1]}/${p[0]}`;
  return iso;
}

// ── Modal confirmação genérico — mesmo design do "Sair do sistema" ───────────
// Uso: wmsConfirm({ icone, titulo, sub, btnOk, btnOkClass }, onYes, onNo)
//      wmsConfirm("mensagem simples", onYes)   ← compatibilidade legado
let _wmsConfirmCb = null;
let _wmsConfirmCancelCb = null;

function wmsConfirm(opts, onYes, onNo) {
  _wmsConfirmCb       = onYes || null;
  _wmsConfirmCancelCb = onNo  || null;

  if (typeof opts === 'string') opts = { titulo: opts };

  const icone  = opts.icone      || '❓';
  const titulo = opts.titulo     || 'Confirmar ação?';
  const sub    = opts.sub        || '';
  const btnOk  = opts.btnOk      || 'Confirmar';
  const btnCls = opts.btnOkClass || 'btn-primary';

  const s = (id, val) => { const e = document.getElementById(id); if (e) e.textContent = val; };
  s('modal-confirm-icon',   icone);
  s('modal-confirm-titulo', titulo);
  s('modal-confirm-sub',    sub);

  const btnEl = document.getElementById('modal-confirm-btn-ok');
  if (btnEl) {
    btnEl.textContent = btnOk;
    btnEl.className = `btn ${btnCls}`;
    btnEl.style.cssText = 'flex:1;padding:13px;font-size:14px;font-weight:700';
  }

  document.getElementById('modal-confirm').style.display = 'flex';
}

function _confirmarWms() {
  document.getElementById('modal-confirm').style.display = 'none';
  if (_wmsConfirmCb) { const cb = _wmsConfirmCb; _wmsConfirmCb = null; _wmsConfirmCancelCb = null; cb(); }
}
function _cancelarWms() {
  document.getElementById('modal-confirm').style.display = 'none';
  _wmsConfirmCb = null;
  if (_wmsConfirmCancelCb) { const cb = _wmsConfirmCancelCb; _wmsConfirmCancelCb = null; cb(); }
}

// ── Modal prompt genérico — mesmo design do modal-confirm ────────────────────
// Uso: wmsPrompt({ titulo, sub, valor, placeholder }, valorDigitado => {...})
let _wmsPromptCb = null;

function wmsPrompt(opts, onOk) {
  _wmsPromptCb = onOk || null;
  if (typeof opts === 'string') opts = { titulo: opts };

  const s = (id, val) => { const e = document.getElementById(id); if (e) e.textContent = val; };
  s('modal-prompt-titulo', opts.titulo || 'Informe um valor');
  s('modal-prompt-sub',    opts.sub    || '');

  const input = document.getElementById('modal-prompt-input');
  input.value = opts.valor || '';
  input.placeholder = opts.placeholder || '';

  document.getElementById('modal-prompt').style.display = 'flex';
  setTimeout(() => input.focus(), 50);
}
function _confirmarWmsPrompt() {
  const valor = document.getElementById('modal-prompt-input').value;
  document.getElementById('modal-prompt').style.display = 'none';
  if (_wmsPromptCb) { const cb = _wmsPromptCb; _wmsPromptCb = null; cb(valor); }
}
function _cancelarWmsPrompt() {
  document.getElementById('modal-prompt').style.display = 'none';
  _wmsPromptCb = null;
}

// ── Modal alerta genérico — mesmo design do modal-confirm, 1 botão ───────────
// Uso: wmsAlert({ icone, titulo, sub }, onOk)
let _wmsAlertCb = null;

function wmsAlert(opts, onOk) {
  _wmsAlertCb = onOk || null;
  if (typeof opts === 'string') opts = { titulo: opts };

  const s = (id, val) => { const e = document.getElementById(id); if (e) e.textContent = val; };
  s('modal-alert-icon',   opts.icone  || '✅');
  s('modal-alert-titulo', opts.titulo || 'Aviso');
  s('modal-alert-sub',    opts.sub    || '');

  document.getElementById('modal-alert').style.display = 'flex';
}
function _fecharWmsAlert() {
  document.getElementById('modal-alert').style.display = 'none';
  if (_wmsAlertCb) { const cb = _wmsAlertCb; _wmsAlertCb = null; cb(); }
}

// ── Formatação de data DD/MM/AA (ano com 2 dígitos) ──────────────────────────
function fmtDataDDMMAA(iso) {
  if (!iso) return '';
  const [y,m,d] = iso.split('-');
  return `${d}/${m}/${y.slice(2)}`;
}
function parseDDMMAAparaISO(str) {
  const m = String(str||'').trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/);
  if (!m) return null;
  const [, d, mo, yRaw] = m;
  const y = yRaw.length === 2 ? `20${yRaw}` : yRaw;
  return `${y}-${mo.padStart(2,'0')}-${d.padStart(2,'0')}`;
}

// ── Protocolo ─────────────────────────────────────────────────────────────────
let _protocoloRows = [];
let _protocoloRowsHist = [];
let _protocoloTabAtiva = 'aguardando';

function mudarProtoTab(tab) {
  _protocoloTabAtiva = tab;
  ['aguardando','protocolados'].forEach(t => {
    const btn = document.getElementById(`proto-tab-btn-${t}`);
    const pnl = document.getElementById(`proto-tab-${t}`);
    const active = t === tab;
    if (btn) {
      btn.style.color        = active ? 'var(--accent)' : 'var(--text3)';
      btn.style.borderBottom = active ? '2px solid var(--accent)' : '2px solid transparent';
    }
    if (pnl) pnl.style.display = active ? '' : 'none';
  });
}

function _renderProtoKpis(pedList, pedListH) {
  const wrap = document.getElementById('proto-kpi-cards');
  if (!wrap) return;
  const itensPend  = pedList.reduce((s, p) => s + p.itens.length, 0);
  const itensProto = pedListH.reduce((s, p) => s + p.itens.length, 0);
  const totalItens = itensPend + itensProto;
  // Pedido parcialmente fechado (1 item protocolado, outro ainda aguardando)
  // aparece nas duas listas — conta pedidos únicos, não soma os tamanhos das
  // duas listas (senão esse pedido entra em dobro no "Total período").
  const chavesUnicas = new Set([
    ...pedList.map(p => p.pedido_id || p.numero_pedido),
    ...pedListH.map(p => p.pedido_id || p.numero_pedido),
  ]);
  const totalPeds  = chavesUnicas.size;

  // Breakdowns por tipo de entrega no aguardando
  const tipos = {};
  pedList.forEach(ped => {
    const t = (ped.transportadora || '').toUpperCase();
    const tipo = /DRIVE|RETIRADA/i.test(t) ? 'Drive Thru'
               : /PRIME/i.test(t)           ? '⭐ Prime'
               : /SEDEX/i.test(t)           ? 'SEDEX'
               : /^PAC/i.test(t)            ? 'PAC'
               : /MOTOBOY|MOTO/i.test(t)    ? 'Motoboy'
               : 'Outros';
    tipos[tipo] = (tipos[tipo] || 0) + 1;
  });
  const tiposKpis = Object.entries(tipos).map(([k,v]) => `<div class="pipeline-card-kpi"><div class="pipeline-card-kpi-lbl">${k}</div><div class="pipeline-card-kpi-val">${v} ped.</div></div>`).join('');

  const cards = [
    { label:'Aguardando', cor:'var(--indigo)',
      main: itensPend,
      sub: `${pedList.length} pedido${pedList.length!==1?'s':''}`,
      kpis: tiposKpis || `<div class="pipeline-card-kpi"><div class="pipeline-card-kpi-lbl">Nenhum aguardando</div></div>` },
    { label:'Protocolados', cor:'var(--green)',
      main: itensProto,
      sub: `${pedListH.length} pedido${pedListH.length!==1?'s':''}`,
      kpis: [
        { lbl:'Total itens',   val: itensProto },
        { lbl:'Total pedidos', val: pedListH.length },
      ]},
    { label:'Total período', cor:'var(--accent)',
      main: totalItens,
      sub: `${totalPeds} pedido${totalPeds!==1?'s':''}`,
      kpis: [
        { lbl:'Aguardando', val: itensPend  },
        { lbl:'Resolvidos', val: itensProto },
        { lbl:'Trocas aceitas', val: [...pedList, ...pedListH].reduce((s, p) => s + p.itens.filter(i => i.troca_status === 'aceitou').length, 0) },
      ]},
  ];

  wrap.innerHTML = cards.map((c, i) => {
    const kpisHtml = i === 0
      ? `<div class="pipeline-card-kpis">${c.kpis}</div>`
      : `<div class="pipeline-card-kpis">${c.kpis.map(k=>`<div class="pipeline-card-kpi"><div class="pipeline-card-kpi-lbl">${k.lbl}</div><div class="pipeline-card-kpi-val">${k.val}</div></div>`).join('')}</div>`;
    return `
    <div class="pipeline-card" style="border-top:3px solid ${c.cor}">
      <div class="pipeline-card-top">
        <div class="pipeline-card-hd">
          <span class="pipeline-card-dot" style="background:${c.cor}"></span>
          <span class="pipeline-card-label">${c.label}</span>
        </div>
        <div class="pipeline-card-value">${c.main}</div>
        <div class="pipeline-card-sub">${c.sub}</div>
      </div>
      ${kpisHtml}
    </div>`;
  }).join('');
}

// Badge colorido por tipo de entrega (reutilizado no protocolo)
function _transpBadgeProto(transp) {
  const t = (transp||'').trim();
  if (!t || t === '—') return '';
  if (/DRIVE|RETIRADA/i.test(t))  return `<span style="background:rgba(201,82,79,.15);color:var(--red);border:1.5px solid rgba(201,82,79,.35);font-size:11px;font-weight:800;padding:2px 8px;border-radius:20px;white-space:nowrap">Drive Thru</span>`;
  if (/PRIME/i.test(t))           return `<span style="background:rgba(224,168,62,.15);color:var(--amber);border:1.5px solid rgba(224,168,62,.35);font-size:11px;font-weight:800;padding:2px 8px;border-radius:20px;white-space:nowrap"><i class="ti ti-star-filled" aria-hidden="true"></i> Prime</span>`;
  if (/SEDEX/i.test(t))           return `<span style="background:rgba(79,70,229,.15);color:#818CF8;border:1.5px solid rgba(79,70,229,.35);font-size:11px;font-weight:800;padding:2px 8px;border-radius:20px;white-space:nowrap">${t}</span>`;
  if (/^PAC/i.test(t))            return `<span style="background:rgba(87,185,129,.15);color:#4ADE80;border:1.5px solid rgba(87,185,129,.35);font-size:11px;font-weight:800;padding:2px 8px;border-radius:20px;white-space:nowrap">${t}</span>`;
  if (/MOTOBOY|MOTO/i.test(t))    return `<span style="background:rgba(139,92,246,.15);color:#C4B5FD;border:1.5px solid rgba(139,92,246,.35);font-size:11px;font-weight:800;padding:2px 8px;border-radius:20px;white-space:nowrap">${t}</span>`;
  return `<span style="background:var(--surface2);color:var(--text2);border:1px solid var(--border);font-size:11px;font-weight:700;padding:2px 8px;border-radius:20px;white-space:nowrap">${t}</span>`;
}

// Atualiza só o badge do menu — chamado via socket quando um item entra/sai
// de 'protocolo' em qualquer lugar do app, sem precisar abrir a página pra
// saber que tem trabalho esperando (antes só atualizava ao visitar a tela).
async function atualizarBadgeProtocolo() {
  try {
    const rows = await apiFetch(`/protocolo`);
    if (!rows) return;
    const pedidosUnicos = new Set(rows.map(r => r.pedido_id || `manual-${r.id}`));
    const badge = document.getElementById('menu-badge-proto');
    if (badge) { badge.textContent = pedidosUnicos.size; badge.style.display = pedidosUnicos.size ? '' : 'none'; }
  } catch(e) {}
}

async function carregarProtocolo() {
  const ini = document.getElementById('proto-filtro-ini')?.value || '';
  const fim = document.getElementById('proto-filtro-fim')?.value || '';
  const p = new URLSearchParams();
  if (ini) p.set('data_ini', ini);
  if (fim) p.set('data_fim', fim);
  const q = p.toString() ? '?' + p.toString() : '';

  const rows = await apiFetch(`/protocolo${q}`);
  _protocoloRows = rows || [];
  const el    = document.getElementById('proto-lista');
  const badge = document.getElementById('menu-badge-proto');

  // ── Badge do menu ──────────────────────────────────────────────────────────
  const pedMap = {};
  (_protocoloRows).forEach(r => {
    // Entrada Manual tem pedido_id=0 em todas as linhas — se agrupasse por
    // pedido_id, itens sem nenhuma relação entre si cairiam juntos no mesmo
    // "pedido" fantasma. Cada um vira grupo próprio (chave por id do aviso).
    const key = r.pedido_id || `manual-${r.id}`;
    if (!pedMap[key]) pedMap[key] = {
      pedido_id: r.pedido_id, numero_pedido: r.numero_pedido || r.pedido_id,
      cliente: r.cliente || '—', transportadora: r.transportadora || '—', itens: []
    };
    pedMap[key].itens.push(r);
  });
  const pedList = Object.values(pedMap);
  if (badge) { badge.style.display = pedList.length ? '' : 'none'; badge.textContent = pedList.length; }
  const tabBdgAg = document.getElementById('proto-tab-badge-aguardando');
  if (tabBdgAg) tabBdgAg.textContent = pedList.length;
  if (!el) return;

  // ── Tabela unificada de aguardando protocolo ───────────────────────────────
  if (!pedList.length) {
    el.innerHTML = `
      <div style="text-align:center;padding:60px 20px">
        
        <div style="font-size:15px;font-weight:600;color:var(--text2)">Nenhum item aguardando protocolo</div>
      </div>`;
  } else {
    // Achata todos os itens em uma lista plana com dados do pedido
    const todosItens = pedList.flatMap(ped =>
      ped.itens.map(r => ({ ...r, _ped: ped }))
    );
    el.innerHTML = `
      <div style="background:var(--surface);border-radius:16px;overflow:hidden;border:1.5px solid var(--border);box-shadow:0 2px 12px rgba(0,0,0,.07);margin-bottom:20px">
        <!-- Cabeçalho da seção -->
        <div style="background:var(--surface2);border-bottom:1px solid var(--border);border-top:3px solid var(--indigo);padding:14px 18px;display:flex;align-items:center;justify-content:space-between">
          <div style="display:flex;align-items:center;gap:8px">
            <span style="width:8px;height:8px;border-radius:50%;background:var(--indigo);flex-shrink:0;display:inline-block"></span>
            <span style="color:var(--text);font-weight:800;font-size:14px;letter-spacing:.3px">Aguardando Protocolo</span>
          </div>
          <span style="background:rgba(139,92,246,.1);color:var(--indigo);padding:4px 14px;border-radius:20px;font-size:12px;font-weight:800">${todosItens.length} ${todosItens.length===1?'item':'itens'} · ${pedList.length} pedido${pedList.length!==1?'s':''}</span>
        </div>
        <!-- Tabela de itens -->
        <div style="overflow-x:auto">
          <table style="width:100%;border-collapse:collapse;font-size:12px">
            <thead>
              <tr style="background:var(--surface2);border-bottom:2px solid var(--border)">
                <th style="padding:10px 12px;text-align:left;font-size:11px;font-weight:800;color:var(--text3);text-transform:uppercase;letter-spacing:.6px;white-space:nowrap">Data</th>
                <th style="padding:10px 12px;text-align:left;font-size:11px;font-weight:800;color:var(--text3);text-transform:uppercase;letter-spacing:.6px;white-space:nowrap">Nº Pedido</th>
                <th style="padding:10px 12px;text-align:left;font-size:11px;font-weight:800;color:var(--text3);text-transform:uppercase;letter-spacing:.6px">Entrega</th>
                <th style="padding:10px 12px;text-align:left;font-size:11px;font-weight:800;color:var(--text3);text-transform:uppercase;letter-spacing:.6px">Código</th>
                <th style="padding:10px 12px;text-align:left;font-size:11px;font-weight:800;color:var(--text3);text-transform:uppercase;letter-spacing:.6px">Descrição</th>
                <th style="padding:10px 12px;text-align:center;font-size:11px;font-weight:800;color:var(--text3);text-transform:uppercase;letter-spacing:.6px">Qtd</th>
                <th style="padding:10px 12px;text-align:left;font-size:11px;font-weight:800;color:var(--text3);text-transform:uppercase;letter-spacing:.6px">Separador</th>
                <th style="padding:10px 12px;text-align:center;font-size:11px;font-weight:800;color:var(--text3);text-transform:uppercase;letter-spacing:.6px">Aviso</th>
                ${usuarioAtual?.perfil==='supervisor' ? `<th style="padding:10px 12px;text-align:center;font-size:11px;font-weight:800;color:var(--text3);text-transform:uppercase;letter-spacing:.6px">Ação</th>` : ''}
              </tr>
            </thead>
            <tbody>
              ${todosItens.map((r, i) => {
                const dataFmt = (r.data_aviso||'').split('-').reverse().join('/') || '—';
                const transp  = _transpBadgeProto(r._ped.transportadora);
                return `<tr style="border-bottom:1px solid var(--border)" onmouseover="this.style.background='var(--surface2)'" onmouseout="this.style.background=''">
                  <td style="padding:9px 12px;color:var(--text3);font-size:11px;white-space:nowrap">${dataFmt}</td>
                  <td style="padding:9px 12px;white-space:nowrap">
                    <span style="font-family:'Space Mono',monospace;font-weight:800;font-size:13px;color:var(--indigo)">#${r._ped.numero_pedido}</span>
                    ${r._ped.cliente && r._ped.cliente !== '—' ? `<div style="font-size:11px;color:var(--text3);margin-top:1px">${r._ped.cliente}</div>` : ''}
                  </td>
                  <td style="padding:9px 12px">${transp}</td>
                  <td style="padding:9px 12px;font-family:'Space Mono',monospace;font-weight:700;color:var(--red);font-size:12px;white-space:nowrap">${r.codigo||'—'}</td>
                  <td style="padding:9px 12px;font-weight:600;color:var(--text);max-width:220px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis" title="${r.descricao||''}">${r.descricao||'—'}${seloTroca(r)}</td>
                  <td style="padding:9px 12px;text-align:center">
                    <span style="background:rgba(224,168,62,.15);color:var(--amber);border-radius:8px;padding:3px 10px;font-weight:900;font-size:14px">${r.quantidade||0}</span>
                  </td>
                  <td style="padding:9px 12px;color:var(--text2);font-size:11px;white-space:nowrap">${r.separador_nome||'—'}</td>
                  <td style="padding:9px 12px;text-align:center;white-space:nowrap">
                    <span style="font-family:'Space Mono',monospace;font-size:11px;color:var(--text3)">${r.hora_aviso||'—'}</span>
                  </td>
                  ${usuarioAtual?.perfil==='supervisor' ? `
                  <td style="padding:6px 12px;text-align:center;white-space:nowrap">
                    ${btnSubstituto(r.codigo, r.quantidade, r.id)}
                    <button onclick="encerrarItemProtocolo(${r.id},this)" id="proto-btn-${r.id}"
                      style="padding:5px 12px;background:var(--indigo);color:#fff;border:none;border-radius:8px;font-size:11px;font-weight:700;cursor:pointer;white-space:nowrap">
                      <i class="ti ti-check" aria-hidden="true"></i> Encerrar
                    </button>
                  </td>` : ''}
                </tr>`;
              }).join('')}
            </tbody>
          </table>
        </div>
        <!-- Botão encerrar todos (supervisor) -->
        ${usuarioAtual?.perfil==='supervisor' ? `
        <div style="padding:14px 16px;border-top:1px solid var(--border);display:flex;gap:10px;flex-wrap:wrap">
          ${pedList.filter(ped => ped.pedido_id).map(ped => `
            <button onclick="encerrarProtocoloPedido(${ped.pedido_id},'${ped.numero_pedido}',this)" id="proto-enc-${ped.numero_pedido}"
              style="padding:9px 16px;background:var(--indigo);color:#fff;border:none;border-radius:10px;font-size:12px;font-weight:800;cursor:pointer;white-space:nowrap">
              Encerrar Pedido #${ped.numero_pedido} (${ped.itens.length} ${ped.itens.length===1?'item':'itens'})
            </button>`).join('')}
        </div>` : ''}
      </div>`;
  }

  // ── Histórico (protocolados) — tabela unificada ────────────────────────────
  const elHist  = document.getElementById('proto-historico');
  const rowsH   = await apiFetch(`/protocolo/historico${q}`) || [];
  _protocoloRowsHist = rowsH;

  const pedMapH = {};
  rowsH.forEach(r => {
    const key = r.pedido_id || `manual-${r.id}`;
    if (!pedMapH[key]) pedMapH[key] = {
      pedido_id: r.pedido_id, numero_pedido: r.numero_pedido || r.pedido_id,
      cliente: r.cliente || '—', transportadora: r.transportadora || '—', itens: []
    };
    pedMapH[key].itens.push(r);
  });
  const pedListH = Object.values(pedMapH);
  const tabBdgPr = document.getElementById('proto-tab-badge-protocolados');
  if (tabBdgPr) tabBdgPr.textContent = pedListH.length;
  _renderProtoKpis(pedList, pedListH);

  if (elHist) {
    if (!pedListH.length) {
      elHist.innerHTML = '<div style="text-align:center;color:var(--text3);padding:32px;font-size:13px">Nenhum pedido protocolado no período</div>';
    } else {
      const todosH = pedListH.flatMap(ped => ped.itens.map(r => ({...r, _ped: ped})));
      elHist.innerHTML = `
        <div style="background:var(--surface);border-radius:16px;overflow:hidden;border:1.5px solid rgba(87,185,129,.3);box-shadow:0 1px 6px rgba(0,0,0,.04)">
          <div style="background:var(--surface2);border-bottom:1px solid var(--border);border-top:3px solid var(--green);padding:12px 18px;display:flex;align-items:center;justify-content:space-between">
            <div style="display:flex;align-items:center;gap:8px">
              <span style="width:8px;height:8px;border-radius:50%;background:var(--green);flex-shrink:0;display:inline-block"></span>
              <span style="color:var(--text);font-weight:800;font-size:14px;letter-spacing:.3px">Protocolados</span>
            </div>
            <span style="background:rgba(87,185,129,.1);color:var(--green);padding:3px 12px;border-radius:20px;font-size:11px;font-weight:800">${todosH.length} itens · ${pedListH.length} pedidos</span>
          </div>
          <div style="overflow-x:auto">
            <table style="width:100%;border-collapse:collapse;font-size:12px">
              <thead>
                <tr style="background:var(--surface2);border-bottom:2px solid var(--border)">
                  <th style="padding:9px 12px;text-align:left;font-size:11px;font-weight:800;color:var(--text3);text-transform:uppercase;letter-spacing:.6px;white-space:nowrap">Data</th>
                  <th style="padding:9px 12px;text-align:left;font-size:11px;font-weight:800;color:var(--text3);text-transform:uppercase;letter-spacing:.6px;white-space:nowrap">Nº Pedido</th>
                  <th style="padding:9px 12px;text-align:left;font-size:11px;font-weight:800;color:var(--text3);text-transform:uppercase;letter-spacing:.6px">Entrega</th>
                  <th style="padding:9px 12px;text-align:left;font-size:11px;font-weight:800;color:var(--text3);text-transform:uppercase;letter-spacing:.6px">Código</th>
                  <th style="padding:9px 12px;text-align:left;font-size:11px;font-weight:800;color:var(--text3);text-transform:uppercase;letter-spacing:.6px">Descrição</th>
                  <th style="padding:9px 12px;text-align:center;font-size:11px;font-weight:800;color:var(--text3);text-transform:uppercase;letter-spacing:.6px">Qtd</th>
                  <th style="padding:9px 12px;text-align:left;font-size:11px;font-weight:800;color:var(--text3);text-transform:uppercase;letter-spacing:.6px">Separador</th>
                  <th style="padding:9px 12px;text-align:left;font-size:11px;font-weight:800;color:var(--text3);text-transform:uppercase;letter-spacing:.6px">Encerrado por</th>
                </tr>
              </thead>
              <tbody>
                ${todosH.map(r => {
                  // Data de fechamento (quando existir) é mais útil aqui que a
                  // data de abertura do aviso — é isso que a aba "Protocolados"
                  // representa.
                  const dataFmt = (r.data_fechamento || r.data_aviso || '').split('-').reverse().join('/') || '—';
                  const transp  = _transpBadgeProto(r._ped.transportadora);
                  // "Encerrado por" pode ser o supervisor (fluxo normal, botão
                  // Encerrar) ou o repositor que fez a busca final — distingue
                  // pra quem for auditar não confundir os dois.
                  let _hist = [];
                  try { _hist = Array.isArray(r.historico) ? r.historico : (r.historico ? JSON.parse(r.historico) : []); } catch{}
                  const _viaBuscaFinal = _hist.some(h => h.acao === 'protocolado_busca_final');
                  const _origemTag = _viaBuscaFinal
                    ? `<span style="font-size:11px;font-weight:800;color:#dc2626;background:rgba(220,38,38,.1);padding:1px 6px;border-radius:10px;margin-left:5px;white-space:nowrap">busca final</span>`
                    : `<span style="font-size:11px;font-weight:800;color:var(--indigo);background:rgba(139,92,246,.1);padding:1px 6px;border-radius:10px;margin-left:5px;white-space:nowrap">supervisor</span>`;
                  return `<tr style="border-bottom:1px solid var(--border)" onmouseover="this.style.background='var(--surface2)'" onmouseout="this.style.background=''">
                    <td style="padding:8px 12px;color:var(--text3);font-size:11px;white-space:nowrap">${dataFmt}</td>
                    <td style="padding:8px 12px;white-space:nowrap">
                      <span style="font-family:'Space Mono',monospace;font-weight:800;font-size:12px;color:var(--green)">#${r._ped.numero_pedido}</span>
                      ${r._ped.cliente && r._ped.cliente !== '—' ? `<div style="font-size:11px;color:var(--text3)">${r._ped.cliente}</div>` : ''}
                    </td>
                    <td style="padding:8px 12px">${transp}</td>
                    <td style="padding:8px 12px;font-family:'Space Mono',monospace;font-weight:700;color:var(--red);font-size:12px">${r.codigo||'—'}</td>
                    <td style="padding:8px 12px;font-weight:600;color:var(--text);max-width:200px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis" title="${r.descricao||''}">${r.descricao||'—'}${seloTroca(r)}${usuarioAtual?.perfil==='supervisor' ? btnSubstituto(r.codigo, r.quantidade, r.id) : ''}</td>
                    <td style="padding:8px 12px;text-align:center">
                      <span style="background:rgba(87,185,129,.15);color:var(--green);border-radius:8px;padding:2px 10px;font-weight:800;font-size:13px">${r.quantidade||0}</span>
                    </td>
                    <td style="padding:8px 12px;color:var(--text2);font-size:11px;white-space:nowrap">${r.separador_nome||'—'}</td>
                    <td style="padding:8px 12px;color:var(--green);font-weight:700;font-size:11px;white-space:nowrap">${r.quem_guardou||'—'}${_origemTag}</td>
                  </tr>`;
                }).join('')}
              </tbody>
            </table>
          </div>
        </div>`;
    }
  }
}

// Encerra um único item de protocolo
async function encerrarItemProtocolo(id, btn) {
  if (btn?.disabled) return;
  const orig = btn?.innerHTML;
  if (btn) { btn.disabled = true; btn.innerHTML = '<i class="ti ti-loader-2" aria-hidden="true"></i>'; }
  try {
    // apiFetch já mostra o toast de erro sozinho (status != 2xx vira null) —
    // só precisa diferenciar sucesso (resposta não-nula) de falha aqui.
    const r = await apiFetch(`/protocolo/${id}/encerrar`, { method:'PUT' });
    if (r) {
      // Remove a linha da tabela imediatamente
      const row = btn?.closest('tr');
      if (row) { row.style.opacity='0'; row.style.transition='opacity .3s'; setTimeout(()=>{ row.remove(); carregarProtocolo(); }, 300); }
      else carregarProtocolo();
    } else {
      if (btn) { btn.disabled=false; btn.innerHTML=orig; }
    }
  } catch(e) { if (btn) { btn.disabled=false; btn.innerHTML=orig; } toast('Erro','erro'); }
}

async function encerrarProtocoloPedido(pedido_id, numero_pedido, btn) {
  if (btn?.disabled) return;
  wmsConfirm(`Encerrar protocolo do pedido #${numero_pedido}?\nTodos os itens ainda em protocolo desse pedido serão marcados como protocolados.`, async () => {
    const orig = btn?.innerHTML;
    if (btn) { btn.disabled = true; btn.innerHTML = '<i class="ti ti-loader-2" aria-hidden="true"></i> Encerrando...'; }
    try {
      // Endpoint em lote: transacional de verdade (tudo ou nada) — não faz
      // mais uma chamada por item igual antes.
      const r = await apiFetch(`/protocolo/pedido/${pedido_id}/encerrar`, { method:'POST' });
      if (r?.erro) { toast(r.erro, 'erro'); if (btn) { btn.disabled=false; btn.innerHTML=orig; } return; }
      toast(r?.mensagem || `Pedido #${numero_pedido} encerrado!`, 'sucesso');
      carregarProtocolo();
    } catch(e) {
      if (btn) { btn.disabled=false; btn.innerHTML=orig; }
      toast('Erro ao encerrar protocolo', 'erro');
    }
  });
}

function exportarProtocolo() {
  // Exporta a aba que está na tela — antes sempre exportava "Aguardando"
  // mesmo com "Protocolados" aberta.
  const naAba = _protocoloTabAtiva === 'protocolados';
  const linhas = naAba ? _protocoloRowsHist : _protocoloRows;
  if (!linhas.length) { toast('Nenhum item para exportar','aviso'); return; }
  const header = naAba
    ? ['Código','Descrição','Pedido','Cliente','Separador','Data abertura','Data fechamento','Encerrado por','Endereço','Qtd','Troca','Substituto']
    : ['Código','Descrição','Pedido','Cliente','Separador','Data','Hora','Endereço','Qtd','Troca','Substituto'];
  const csvRows = [header, ...linhas.map(r => naAba ? [
    r.codigo||'', r.descricao||'', r.numero_pedido||r.pedido_id||'', r.cliente||'',
    r.separador_nome||'', fmtData(r.data_aviso), fmtData(r.data_fechamento), r.quem_guardou||'', r.endereco||'', r.quantidade||0, TROCA_ROTULO[r.troca_status]?.texto||'', r.troca_codigo||''
  ] : [
    r.codigo||'', r.descricao||'', r.numero_pedido||r.pedido_id||'', r.cliente||'',
    r.separador_nome||'', fmtData(r.data_aviso), r.hora_aviso||'', r.endereco||'', r.quantidade||0, TROCA_ROTULO[r.troca_status]?.texto||'', r.troca_codigo||''
  ])];
  const csv = csvRows.map(row => row.map(v => `"${String(v).replace(/"/g,'""')}"`).join(';')).join('\n');
  const blob = new Blob(['﻿'+csv], {type:'text/csv;charset=utf-8;'});
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const _hoje = new Date().toLocaleDateString('pt-BR',{timeZone:'America/Sao_Paulo'}).replace(/\//g,'-');
  a.href = url; a.download = `protocolo_${naAba?'protocolados':'aguardando'}_${_hoje}.csv`;
  a.click(); URL.revokeObjectURL(url);
}

// ══ ESTATÍSTICAS — MINHAS ESTATÍSTICAS (SEP / CK / EMB) ══════════════════════

function _fmtTempo(minutos) {
  if (!minutos || minutos < 0) return '—';
  const m = Math.round(minutos);
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60), rm = m % 60;
  return `${h}h ${rm.toString().padStart(2,'0')}min`;
}

async function _carregarEstatisticasPage(page) {
  const ini   = document.getElementById(`stats-${page}-ini`)?.value || '';
  const fim   = document.getElementById(`stats-${page}-fim`)?.value || '';
  const cards = document.getElementById(`stats-${page}-cards`);
  const lista = document.getElementById(`stats-${page}-lista`);
  if (!cards && !lista) return;
  if (lista) lista.innerHTML = '<div style="text-align:center;padding:48px;color:var(--text3);font-size:14px">Carregando...</div>';
  try {
    const params = new URLSearchParams();

    let url, iniField, fimField, skuField, itemField, dataField;

    if (page === 'sep') {
      // ── Separação: pedidos separados por este usuário ──────────────────────
      if (ini) params.set('data_ini', ini);
      if (fim) params.set('data_fim', fim);
      if (typeof separadorAtual !== 'undefined' && separadorAtual?.id)
        params.set('separador_id', separadorAtual.id);
      url = `${API}/pedidos?${params}`;
      iniField = 'iniciado_em'; fimField = 'concluido_em';
      skuField = 'itens'; itemField = 'total_itens'; dataField = 'data_pedido';

    } else if (page === 'ck') {
      // ── Checkout: pedidos confirmados por este operador ────────────────────
      if (ini) params.set('data_ini', ini);
      if (fim) params.set('data_fim', fim);
      params.set('status', 'concluido');
      if (typeof usuarioAtual !== 'undefined' && usuarioAtual?.nome)
        params.set('operador_nome', usuarioAtual.nome);
      url = `${API}/checkout?${params}`;
      iniField = '_ck_ini'; fimField = '_ck_fim';
      skuField = 'ped_itens'; itemField = 'ped_total_itens'; dataField = 'data_checkout';

    } else {
      // ── Embalagem: pedidos embalados por este colaborador ──────────────────
      if (ini) params.set('ini', ini);
      if (fim) params.set('fim', fim);
      params.set('status', 'embalado');
      if (typeof usuarioAtual !== 'undefined' && usuarioAtual?.nome)
        params.set('embalado_por', usuarioAtual.nome);
      url = `${API}/embalagem?${params}`;
      iniField = '_emb_ini'; fimField = '_emb_fim';
      skuField = 'itens'; itemField = 'total_itens'; dataField = 'data_pedido';
    }

    const res  = await fetch(url, { credentials: 'include' });
    const data = res.ok ? await res.json() : [];
    const pedidos = Array.isArray(data) ? data : (data.dados || []);

    // ── Normalizar campos de tempo por tipo de página ──────────────────────
    // Converte "HH:MM" ou "HH:MM:SS" + data para string ISO — nunca duplica os segundos
    const toISO = (base, hm) => {
      if (!base || !hm) return null;
      return hm.split(':').length >= 3 ? `${base}T${hm}` : `${base}T${hm}:00`;
    };
    pedidos.forEach(p => {
      if (page === 'ck') {
        const base = p.data_checkout || '';
        p._ck_ini = toISO(base, p.hora_criacao);
        p._ck_fim = toISO(base, p.hora_checkout);
      } else if (page === 'emb') {
        const base = p.data_pedido || '';
        p._emb_ini = toISO(base, p.embalagem_iniciado_em);
        p._emb_fim = toISO(base, p.embalado_em);
      }
    });

    // ── Calcular resumo usando campos dinâmicos ──────────────────────────────
    const tempos = pedidos
      .filter(p => p[iniField] && p[fimField])
      .map(p => (new Date(p[fimField]) - new Date(p[iniField])) / 60000)
      .filter(t => t > 0 && t < 1440); // ignora negativos e > 24h (dados ruins)
    const tempoMed   = tempos.length ? tempos.reduce((a, b) => a + b, 0) / tempos.length : 0;
    const totalSkus  = pedidos.reduce((s, p) => s + (parseInt(p[skuField])  || 0), 0);
    const totalItens = pedidos.reduce((s, p) => s + (parseInt(p[itemField]) || 0), 0);

    // ── Cards de resumo ──────────────────────────────────────────────────────
    if (cards) cards.innerHTML = `
      <div class="stat-card stat-card--accent">
        <div class="stat-card-hd">Pedidos</div>
        <div class="stat-card-value">${pedidos.length}</div>
        <div class="stat-card-label">no período</div>
      </div>
      <div class="stat-card stat-card--success">
        <div class="stat-card-hd">SKUs</div>
        <div class="stat-card-value">${totalSkus}</div>
        <div class="stat-card-label">tipos de produto</div>
      </div>
      <div class="stat-card stat-card--warning">
        <div class="stat-card-hd">Itens</div>
        <div class="stat-card-value">${totalItens}</div>
        <div class="stat-card-label">quantidade total</div>
      </div>
      <div class="stat-card stat-card--indigo">
        <div class="stat-card-hd">Tempo médio</div>
        <div class="stat-card-value" style="font-size:22px;line-height:1.2">${_fmtTempo(tempoMed)}</div>
        <div class="stat-card-label">por pedido</div>
      </div>
    `;

    if (!pedidos.length) {
      if (lista) lista.innerHTML = '<div style="text-align:center;color:var(--text3);padding:48px;font-size:14px">Nenhum pedido encontrado no período</div>';
      return;
    }

    // ── Tabela detalhada ─────────────────────────────────────────────────────
    const linhas = pedidos.map(p => {
      const dtIni  = p[iniField]  ? new Date(p[iniField])  : null;
      const dtFim  = p[fimField]  ? new Date(p[fimField])  : null;
      const diff   = (dtIni && dtFim) ? (dtFim - dtIni) / 60000 : null;
      const tempo  = (diff && diff > 0 && diff < 1440) ? _fmtTempo(diff) : '—';
      const hIni   = dtIni ? dtIni.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : '—';
      const hFim   = dtFim ? dtFim.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : '—';
      const dtStr  = (p[dataField] ? fmtData(p[dataField]) : null) || (dtIni ? dtIni.toLocaleDateString('pt-BR') : '—');
      const envio  = p.forma_envio || p.transportadora || '—';
      const skus   = parseInt(p[skuField])  || 0;
      const itens  = parseInt(p[itemField]) || 0;
      return `<tr>
        <td style="white-space:nowrap">${dtStr}</td>
        <td style="font-weight:700;font-family:'Space Mono',monospace;white-space:nowrap">${p.numero_pedido || '—'}</td>
        <td>${p.cliente || '—'}</td>
        <td><span style="background:var(--surface2);padding:2px 8px;border-radius:20px;font-size:11px;font-weight:700;white-space:nowrap">${envio}</span></td>
        <td style="text-align:center;font-weight:600">${skus}</td>
        <td style="text-align:center;font-weight:600">${itens}</td>
        <td style="text-align:center;font-family:'Space Mono',monospace;font-size:12px">${hIni}</td>
        <td style="text-align:center;font-family:'Space Mono',monospace;font-size:12px">${hFim}</td>
        <td style="text-align:center;font-weight:700;color:var(--accent);white-space:nowrap">${tempo}</td>
      </tr>`;
    }).join('');

    if (lista) lista.innerHTML = `
      <div class="card">
        <div class="card-hd">
          Detalhamento de pedidos
          <span style="font-size:12px;font-weight:600;color:var(--text3)">${pedidos.length} registro${pedidos.length !== 1 ? 's' : ''}</span>
        </div>
        <div class="tabela-wrap">
          <table>
            <thead>
              <tr>
                <th>DATA</th>
                <th>PEDIDO</th>
                <th>CLIENTE</th>
                <th>ENVIO</th>
                <th style="text-align:center">SKUs</th>
                <th style="text-align:center">ITENS</th>
                <th style="text-align:center">INÍCIO</th>
                <th style="text-align:center">FIM</th>
                <th style="text-align:center">TEMPO</th>
              </tr>
            </thead>
            <tbody>${linhas}</tbody>
          </table>
        </div>
      </div>
    `;
  } catch (e) {
    console.error('Erro estatísticas:', e);
    if (lista) lista.innerHTML = '<div style="text-align:center;color:var(--red);padding:32px;font-size:13px">Erro ao carregar estatísticas</div>';
  }
}

// ── Separador ────────────────────────────────────────────────────────────────
async function carregarEstatisticasSep() {
  const ini = document.getElementById('stats-sep-ini');
  const fim = document.getElementById('stats-sep-fim');
  if (ini && !ini.value) ini.value = hojeLocal();
  if (fim && !fim.value) fim.value = hojeLocal();
  await _carregarEstatisticasPage('sep');
}

// ── Checkout ─────────────────────────────────────────────────────────────────
async function carregarEstatisticasCk() {
  const ini = document.getElementById('stats-ck-ini');
  const fim = document.getElementById('stats-ck-fim');
  if (ini && !ini.value) ini.value = hojeLocal();
  if (fim && !fim.value) fim.value = hojeLocal();
  await _carregarEstatisticasPage('ck');
}

// ── Embalagem ────────────────────────────────────────────────────────────────
async function carregarEstatisticasEmb() {
  const ini = document.getElementById('stats-emb-ini');
  const fim = document.getElementById('stats-emb-fim');
  if (ini && !ini.value) ini.value = hojeLocal();
  if (fim && !fim.value) fim.value = hojeLocal();
  await _carregarEstatisticasPage('emb');
}

// ── Seletor multi-permissão (dropdown com checkboxes) ────────────────────────
function togglePermSel(box, e) {
  if (e) e.stopPropagation();
  const wrap = box.closest('.perm-sel-wrap');
  const drop = wrap.querySelector('.perm-sel-drop');
  const isOpen = drop.classList.contains('visivel');
  _fecharPermSels();
  if (!isOpen) { drop.classList.add('visivel'); box.classList.add('aberto'); }
}
function _fecharPermSels() {
  document.querySelectorAll('.perm-sel-drop.visivel').forEach(d => {
    d.classList.remove('visivel');
    const b = d.closest('.perm-sel-wrap')?.querySelector('.perm-sel-box');
    if (b) b.classList.remove('aberto');
  });
}
function togglePermOpt(el, e) {
  if (e) e.stopPropagation();
  const cb = el.querySelector('input[type=checkbox]');
  cb.checked = !cb.checked;
  el.classList.toggle('selecionado', cb.checked);
  _atualizarPermSelValor(el.closest('.perm-sel-wrap'));
}
function _atualizarPermSelValor(wrap) {
  if (!wrap) return;
  const nomes = Array.from(wrap.querySelectorAll('.perm-sel-opt.selecionado .perm-sel-nm')).map(s => s.textContent);
  const val = wrap.querySelector('.perm-sel-valor');
  if (val) { val.textContent = nomes.length ? nomes.join(', ') : 'Selecione os acessos'; val.style.color = nomes.length ? 'var(--text)' : ''; }
}
document.addEventListener('click', function(e) {
  if (!e.target.closest('.perm-sel-wrap')) _fecharPermSels();
});

/* ══════════════════════════════════════════
   ESCANEAR QR CODE — FUNÇÃO GENÉRICA
   Uso: escanearQr('id-do-input', minhaFuncao)
══════════════════════════════════════════ */
async function escanearQr(inputId, callbackFn) {
  if (!('BarcodeDetector' in window)) {
    toast('Seu navegador não suporta leitura de QR Code. Digite o número manualmente.', 'aviso');
    return;
  }

  const overlay = document.createElement('div');
  overlay.id = 'qr-scan-overlay';
  overlay.style.cssText = 'position:fixed;inset:0;z-index:9999;background:rgba(0,0,0,0.92);display:flex;flex-direction:column;align-items:center;justify-content:center;gap:16px;';
  overlay.innerHTML = `
    <div style="color:#fff;font-size:14px;font-weight:700;letter-spacing:1px">ESCANEIE O QR CODE</div>
    <div style="position:relative;width:280px;height:280px;border-radius:12px;overflow:hidden;border:3px solid var(--indigo)">
      <video id="qr-video" autoplay playsinline muted style="width:100%;height:100%;object-fit:cover"></video>
      <div style="position:absolute;inset:0;pointer-events:none">
        <div style="position:absolute;top:12px;left:12px;width:28px;height:28px;border-top:3px solid var(--indigo);border-left:3px solid var(--indigo);border-radius:3px 0 0 0"></div>
        <div style="position:absolute;top:12px;right:12px;width:28px;height:28px;border-top:3px solid var(--indigo);border-right:3px solid var(--indigo);border-radius:0 3px 0 0"></div>
        <div style="position:absolute;bottom:12px;left:12px;width:28px;height:28px;border-bottom:3px solid var(--indigo);border-left:3px solid var(--indigo);border-radius:0 0 0 3px"></div>
        <div style="position:absolute;bottom:12px;right:12px;width:28px;height:28px;border-bottom:3px solid var(--indigo);border-right:3px solid var(--indigo);border-radius:0 0 3px 0"></div>
        <div style="position:absolute;left:12px;right:12px;top:12px;height:2px;background:var(--indigo);opacity:0.8;animation:qrScanLine 1.8s linear infinite"></div>
      </div>
    </div>
    <div style="color:var(--text3);font-size:12px">Aponte para o QR Code</div>
    <button onclick="fecharQrScan()" style="background:var(--red);color:#fff;border:none;border-radius:8px;padding:12px 32px;font-size:14px;font-weight:700;cursor:pointer;letter-spacing:1px">✕ CANCELAR</button>
  `;

  if (!document.getElementById('qr-scan-style')) {
    const s = document.createElement('style');
    s.id = 'qr-scan-style';
    s.textContent = '@keyframes qrScanLine{0%{top:12px}50%{top:calc(100% - 14px)}100%{top:12px}}';
    document.head.appendChild(s);
  }

  document.body.appendChild(overlay);

  let stream = null;
  let animFrame = null;

  window._qrScanCleanup = () => {
    if (animFrame) cancelAnimationFrame(animFrame);
    if (stream) stream.getTracks().forEach(t => t.stop());
    const el = document.getElementById('qr-scan-overlay');
    if (el) el.remove();
    delete window._qrScanCleanup;
  };

  try {
    stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 720 } }
    });
    const video = document.getElementById('qr-video');
    video.srcObject = stream;
    await video.play();

    const detector = new BarcodeDetector({ formats: ['qr_code'] });

    const scanLoop = async () => {
      if (!document.getElementById('qr-scan-overlay')) return;
      try {
        const codes = await detector.detect(video);
        if (codes.length > 0) {
          const valor = codes[0].rawValue.trim();
          window._qrScanCleanup();
          const inp = document.getElementById(inputId);
          if (inp) inp.value = valor;
          if (navigator.vibrate) navigator.vibrate(80);
          if (callbackFn) callbackFn();
          return;
        }
      } catch(e) { /* frame falhou, tenta próximo */ }
      animFrame = requestAnimationFrame(scanLoop);
    };
    animFrame = requestAnimationFrame(scanLoop);

  } catch(e) {
    window._qrScanCleanup();
    toast('Não foi possível acessar a câmera. Verifique as permissões do navegador.', 'erro');
  }
}

function fecharQrScan() {
  if (window._qrScanCleanup) window._qrScanCleanup();
}

document.addEventListener('DOMContentLoaded', () => {
  document.getElementById('input-pedido')?.addEventListener('keypress', e => { if(e.key==='Enter') confirmarPedido(); });
  document.getElementById('m-input-pedido')?.addEventListener('keypress', e => { if(e.key==='Enter') confirmarPedidoMobile(); });
  document.getElementById('m-ck-input-caixa')?.addEventListener('keypress', e => { if(e.key==='Enter') buscarCaixaMobile(); });
});
