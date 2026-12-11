/* ══ WMS — Performance dos Separadores ══
   Versão 2 — cards gradiente + dropdown de colaboradores
   Pedidos, itens, SKUs, reposições, tempo médio por colaborador.
══════════════════════════════════════════════════════════════════════ */
'use strict';

// ── Estado ────────────────────────────────────────────────────────────────
let _pfDados      = null;   // resposta completa da API
let _pfFiltrados  = [];     // colaboradores após filtro de nome
let _pfUsuarios   = [];     // todos os usuários ativos (para o dropdown)
let _pfRanking    = [];     // ranking de bonificação calculado (para exportação em Excel)
const _pfCharts   = {};
let _pfCarregando = false;

// ── Helpers ───────────────────────────────────────────────────────────────
const pfFmtN  = n => Number(n||0).toLocaleString('pt-BR');
const pfToast = (m,t) => typeof toast === 'function' ? toast(m,t) : console.log(m);

function pfFmtBR(iso) {
  if (!iso) return '';
  const [y,m,d] = iso.split('-');
  return `${d}/${m}/${y}`;
}
function pfDestroyChart(id) {
  if (_pfCharts[id]) { _pfCharts[id].destroy(); delete _pfCharts[id]; }
}
// Duração em horas legíveis (pedido: "não quero 178 minutos, quero saber
// quantas horas"): abaixo de 1 min em segundos, até 59 min em minutos, e de
// 1h pra cima como "2h 58min".
function pfFmtTempo(min) {
  if (min == null || isNaN(min)) return '—';
  min = Number(min);
  if (min < 1) return `${Math.round(min * 60)}s`;
  const total = Math.round(min);
  if (total < 60) return `${total} min`;
  return `${Math.floor(total / 60)}h ${String(total % 60).padStart(2, '0')}min`;
}
function pfEsc(s) {
  return String(s||'')
    .replace(/&/g,'&amp;').replace(/</g,'&lt;')
    .replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}

// Hex literal (não var()) de propósito — usado com sufixo de opacidade
// concatenado no hex (colors.map(c => c+'99')), que só funciona com string
// hex crua. Mesmas cores de --info/--amber/--indigo em app.css.
const PF_COR_TURNO   = { Manha:'#38BDF8', Tarde:'#E0A83E', Noite:'#8B5CF6' };
const PF_LABEL_TURNO = { Manha:'Manhã', Tarde:'Tarde', Noite:'Noite' };
const PF_GRID = { color:_corToken('--border') };
const PF_TICK = { color:_corToken('--text3'), font:{ size:10 } };

function pfCor(turno) { return PF_COR_TURNO[turno] || '#8B5CF6'; } // fallback = --indigo
function pfChartOpts(extra={}) {
  return Object.assign({ responsive:true, maintainAspectRatio:false,
    plugins:{ legend:{display:false} }, animation:{duration:250} }, extra);
}

// ── Renderiza a página ─────────────────────────────────────────────────────
function renderizarPerformanceDash() {
  const pag = document.getElementById('pag-performance');
  if (!pag) return;

  // Força atualização do Service Worker para garantir que rotas /performance
  // não sejam servidas de cache antigo
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.getRegistrations().then(regs => regs.forEach(r => r.update()));
  }

  // Reseta estado para evitar race conditions se o usuário navegar durante carregamento
  _pfCarregando = false;
  _pfAbaAtiva   = 'resumo';
  _pfDados      = null;
  _pfFiltrados  = [];

  pag.innerHTML = `
  <div style="padding:0 0 40px">

    <div class="pg-title" style="margin-bottom:14px">Performance Logística</div>

    <!-- ABAS PRINCIPAIS -->
    <div style="display:flex;gap:6px;margin-bottom:16px;flex-wrap:wrap">
      <button id="pf-tab-resumo" onclick="pfSwitchTab('resumo')" class="rel-turno-btn ativo">
        Resumo
      </button>
      <button id="pf-tab-tempos" onclick="pfSwitchTab('tempos')" class="rel-turno-btn">
        <i class="ti ti-clock" aria-hidden="true"></i> Tempos por Pedido
      </button>
      <button id="pf-tab-ocorrencias" onclick="pfSwitchTab('ocorrencias')" class="rel-turno-btn">
        Ocorrências
      </button>
      <button id="pf-tab-padroes" onclick="pfSwitchTab('padroes')" class="rel-turno-btn">
        <i class="ti ti-brain" aria-hidden="true"></i> Padrões
      </button>
      <button id="pf-tab-rota" onclick="pfSwitchTab('rota')" class="rel-turno-btn">
        <i class="ti ti-route" aria-hidden="true"></i> Eficiência de Rota
      </button>
      <button id="pf-tab-metas" onclick="pfSwitchTab('metas')" class="rel-turno-btn">
        Metas
      </button>
      <button id="pf-tab-ranking" onclick="pfSwitchTab('ranking')" class="rel-turno-btn">
        Ranking Bonificação
      </button>
    </div>

    <!-- FILTROS (compartilhado entre abas) -->
    <div style="background:var(--surface);border:1px solid var(--border);border-radius:var(--r);padding:12px 16px;margin-bottom:18px">
      <div class="filter-toolbar">
        <div class="filter-grp">
          <span class="filter-lbl">Período</span>
          <div class="date-range">
            <input type="date" id="pf-ini">
            <span class="date-range-sep"><i class="ti ti-arrow-right" aria-hidden="true"></i></span>
            <input type="date" id="pf-fim">
          </div>
        </div>
        <div class="filter-grp">
          <span class="filter-lbl">Turno</span>
          <select id="pf-turno"
            style="padding:7px 10px;background:var(--surface2);border:1px solid var(--border);border-radius:8px;color:var(--text);font-size:12px;outline:none">
            <option value="">Todos</option>
            <option value="Manha">Manhã</option>
            <option value="Tarde">Tarde</option>
            <option value="Noite">Noite</option>
          </select>
        </div>
        <div class="filter-grp" id="pf-colab-wrap">
          <span class="filter-lbl">Colaborador</span>
          <select id="pf-colab" onchange="pfAplicarFiltroColab()"
            style="padding:7px 10px;background:var(--surface2);border:1px solid var(--border);border-radius:8px;color:var(--text);font-size:12px;outline:none;min-width:160px">
            <option value="">Todos os colaboradores</option>
          </select>
        </div>
        <div class="filter-actions">
          <button id="pf-btn-filtrar" onclick="pfFiltrarAtivo()" class="btn btn-primary btn-sm">Filtrar</button>
          <button class="btn-icon-outline" title="Limpar filtros" onclick="pfInicializar()"><i class="ti ti-refresh" aria-hidden="true"></i></button>
          <button onclick="pfExportarExcel()" style="background:var(--surface2);color:var(--green);border:1px solid var(--border);border-radius:8px;padding:8px 14px;font-size:12px;font-weight:700;cursor:pointer"><i class="ti ti-download" aria-hidden="true"></i> Exportar Excel</button>
          <button onclick="pfAbrirAnalisePdf()" style="background:var(--surface2);color:var(--red);border:1px solid var(--border);border-radius:8px;padding:8px 14px;font-size:12px;font-weight:700;cursor:pointer"><i class="ti ti-file-text" aria-hidden="true"></i> Análise PDF</button>
        </div>
        <span id="pf-filtro-info" style="margin-left:8px;font-size:11px;color:var(--text3);align-self:center"></span>
      </div>
    </div>

    <!-- LOADING -->
    <div id="pf-loading" style="display:none;text-align:center;padding:48px;color:var(--text3)">
      <div style="font-size:24px;margin-bottom:8px"><i class="ti ti-loader-2" aria-hidden="true"></i></div>
      <div>Carregando dados...</div>
    </div>

    <!-- VAZIO -->
    <div id="pf-vazio" style="display:none;text-align:center;padding:72px 24px;color:var(--text3)">
      
      <div style="font-size:15px;font-weight:700;margin-bottom:6px">Nenhum dado encontrado</div>
      <div style="font-size:12px">Ajuste o período e tente novamente</div>
    </div>

    <!-- ABA RESUMO -->
    <div id="pf-conteudo" style="display:none">

      <!-- KPI CARDS GRADIENTE -->
      <div id="pf-kpis" style="display:grid;grid-template-columns:repeat(auto-fill,minmax(230px,1fr));gap:16px;margin-bottom:24px"></div>

      <!-- Pedidos por colaborador (full width) -->
      <div class="card" style="padding:16px 18px;margin-bottom:16px">
        <div style="font-size:11px;font-weight:800;color:var(--text3);letter-spacing:.8px;margin-bottom:14px">Pedidos por colaborador</div>
        <div style="position:relative;height:300px"><canvas id="pf-chart-pedidos"></canvas></div>
      </div>

      <!-- Itens + SKUs -->
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:16px;margin-bottom:16px" class="pf-grid-2">
        <div class="card" style="padding:16px 18px">
          <div style="font-size:11px;font-weight:800;color:var(--text3);letter-spacing:.8px;margin-bottom:14px">Itens por colaborador</div>
          <div style="position:relative;height:260px"><canvas id="pf-chart-itens"></canvas></div>
        </div>
        <div class="card" style="padding:16px 18px">
          <div style="font-size:11px;font-weight:800;color:var(--text3);letter-spacing:.8px;margin-bottom:14px">SKUs POR COLABORADOR</div>
          <div style="position:relative;height:260px"><canvas id="pf-chart-skus"></canvas></div>
        </div>
      </div>

      <!-- Reposições + Tempo médio -->
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:16px;margin-bottom:16px" class="pf-grid-2">
        <div class="card" style="padding:16px 18px">
          <div style="font-size:11px;font-weight:800;color:var(--text3);letter-spacing:.8px;margin-bottom:14px">Reposições por colaborador</div>
          <div style="position:relative;height:260px"><canvas id="pf-chart-repos"></canvas></div>
        </div>
        <div class="card" style="padding:16px 18px">
          <div style="font-size:11px;font-weight:800;color:var(--text3);letter-spacing:.8px;margin-bottom:14px"><i class="ti ti-clock" aria-hidden="true"></i> Tempo médio por pedido (min)</div>
          <div style="position:relative;height:260px"><canvas id="pf-chart-tempo"></canvas></div>
        </div>
      </div>

      <!-- Evolução diária -->
      <div id="pf-dia-wrap" class="card" style="padding:16px 18px;margin-bottom:20px">
        <div style="font-size:11px;font-weight:800;color:var(--text3);letter-spacing:.8px;margin-bottom:14px">Evolução diária de pedidos</div>
        <div style="position:relative;height:220px"><canvas id="pf-chart-dia"></canvas></div>
      </div>

      <!-- Ranking -->
      <div class="card" style="padding:0;overflow:hidden">
        <div style="padding:12px 18px;background:var(--surface2);border-bottom:1px solid var(--border);font-size:11px;font-weight:800;color:var(--text3);letter-spacing:.8px;display:flex;align-items:center;gap:8px">
          RANKING DETALHADO
          <span style="margin-left:auto;font-size:11px;font-weight:600;color:var(--text3)" id="pf-table-count"></span>
        </div>
        <div style="overflow-x:auto">
          <table style="width:100%;border-collapse:collapse">
            <thead>
              <tr style="background:var(--surface2)">
                <th style="padding:9px 12px;text-align:center;font-size:11px;font-weight:800;color:var(--text3);letter-spacing:.5px">#</th>
                <th style="padding:9px 14px;text-align:left;font-size:11px;font-weight:800;color:var(--text3);letter-spacing:.5px">COLABORADOR</th>
                <th style="padding:9px 12px;text-align:center;font-size:11px;font-weight:800;color:var(--text3);letter-spacing:.5px">TURNO</th>
                <th style="padding:9px 14px;text-align:right;font-size:11px;font-weight:800;color:var(--text3);letter-spacing:.5px">PEDIDOS</th>
                <th style="padding:9px 14px;text-align:right;font-size:11px;font-weight:800;color:var(--text3);letter-spacing:.5px">ITENS</th>
                <th style="padding:9px 14px;text-align:right;font-size:11px;font-weight:800;color:var(--text3);letter-spacing:.5px">SKUs</th>
                <th style="padding:9px 14px;text-align:right;font-size:11px;font-weight:800;color:var(--text3);letter-spacing:.5px">REPOSIÇÕES</th>
                <th style="padding:9px 14px;text-align:right;font-size:11px;font-weight:800;color:var(--text3);letter-spacing:.5px">ITENS/PED</th>
                <th style="padding:9px 14px;text-align:right;font-size:11px;font-weight:800;color:var(--text3);letter-spacing:.5px">TEMPO MÉDIO</th>
              </tr>
            </thead>
            <tbody id="pf-tbody"></tbody>
          </table>
        </div>
      </div>

      <!-- Ranking por setor (Checkout/Embalagem/Reposição) -->
      <div id="pf-setores-extra" style="margin-top:16px"></div>

    </div><!-- /pf-conteudo (resumo) -->

    <!-- ABA TEMPOS -->
    <div id="pf-tempos-conteudo" style="display:none">
      <div id="pf-timing-wrap">
        <div style="text-align:center;padding:64px 24px;color:var(--text3)">
          <div style="font-size:36px;margin-bottom:12px"><i class="ti ti-clock" aria-hidden="true"></i></div>
          <div style="font-size:14px;font-weight:700;margin-bottom:6px">Selecione o período e clique em Filtrar</div>
          <div style="font-size:12px">Verá o início e fim de cada operação por colaborador</div>
        </div>
      </div>
    </div>

    <!-- ABA OCORRÊNCIAS -->
    <div id="pf-ocorrencias-conteudo" style="display:none">
      <div id="pf-ocorrencias-wrap"></div>
    </div>

    <!-- ABA PADRÕES -->
    <div id="pf-padroes-conteudo" style="display:none">
      <div id="pf-padroes-wrap">
        <div style="text-align:center;padding:64px 24px;color:var(--text3)">
          <div style="font-size:14px;font-weight:700;margin-bottom:6px">Selecione o período e clique em Filtrar</div>
          <div style="font-size:12px">Cruza tempos, correções de marcação, faltas e ocorrências para apontar onde vale investigar</div>
        </div>
      </div>
    </div>

    <!-- ABA EFICIÊNCIA DE ROTA -->
    <div id="pf-rota-conteudo" style="display:none">
      <div id="pf-rota-wrap">
        <div style="text-align:center;padding:64px 24px;color:var(--text3)">
          <div style="font-size:14px;font-weight:700;margin-bottom:6px">Selecione o período e clique em Filtrar</div>
          <div style="font-size:12px">Compara o caminho real de cada separador com a melhor ordem para as mesmas paradas e aponta marcações em rajada</div>
        </div>
      </div>
    </div>

    <!-- ABA METAS -->
    <div id="pf-metas-conteudo" style="display:none">
      <div id="pf-metas-wrap">
        <div style="text-align:center;padding:64px 24px;color:var(--text3)">

          <div style="font-size:14px;font-weight:700;margin-bottom:6px">Selecione o período e clique em Filtrar</div>
          <div style="font-size:12px">Exibe metas proporcionais ao tempo logado em cada função</div>
        </div>
      </div>
    </div>

    <!-- ABA RANKING BONIFICAÇÃO -->
    <div id="pf-ranking-conteudo" style="display:none">
      <div id="pf-ranking-wrap">
        <div style="text-align:center;padding:64px 24px;color:var(--text3)">

          <div style="font-size:14px;font-weight:700;margin-bottom:6px">Selecione o período e clique em Filtrar</div>
          <div style="font-size:12px">Cruza % de meta batida com ocorrências de qualidade/processo para sugerir a faixa de bônus</div>
        </div>
      </div>
    </div>

  </div>`;

  if (!document.getElementById('pf-grid-style')) {
    const s = document.createElement('style');
    s.id = 'pf-grid-style';
    s.textContent = `@media(max-width:800px){.pf-grid-2{grid-template-columns:1fr !important}}`;
    document.head.appendChild(s);
  }

  pfInicializar();
}

// ── Controle de abas principais ───────────────────────────────────────────
let _pfAbaAtiva = 'resumo';

function pfSwitchTab(aba) {
  _pfAbaAtiva = aba;
  const tabs = { resumo:'pf-tab-resumo', tempos:'pf-tab-tempos', ocorrencias:'pf-tab-ocorrencias', padroes:'pf-tab-padroes', rota:'pf-tab-rota', metas:'pf-tab-metas', ranking:'pf-tab-ranking' };
  const divs = { resumo:'pf-conteudo', tempos:'pf-tempos-conteudo', ocorrencias:'pf-ocorrencias-conteudo', padroes:'pf-padroes-conteudo', rota:'pf-rota-conteudo', metas:'pf-metas-conteudo', ranking:'pf-ranking-conteudo' };
  // Reset todos os botões
  Object.values(tabs).forEach(id => {
    const b = document.getElementById(id);
    if (b) b.classList.remove('ativo');
  });
  // Ativa o botão atual
  const btn = document.getElementById(tabs[aba]);
  if (btn) btn.classList.add('ativo');
  // Mostra só o div correto
  Object.entries(divs).forEach(([k,id]) => {
    const d = document.getElementById(id);
    if (d) d.style.display = (k === aba) ? '' : 'none';
  });
  // Esconde sempre os estados de loading/vazio do Resumo ao trocar de aba
  const vaziEl   = document.getElementById('pf-vazio');
  const loadEl   = document.getElementById('pf-loading');

  if (aba === 'resumo') {
    const d = document.getElementById('pf-conteudo');
    if (d) d.style.display = _pfDados ? '' : 'none';
    if (!_pfDados && vaziEl) vaziEl.style.display = '';
  } else {
    // Nas abas Tempos e Ocorrências, o loading/vazio do Resumo não deve aparecer
    if (vaziEl)  vaziEl.style.display  = 'none';
    if (loadEl)  loadEl.style.display  = 'none';
    if (aba === 'tempos') {
      if (!_pfTiming) pfCarregarTiming();
    } else if (aba === 'ocorrencias') {
      pfCarregarOcorrencias();
    } else if (aba === 'padroes') {
      pfCarregarPadroes();
    } else if (aba === 'rota') {
      pfCarregarEficienciaRota();
    } else if (aba === 'metas') {
      pfCarregarMetas();
    } else if (aba === 'ranking') {
      pfCarregarRanking();
    }
  }
}

function pfFiltrarAtivo() {
  if (_pfAbaAtiva === 'tempos') {
    _pfTiming = null;
    pfCarregarTiming();
  } else if (_pfAbaAtiva === 'ocorrencias') {
    pfCarregarOcorrencias();
  } else if (_pfAbaAtiva === 'padroes') {
    pfCarregarPadroes();
  } else if (_pfAbaAtiva === 'rota') {
    pfCarregarEficienciaRota();
  } else if (_pfAbaAtiva === 'metas') {
    pfCarregarMetas();
  } else if (_pfAbaAtiva === 'ranking') {
    pfCarregarRanking();
  } else {
    pfBuscarDados();
  }
}

// ── Inicializar ────────────────────────────────────────────────────────────
async function pfInicializar() {
  const iniEl = document.getElementById('pf-ini');
  const fimEl = document.getElementById('pf-fim');
  if (!iniEl) return;

  // Reset colaborador dropdown para "Todos"
  const colabEl = document.getElementById('pf-colab');
  if (colabEl) colabEl.value = '';
  const turnoEl = document.getElementById('pf-turno');
  if (turnoEl) turnoEl.value = '';

  // Carrega todos os usuários ativos para o dropdown (só na primeira vez)
  if (!_pfUsuarios.length) {
    const usuarios = await apiFetch('/usuarios?status=ativo&_=' + Date.now());
    if (Array.isArray(usuarios)) {
      _pfUsuarios = usuarios.sort((a,b) => (a.nome||'').localeCompare(b.nome||''));
    }
  }
  pfPopularDropdownTodos();

  if (!iniEl.value || !fimEl.value) {
    document.getElementById('pf-loading').style.display = '';
    const range = await apiFetch(`/performance/range?_=${Date.now()}`);
    document.getElementById('pf-loading').style.display = 'none';
    if (range && !range.erro && range.ini) {
      const fim = range.fim;
      const dt  = new Date(range.fim + 'T12:00:00');
      dt.setDate(dt.getDate() - 6);
      const ini = dt.toISOString().slice(0,10);
      iniEl.value = ini < range.ini ? range.ini : ini;
      fimEl.value = fim;
    } else {
      // dia operacional (não toISOString: vira o dia às 21h no horário de Brasília e ignora a virada das 06:48 da Noite)
      fimEl.value = hojeOperacional();
      const dt = new Date(fimEl.value + 'T12:00:00');
      dt.setDate(dt.getDate() - 6);
      iniEl.value = `${dt.getFullYear()}-${String(dt.getMonth()+1).padStart(2,'0')}-${String(dt.getDate()).padStart(2,'0')}`;
    }
  }
  await pfBuscarDados();
}

// ── Busca dados da API ─────────────────────────────────────────────────────
async function pfBuscarDados() {
  if (_pfCarregando) return;
  _pfCarregando = true;

  const ini   = document.getElementById('pf-ini')?.value   || '';
  const fim   = document.getElementById('pf-fim')?.value   || '';
  const turno = document.getElementById('pf-turno')?.value || '';

  document.getElementById('pf-loading').style.display        = '';
  document.getElementById('pf-conteudo').style.display       = 'none';
  document.getElementById('pf-tempos-conteudo').style.display = 'none';
  document.getElementById('pf-vazio').style.display          = 'none';
  _pfTiming = null;

  const qs = new URLSearchParams({ ini, fim });
  if (turno) qs.set('turno', turno);
  qs.set('_', Date.now()); // evita cache do SW

  const dados = await apiFetch(`/performance/separadores?${qs}`);
  _pfCarregando = false;
  document.getElementById('pf-loading').style.display = 'none';

  if (!dados || dados.erro || !dados.colaboradores?.length) {
    document.getElementById('pf-vazio').style.display = '';
    const inf = document.getElementById('pf-filtro-info');
    if (inf) inf.textContent = dados?.erro || 'Nenhum dado encontrado';
    return;
  }

  _pfDados = dados;

  console.log('[Performance] colaboradores:', dados.colaboradores?.length, '| por_dia:', dados.por_dia?.length);
  if (dados.colaboradores?.length) {
    console.log('[Performance] Exemplo:', JSON.stringify(dados.colaboradores[0]));
  }

  // Popula dropdown de colaboradores
  pfPopularDropdownColab(dados.colaboradores);

  // Aplica filtro de colaborador se já estiver selecionado
  pfAplicarFiltroColab();

  // Diagnóstico: se pf-kpis ainda estiver vazio após render, mostra dados brutos
  setTimeout(() => {
    const kpisEl = document.getElementById('pf-kpis');
    if (kpisEl && !kpisEl.children.length && dados.colaboradores?.length) {
      kpisEl.innerHTML = `<div style="grid-column:1/-1;background:rgba(224,168,62,.1);border:1px solid rgba(224,168,62,.4);border-radius:12px;padding:16px;color:var(--text2);font-size:12px">
        Dados recebidos mas cards não renderizaram.<br>
        <b>${dados.colaboradores.length} colaborador(es):</b>
        ${dados.colaboradores.map(c=>`${pfEsc(c.nome||'?')} (${c.pedidos} ped)`).join(', ')}<br>
        <small>Abra o console do navegador (F12 → Console) para ver o erro.</small>
      </div>`;
    }
  }, 500);
}

// ── Popula dropdown com TODOS os usuários ativos ──────────────────────────
function pfPopularDropdownTodos() {
  const sel = document.getElementById('pf-colab');
  if (!sel) return;
  const valorAtual = sel.value;
  sel.innerHTML = '<option value="">Todos os colaboradores</option>' +
    _pfUsuarios.map(u => `<option value="${pfEsc(u.nome)}">${pfEsc(u.nome)}</option>`).join('');
  if (valorAtual && [...sel.options].some(o => o.value === valorAtual)) sel.value = valorAtual;
}

// mantém compatibilidade com chamadas antigas
function pfPopularDropdownColab() { pfPopularDropdownTodos(); }

// ── Filtra por colaborador e renderiza (ambas as abas) ────────────────────
function pfAplicarFiltroColab() {
  const nome = document.getElementById('pf-colab')?.value || '';
  const ini  = document.getElementById('pf-ini')?.value   || '';
  const fim  = document.getElementById('pf-fim')?.value   || '';

  const inf = document.getElementById('pf-filtro-info');

  // ── Aba Tempos: re-renderiza com filtro ──────────────────────────────────
  if (_pfAbaAtiva === 'tempos') {
    if (_pfTiming) pfRenderTiming(nome);
    if (inf) inf.textContent = nome ? `${pfFmtBR(ini)} a ${pfFmtBR(fim)} · ${nome}` : `${pfFmtBR(ini)} a ${pfFmtBR(fim)}`;
    return;
  }

  // ── Aba Resumo ───────────────────────────────────────────────────────────
  if (!_pfDados) return;

  _pfFiltrados = nome
    ? _pfDados.colaboradores.filter(c => c.nome === nome)
    : _pfDados.colaboradores;

  if (!_pfFiltrados.length) {
    document.getElementById('pf-conteudo').style.display = 'none';
    document.getElementById('pf-vazio').style.display    = '';
    return;
  }

  document.getElementById('pf-conteudo').style.display = '';
  document.getElementById('pf-vazio').style.display    = 'none';

  const diaWrap = document.getElementById('pf-dia-wrap');
  if (diaWrap) diaWrap.style.display = nome ? 'none' : '';

  if (inf) {
    inf.textContent = nome
      ? `${pfFmtBR(ini)} a ${pfFmtBR(fim)} · ${nome}`
      : `${_pfFiltrados.length} colaboradores · ${pfFmtBR(ini)} a ${pfFmtBR(fim)}`;
  }

  pfRenderizarDados(_pfFiltrados, _pfDados.por_dia || []);
}

// ── Render principal ───────────────────────────────────────────────────────
function pfRenderizarDados(colab, porDia) {
  try {
  let totPed = 0, totItens = 0, totSkus = 0, totRep = 0;
  const tempos = [];
  colab.forEach(c => {
    totPed   += c.pedidos    || 0;
    totItens += c.itens      || 0;
    totSkus  += c.skus       || 0;
    totRep   += c.reposicoes || 0;
    if (c.tempo_medio_min != null) tempos.push({ nome: c.nome || '?', t: +c.tempo_medio_min });
  });
  const tempoMed = tempos.length ? tempos.reduce((a,b) => a + b.t, 0) / tempos.length : null;
  const tempoMin = tempos.length ? tempos.reduce((a,b) => a.t < b.t ? a : b) : null;
  const tempoMax = tempos.length ? tempos.reduce((a,b) => a.t > b.t ? a : b) : null;
  const liderPed = [...colab].sort((a,b) => (b.pedidos||0) - (a.pedidos||0))[0];
  const liderRep = [...colab].sort((a,b) => (b.reposicoes||0) - (a.reposicoes||0))[0];

  pfRenderKPIs({ totPed, totItens, totSkus, totRep, tempoMed, tempoMin, tempoMax, liderPed, liderRep, nColab: colab.length, nComTempo: tempos.length });
  pfRenderChartPedidos(colab);
  pfRenderChartHoriz('itens',  colab, 'itens',      'itens');
  pfRenderChartHoriz('skus',   colab, 'skus',       'SKUs');
  pfRenderChartHoriz('repos',  colab, 'reposicoes', 'reposições');
  pfRenderChartTempo(colab);
  pfRenderChartDia(porDia);
  pfRenderTabela(colab, totPed);
  pfRenderSetoresExtra();
  } catch(err) {
    console.error('[Performance] Erro ao renderizar:', err);
    const kpisEl = document.getElementById('pf-kpis');
    if (kpisEl) kpisEl.innerHTML = `<div style="grid-column:1/-1;background:rgba(201,82,79,.15);border:1px solid var(--red);border-radius:12px;padding:16px;color:var(--red);font-size:13px">
      Erro ao renderizar os dados: <b>${pfEsc(err.message)}</b><br>
      <small>Verifique o console do navegador (F12) para mais detalhes.</small>
    </div>`;
  }
}

// ── KPI Cards com gradiente ────────────────────────────────────────────────
function pfRenderKPIs({ totPed, totItens, totSkus, totRep, tempoMed, tempoMin, tempoMax, liderPed, liderRep, nColab, nComTempo }) {
  const itensPed = totPed > 0 ? (totItens / totPed).toFixed(1) : '0';
  const skusPed  = totPed > 0 ? (totSkus  / totPed).toFixed(1) : '0';
  const repPct   = totPed > 0 ? (totRep   / totPed * 100).toFixed(1) : '0';

  const mini = (label, val) => `
    <div class="pipeline-card-kpi">
      <div class="pipeline-card-kpi-lbl">${label}</div>
      <div class="pipeline-card-kpi-val" style="font-size:15px">${val}</div>
    </div>`;

  const card = (cor, label, num, desc, stats) => `
    <div class="pipeline-card" style="border-top:3px solid ${cor}">
      <div class="pipeline-card-top">
        <div class="pipeline-card-hd">
          <span class="pipeline-card-dot" style="background:${cor}"></span>
          <span class="pipeline-card-label">${label}</span>
        </div>
        <div class="pipeline-card-value">${num}</div>
        <div class="pipeline-card-sub">${desc}</div>
      </div>
      <div class="pipeline-card-kpis">${stats}</div>
    </div>`;

  const nomeAtual  = document.getElementById('pf-colab')?.value || '';
  const ruasRaw    = _pfDados?.ruas || [];
  const ruasFiltradas = (() => {
    const src = nomeAtual ? ruasRaw.filter(r => r.nome === nomeAtual) : ruasRaw;
    const m = {};
    src.forEach(r => {
      if (!m[r.rua]) m[r.rua] = { rua: r.rua, itens: 0, pedidos: 0 };
      m[r.rua].itens   += r.itens   || 0;
      m[r.rua].pedidos += r.pedidos || 0;
    });
    return Object.values(m).sort((a, b) => b.itens - a.itens);
  })();
  const ruas       = ruasFiltradas;
  const topRua     = ruas[0];
  const top6       = ruas.slice(0, 6);
  const maxItens   = top6[0]?.itens || 1;
  const TOTAL_RUAS = 27;

  const ruaBars = top6.length ? `
    <div style="padding:0 16px 14px">
      <div style="border-top:1px solid var(--border);margin:0 0 8px"></div>
      <div class="pipeline-card-kpi-lbl" style="margin-bottom:6px">Top ruas</div>
      ${top6.map(r => {
        const pct = Math.round(r.itens / maxItens * 100);
        return `<div style="display:flex;align-items:center;gap:6px;margin-bottom:5px">
          <div style="width:20px;font-size:11px;font-weight:800;color:var(--text2);text-align:right;flex-shrink:0">${r.rua}</div>
          <div style="flex:1;background:var(--surface2);border-radius:3px;height:5px;overflow:hidden">
            <div style="width:${pct}%;background:var(--green);height:100%;border-radius:3px"></div>
          </div>
          <div style="width:32px;font-size:11px;font-weight:600;color:var(--text3);text-align:right;flex-shrink:0">${r.itens}</div>
        </div>`;
      }).join('')}
    </div>` : '';

  const ruasCard = `
    <div class="pipeline-card" style="border-top:3px solid var(--green)">
      <div class="pipeline-card-top">
        <div class="pipeline-card-hd">
          <span class="pipeline-card-dot" style="background:var(--green)"></span>
          <span class="pipeline-card-label">Ruas</span>
        </div>
        <div class="pipeline-card-value">${ruas.length}</div>
        <div class="pipeline-card-sub">ruas percorridas</div>
      </div>
      <div class="pipeline-card-kpis">
        ${mini('Mais ativa', topRua?.rua || '—')}
        ${mini('Itens lá', pfFmtN(topRua?.itens || 0))}
        ${mini('Cobertura', ruas.length ? Math.round(ruas.length / TOTAL_RUAS * 100) + '%' : '—')}
        ${mini('No armazém', TOTAL_RUAS + ' ruas')}
      </div>
      ${ruaBars}
    </div>`;

  // ── Checkout e Embalagem — vêm prontos do backend (não dependem do filtro de colaborador) ──
  const setorCard = (cor, label, setor, unidade) => {
    if (!setor) return '';
    const tempoTxt = setor.tempo_medio_min != null ? pfFmtTempo(setor.tempo_medio_min) : '—';
    const rapNome = setor.mais_rapido?.nome ? setor.mais_rapido.nome.split(' ')[0] : '—';
    return card(
      cor, label, pfFmtN(setor.concluidos), `${unidade} concluídos`,
      mini('Itens', pfFmtN(setor.itens||0)) +
      mini('Pendentes', pfFmtN(setor.pendentes)) +
      mini('Tempo médio', tempoTxt) +
      mini('Mais rápido', rapNome !== '—' && setor.mais_rapido ? `${rapNome} (${setor.mais_rapido.tempo_medio_min.toFixed(1)}m)` : '—')
    );
  };

  document.getElementById('pf-kpis').innerHTML =
    card(
      'var(--accent)',
      'Separação', pfFmtN(totPed), 'pedidos concluídos',
      mini('Colaboradores', nColab) +
      mini('Itens/ped', itensPed) +
      mini('Total itens', pfFmtN(totItens)) +
      mini('Total SKUs', pfFmtN(totSkus))
    ) +
    card(
      'var(--accent)',
      'Itens', pfFmtN(totItens), 'itens separados',
      mini('Total SKUs', pfFmtN(totSkus)) +
      mini('SKUs/ped', skusPed) +
      mini('Mais itens', liderPed ? (liderPed.nome||'?').split(' ')[0] : '—') +
      mini('Média/dia', _pfDados?.por_dia?.length ? pfFmtN(Math.round(totItens / _pfDados.por_dia.length)) : '—')
    ) +
    card(
      'var(--accent)',
      'Reposição', pfFmtN(totRep), 'reposições geradas',
      mini('% dos pedidos', repPct + '%') +
      mini('Tempo médio', _pfDados?.reposicao?.tempo_medio_min != null ? pfFmtTempo(_pfDados.reposicao.tempo_medio_min) : '—') +
      mini('Mais repos.', liderRep?.reposicoes ? (liderRep.nome||'?').split(' ')[0] : '—') +
      mini('Méd/colab', nColab > 0 ? (totRep / nColab).toFixed(1) : '0')
    ) +
    card(
      'var(--accent)',
      'Tempo médio', tempoMed != null ? pfFmtTempo(tempoMed) : '—', 'por pedido (separação)',
      mini('Mais rápido', tempoMin ? (tempoMin.nome||'?').split(' ')[0]+' ('+pfFmtTempo(tempoMin.t)+')' : '—') +
      mini('Mais lento', tempoMax ? (tempoMax.nome||'?').split(' ')[0]+' ('+pfFmtTempo(tempoMax.t)+')' : '—') +
      mini('Com tempo', pfFmtN(nComTempo)) +
      mini('Sem tempo', pfFmtN(nColab - nComTempo))
    ) +
    setorCard('var(--accent)', 'Checkout',  _pfDados?.checkout,  'pedidos') +
    setorCard('var(--accent)', 'Embalagem', _pfDados?.embalagem, 'pedidos') +
    ruasCard;
}

// ── Charts ─────────────────────────────────────────────────────────────────
function pfRenderChartPedidos(colab) {
  pfDestroyChart('pedidos');
  const colors = colab.map(c => pfCor(c.turno));
  _pfCharts['pedidos'] = new Chart(document.getElementById('pf-chart-pedidos'), {
    type: 'bar',
    data: {
      labels: colab.map(c => c.nome),
      datasets: [{ data: colab.map(c => c.pedidos),
        backgroundColor: colors.map(c => c+'99'), borderColor: colors, borderWidth:1.5, borderRadius:6 }]
    },
    options: pfChartOpts({
      plugins: { legend:{display:false}, tooltip:{ callbacks:{
        label: c => ` ${pfFmtN(c.parsed.y)} pedidos`,
        afterLabel: c => PF_LABEL_TURNO[colab[c.dataIndex].turno] || colab[c.dataIndex].turno
      }}},
      scales: { x:{ ticks:{...PF_TICK,maxRotation:40}, grid:PF_GRID }, y:{ ticks:PF_TICK, grid:PF_GRID } }
    })
  });
}

function pfRenderChartHoriz(id, colab, key, label) {
  pfDestroyChart(id);
  const colors = colab.map(c => pfCor(c.turno));
  _pfCharts[id] = new Chart(document.getElementById(`pf-chart-${id}`), {
    type: 'bar',
    data: {
      labels: colab.map(c => c.nome),
      datasets: [{ data: colab.map(c => c[key]||0),
        backgroundColor: colors.map(c => c+'99'), borderColor: colors, borderWidth:1.5, borderRadius:5 }]
    },
    options: pfChartOpts({
      indexAxis: 'y',
      plugins: { legend:{display:false}, tooltip:{ callbacks:{ label:c => ` ${pfFmtN(c.parsed.x)} ${label}` }}},
      scales: { x:{ ticks:PF_TICK, grid:PF_GRID }, y:{ ticks:{...PF_TICK,font:{size:11}}, grid:PF_GRID } }
    })
  });
}

function pfRenderChartTempo(colab) {
  pfDestroyChart('tempo');
  const sorted = [...colab].filter(c => c.tempo_medio_min != null)
                           .sort((a,b) => b.tempo_medio_min - a.tempo_medio_min);
  if (!sorted.length) return;
  const colors = sorted.map(c => pfCor(c.turno));
  _pfCharts['tempo'] = new Chart(document.getElementById('pf-chart-tempo'), {
    type: 'bar',
    data: {
      labels: sorted.map(c => c.nome),
      datasets: [{ data: sorted.map(c => c.tempo_medio_min),
        backgroundColor: colors.map(c => c+'99'), borderColor: colors, borderWidth:1.5, borderRadius:5 }]
    },
    options: pfChartOpts({
      indexAxis: 'y',
      plugins: { legend:{display:false}, tooltip:{ callbacks:{ label:c => ` ${pfFmtTempo(c.parsed.x)} por pedido` }}},
      scales: { x:{ ticks:{...PF_TICK, callback:v=>`${v}min`}, grid:PF_GRID }, y:{ ticks:{...PF_TICK,font:{size:11}}, grid:PF_GRID } }
    })
  });
}

function pfRenderChartDia(porDia) {
  pfDestroyChart('dia');
  if (!porDia?.length) return;
  const labels = porDia.map(r => { const [y,m,d]=r.data.split('-'); return `${d}/${m}`; });
  _pfCharts['dia'] = new Chart(document.getElementById('pf-chart-dia'), {
    type: 'line',
    data: {
      labels,
      datasets: [{ data: porDia.map(r => r.pedidos),
        borderColor:_corToken('--info'), backgroundColor:'rgba(56,189,248,.1)',
        borderWidth:2, pointBackgroundColor:_corToken('--info'), pointRadius:4, fill:true, tension:.3 }]
    },
    options: pfChartOpts({
      plugins: { legend:{display:false}, tooltip:{ callbacks:{ label:c=>` ${pfFmtN(c.parsed.y)} pedidos` }}},
      scales: { x:{ ticks:PF_TICK, grid:PF_GRID }, y:{ ticks:PF_TICK, grid:PF_GRID } }
    })
  });
}

// ── Ranking ────────────────────────────────────────────────────────────────
function pfRenderTabela(colab, totPed) {
  document.getElementById('pf-table-count').textContent = `${colab.length} colaboradores`;
  const ICONS = ['1º','2º','3º'];
  const T_BG  = { Manha:'rgba(56,189,248,.12)', Tarde:'rgba(224,168,62,.12)', Noite:'rgba(139,92,246,.12)' };
  const T_TXT = { Manha:'var(--info)', Tarde:'var(--amber)', Noite:'var(--indigo)' };
  const maxPed = colab[0]?.pedidos || 1;

  document.getElementById('pf-tbody').innerHTML = colab.map((c,i) => {
    const ipd  = c.pedidos > 0 ? (c.itens/c.pedidos).toFixed(1) : '—';
    const cor  = pfCor(c.turno);
    return `<tr style="border-bottom:1px solid var(--border)">
      <td style="padding:10px 12px;text-align:center;font-size:14px">${ICONS[i]||`<span style="font-size:11px;color:var(--text3);font-weight:700">${i+1}</span>`}</td>
      <td style="padding:10px 14px">
        <div style="font-weight:700;color:var(--text);font-size:13px">${pfEsc(c.nome)}</div>
        <div style="background:var(--surface2);border-radius:3px;height:4px;margin-top:5px;overflow:hidden">
          <div style="height:100%;width:${(c.pedidos/maxPed*100).toFixed(1)}%;background:${cor};border-radius:3px"></div>
        </div>
      </td>
      <td style="padding:10px 12px;text-align:center">
        <span style="background:${T_BG[c.turno]||'rgba(79,70,229,.12)'};color:${T_TXT[c.turno]||'var(--accent)'};border-radius:20px;padding:2px 10px;font-size:11px;font-weight:800">
          ${PF_LABEL_TURNO[c.turno]||c.turno}
        </span>
      </td>
      <td style="padding:10px 14px;text-align:right;font-weight:700;color:var(--info);font-size:13px">${pfFmtN(c.pedidos)}</td>
      <td style="padding:10px 14px;text-align:right;font-weight:600;font-size:13px">${pfFmtN(c.itens)}</td>
      <td style="padding:10px 14px;text-align:right;font-size:12px;color:var(--amber)">${pfFmtN(c.skus)}</td>
      <td style="padding:10px 14px;text-align:right;font-size:12px;color:var(--red)">${pfFmtN(c.reposicoes)}</td>
      <td style="padding:10px 14px;text-align:right;font-size:12px;color:var(--text3)">${ipd}</td>
      <td style="padding:10px 14px;text-align:right;font-size:12px;color:var(--indigo)">${c.tempo_medio_min!=null?pfFmtTempo(c.tempo_medio_min):'—'}</td>
    </tr>`;
  }).join('');
}

// ── Ranking por setor: Checkout / Embalagem / Reposição ────────────────────
function pfRenderTabelaSetor(titulo, rows, temItens) {
  const nomeAtual = document.getElementById('pf-colab')?.value || '';
  const filtrado  = (nomeAtual ? rows.filter(r => r.nome === nomeAtual) : rows)
    .slice().sort((a,b) => (b.concluidos||0) - (a.concluidos||0));

  if (!filtrado.length) {
    return `
    <div class="card" style="padding:0;overflow:hidden;margin-bottom:16px">
      <div style="padding:12px 18px;background:var(--surface2);border-bottom:1px solid var(--border);font-size:11px;font-weight:800;color:var(--text3);letter-spacing:.8px">${titulo}</div>
      <div style="padding:24px 18px;text-align:center;color:var(--text3);font-size:12px">Nenhum registro no período.</div>
    </div>`;
  }

  const total = filtrado.reduce((s,r) => s + (r.concluidos||0), 0);

  return `
  <div class="card" style="padding:0;overflow:hidden;margin-bottom:16px">
    <div style="padding:12px 18px;background:var(--surface2);border-bottom:1px solid var(--border);font-size:11px;font-weight:800;color:var(--text3);letter-spacing:.8px;display:flex;align-items:center;gap:8px">
      ${titulo}
      <span style="margin-left:auto;font-size:11px;font-weight:600;color:var(--text3)">${filtrado.length} colaborador(es) · ${pfFmtN(total)} concluídos</span>
    </div>
    <div style="overflow-x:auto">
      <table style="width:100%;border-collapse:collapse">
        <thead>
          <tr style="background:var(--surface2)">
            <th style="padding:9px 14px;text-align:left;font-size:11px;font-weight:800;color:var(--text3);letter-spacing:.5px">COLABORADOR</th>
            <th style="padding:9px 14px;text-align:right;font-size:11px;font-weight:800;color:var(--text3);letter-spacing:.5px">CONCLUÍDOS</th>
            <th style="padding:9px 14px;text-align:right;font-size:11px;font-weight:800;color:var(--text3);letter-spacing:.5px">PENDENTES</th>
            ${temItens ? `<th style="padding:9px 14px;text-align:right;font-size:11px;font-weight:800;color:var(--text3);letter-spacing:.5px">ITENS</th>` : ''}
            <th style="padding:9px 14px;text-align:right;font-size:11px;font-weight:800;color:var(--text3);letter-spacing:.5px">TEMPO MÉDIO</th>
          </tr>
        </thead>
        <tbody>
          ${filtrado.map(r => `
          <tr style="border-bottom:1px solid var(--border)">
            <td style="padding:10px 14px;font-weight:700;color:var(--text);font-size:13px">${pfEsc(r.nome)}</td>
            <td style="padding:10px 14px;text-align:right;font-weight:700;color:var(--info);font-size:13px">${pfFmtN(r.concluidos)}</td>
            <td style="padding:10px 14px;text-align:right;font-size:12px;color:var(--red)">${pfFmtN(r.pendentes)}</td>
            ${temItens ? `<td style="padding:10px 14px;text-align:right;font-size:12px">${pfFmtN(r.itens||0)}</td>` : ''}
            <td style="padding:10px 14px;text-align:right;font-size:12px;color:var(--indigo)">${r.tempo_medio_min!=null?pfFmtTempo(r.tempo_medio_min):'—'}</td>
          </tr>`).join('')}
        </tbody>
      </table>
    </div>
  </div>`;
}

function pfRenderSetoresExtra() {
  const el = document.getElementById('pf-setores-extra');
  if (!el || !_pfDados) return;
  el.innerHTML =
    pfRenderTabelaSetor('CHECKOUT',  _pfDados.checkout_colaboradores  || [], true) +
    pfRenderTabelaSetor('EMBALAGEM', _pfDados.embalagem_colaboradores || [], true) +
    pfRenderTabelaSetor('REPOSIÇÃO', _pfDados.reposicao_colaboradores || [], false);
}

// ── Tempos Detalhados por Pedido ───────────────────────────────────────────
let _pfTiming     = null;
let _pfTimingAba  = 'separacao';

async function pfCarregarTiming() {
  const ini   = document.getElementById('pf-ini')?.value   || '';
  const fim   = document.getElementById('pf-fim')?.value   || '';
  const turno = document.getElementById('pf-turno')?.value || '';
  const wrap  = document.getElementById('pf-timing-wrap');
  if (!wrap || !ini || !fim) return;

  wrap.innerHTML = `
    <div style="text-align:center;padding:48px;color:var(--text3)">
      <div style="font-size:28px;margin-bottom:10px"><i class="ti ti-loader-2" aria-hidden="true"></i></div>
      <div style="font-size:13px">Buscando tempos...</div>
    </div>`;

  const qs = new URLSearchParams({ ini, fim });
  if (turno) qs.set('turno', turno);
  qs.set('_', Date.now());

  const dados = await apiFetch(`/performance/timing?${qs}`);

  if (!dados || dados.erro) {
    wrap.innerHTML = `<div style="padding:20px;color:var(--red);font-size:13px">${pfEsc(dados?.erro || 'Erro ao carregar')}</div>`;
    return;
  }
  _pfTiming = dados;
  pfRenderTiming();
}

function pfRenderTiming(filtroNome) {
  const wrap = document.getElementById('pf-timing-wrap');
  if (!wrap || !_pfTiming) return;
  if (filtroNome === undefined) filtroNome = document.getElementById('pf-colab')?.value || '';

  // cor em hex literal (não var()) de propósito — usada abaixo concatenada com
  // sufixo de opacidade (a.cor+'1a'/'22'), que só funciona com hex cru.
  // Mesma cor de --accent em app.css. Antes disso era 'var(--accent)', o que
  // gerava um valor de CSS inválido ("var(--accent)1a") e derrubava o estilo.
  const ABAS = [
    { id:'separacao', label:'Separação', cor:'#4F46E5' },
    { id:'reposicao', label:'Reposição', cor:'#4F46E5' },
    { id:'checkout',  label:'Checkout',  cor:'#4F46E5' },
    { id:'embalagem', label:'Embalagem', cor:'#4F46E5' },
  ];
  const abaAtual = ABAS.find(a => a.id === _pfTimingAba) || ABAS[0];

  const fmtHora = v => {
    if (!v) return '—';
    return v.includes('T') ? v.slice(11,16) : v.slice(0,5);
  };
  const fmtDur = min => {
    if (min == null) return '—';
    if (min < 1) return `${Math.round(min*60)}s`;
    return pfFmtTempo(min);
  };
  const badgeDur = (min) => {
    if (min == null) return `<span style="color:var(--text3);font-size:11px">—</span>`;
    const cor  = min <= 5 ? 'var(--green)' : min <= 15 ? 'var(--amber)' : 'var(--red)';
    const bg   = min <= 5 ? 'rgba(87,185,129,.12)' : min <= 15 ? 'rgba(224,168,62,.12)' : 'rgba(201,82,79,.12)';
    return `<span style="background:${bg};color:${cor};border-radius:20px;padding:3px 10px;font-size:11px;font-weight:700;white-space:nowrap">${fmtDur(min)}</span>`;
  };

  // Sub-abas
  const subAbas = ABAS.map(a => {
    const n = (_pfTiming[a.id]||[]).length;
    const ativo = a.id === _pfTimingAba;
    return `<button onclick="pfSwitchAba('${a.id}')"
      style="display:flex;align-items:center;gap:6px;padding:9px 16px;border:none;border-radius:10px;font-size:12px;font-weight:700;cursor:pointer;transition:all .2s;
             background:${ativo ? a.cor+'1a' : 'var(--surface2)'};color:${ativo ? a.cor : 'var(--text3)'};border:1.5px solid ${ativo ? a.cor : 'transparent'}">
      <span>${a.label}</span>
      <span style="background:${ativo ? a.cor+'22' : 'var(--border)'};color:${ativo ? a.cor : 'var(--text3)'};border-radius:20px;padding:1px 7px;font-size:11px;font-weight:800">${n}</span>
    </button>`;
  }).join('');

  // Dados da aba ativa — aplica filtro de colaborador se selecionado
  const dadosBrutos = _pfTiming[_pfTimingAba] || [];
  const dados = filtroNome
    ? dadosBrutos.filter(r => (r.colaborador||'') === filtroNome)
    : dadosBrutos;

  // KPI rápido da aba
  const totalCom  = dados.filter(r => r.duracao_min != null).length;
  const mediaGeral= totalCom ? dados.reduce((s,r)=>s+(r.duracao_min||0),0)/totalCom : null;
  const minDur    = totalCom ? Math.min(...dados.filter(r=>r.duracao_min!=null).map(r=>r.duracao_min)) : null;
  const maxDur    = totalCom ? Math.max(...dados.filter(r=>r.duracao_min!=null).map(r=>r.duracao_min)) : null;
  const nColab    = new Set(dados.map(r=>r.colaborador).filter(Boolean)).size;

  const kpiBar = `
    <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(140px,1fr));gap:12px;margin-bottom:20px">
      ${[
        ['REGISTROS', dados.length, ''],
        ['COLABORADORES', nColab, ''],
        ['TEMPO MÉDIO', mediaGeral!=null?fmtDur(mediaGeral):'—', ''],
        ['MAIS RÁPIDO', minDur!=null?fmtDur(minDur):'—', 'color:var(--green)'],
        ['MAIS LENTO',  maxDur!=null?fmtDur(maxDur):'—', 'color:var(--red)'],
        _pfTimingAba==='reposicao' ? ['ENCONTRADOS',
          dados.filter(r=>['encontrado','buscado','abastecido'].includes(r.resultado)).length,'color:var(--green)'] : null,
        _pfTimingAba==='reposicao' ? ['NÃO ENCONTR.',
          dados.filter(r=>['nao_encontrado','protocolo'].includes(r.resultado)).length,'color:var(--red)'] : null,
      ].filter(Boolean).map(([lbl,val,sty])=>`
        <div style="background:var(--surface2);border-radius:10px;padding:12px 14px">
          <div style="font-size:11px;font-weight:800;color:var(--text3);letter-spacing:.6px;margin-bottom:4px">${lbl}</div>
          <div style="font-size:20px;font-weight:900;${sty}">${val}</div>
        </div>`).join('')}
    </div>`;

  // Nota informativa
  const nota = _pfTimingAba==='separacao'
    ? `<div style="display:flex;align-items:center;gap:8px;background:rgba(79,70,229,.08);border:1px solid rgba(79,70,229,.2);border-radius:8px;padding:10px 14px;margin-bottom:16px;font-size:12px;color:var(--accent)">
        ℹ️ Tempo de separação <strong>não inclui</strong> o tempo aguardando reposição de item.
       </div>` : '';

  // Agrupar por colaborador
  const grupos = {};
  dados.forEach(r => {
    const k = r.colaborador || '—';
    if (!grupos[k]) grupos[k] = [];
    grupos[k].push(r);
  });

  let tabelasHtml = '';
  if (!Object.keys(grupos).length) {
    tabelasHtml = `<div style="text-align:center;padding:48px 24px;color:var(--text3)">
      <div style="font-size:32px;margin-bottom:10px">${abaAtual.icon}</div>
      <div style="font-size:13px;font-weight:700">Nenhum registro de ${abaAtual.label} no período</div>
    </div>`;
  } else {
    const TH = `padding:8px 14px;font-size:11px;font-weight:800;color:var(--text3);letter-spacing:.6px;text-transform:uppercase;`;

    Object.entries(grupos).sort(([a],[b])=>a.localeCompare(b)).forEach(([nome, rows]) => {
      const nCom  = rows.filter(r=>r.duracao_min!=null).length;
      const media = nCom ? rows.reduce((s,r)=>s+(r.duracao_min||0),0)/nCom : null;

      // cabeçalho do colaborador — card com gradiente sutil
      let statsExtra = '';
      if (_pfTimingAba === 'reposicao') {
        const enc    = rows.filter(r=>['encontrado','buscado','abastecido'].includes(r.resultado)).length;
        const naoEnc = rows.filter(r=>['nao_encontrado','protocolo'].includes(r.resultado)).length;
        statsExtra = `
          <div style="font-size:11px"><b style="color:var(--green)">${enc}</b> encontrado(s)</div>
          <div style="font-size:11px"><b style="color:var(--red)">${naoEnc}</b> não encontrado(s)</div>`;
      }

      const linhas = rows.map((r,i) => {
        const dataFmt = r.data ? (()=>{const[y,m,d]=r.data.split('-');return`${d}/${m}`;})() : '';
        let extraCells = '';
        if (_pfTimingAba === 'reposicao') {
          const resMap = {encontrado:'Enc',buscado:'Enc',abastecido:'Abast',nao_encontrado:'NE',protocolo:'Proto'};
          extraCells = `
            <td style="padding:8px 14px;text-align:center;font-size:13px">${resMap[r.resultado]||'?'}</td>
            <td style="padding:8px 14px;max-width:200px">
              <div style="font-size:11px;font-weight:700;color:var(--text3)">${pfEsc(r.codigo||'')}</div>
              <div style="font-size:11px;color:var(--text);overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${pfEsc(r.descricao||'')}">${pfEsc((r.descricao||'').slice(0,35))}</div>
            </td>`;
        } else if (_pfTimingAba === 'separacao' || _pfTimingAba === 'checkout' || _pfTimingAba === 'embalagem') {
          extraCells = `
            <td style="padding:8px 14px;text-align:right;font-size:12px;font-weight:700;color:var(--info)">${r.total_itens ?? '—'}</td>
            <td style="padding:8px 14px;text-align:right;font-size:12px;color:var(--amber)">${r.skus ?? '—'}</td>`;
        }
        const bg = i%2===0 ? 'transparent' : 'rgba(39,39,42,.5)';
        return `<tr style="background:${bg}">
          <td style="padding:8px 14px;font-size:12px;font-weight:700;color:var(--text)">${pfEsc(r.numero_pedido||'—')}</td>
          <td style="padding:8px 14px;font-size:11px;color:var(--text3)">${dataFmt}</td>
          <td style="padding:8px 14px;font-size:12px;color:var(--text);font-weight:600">${fmtHora(r.iniciado_em)}</td>
          <td style="padding:8px 14px;font-size:12px;color:var(--text);font-weight:600">${fmtHora(r.concluido_em)}</td>
          ${extraCells}
          <td style="padding:8px 14px;text-align:right">${badgeDur(r.duracao_min)}</td>
        </tr>`;
      }).join('');

      const extraTh = _pfTimingAba==='reposicao'
        ? `<th style="${TH}text-align:center">RESULT.</th><th style="${TH}">ITEM</th>`
        : ['separacao','checkout','embalagem'].includes(_pfTimingAba)
        ? `<th style="${TH}text-align:right">ITENS</th><th style="${TH}text-align:right">SKUs</th>`
        : '';

      tabelasHtml += `
        <div class="card" style="padding:0;overflow:hidden;margin-bottom:16px">
          <div style="background:var(--surface2);border-bottom:1px solid var(--border);padding:14px 18px;display:flex;align-items:center;gap:16px;flex-wrap:wrap">
            <div>
              <div style="font-size:14px;font-weight:800;color:var(--text)">${pfEsc(nome)}</div>
              <div style="font-size:11px;color:var(--text3);margin-top:2px">${rows.length} registro(s)</div>
            </div>
            <div style="display:flex;gap:16px;margin-left:auto;flex-wrap:wrap;align-items:center">
              ${statsExtra}
              ${media!=null ? `<div style="background:rgba(79,70,229,.12);border:1px solid rgba(79,70,229,.3);border-radius:20px;padding:4px 14px;color:var(--accent);font-size:12px;font-weight:700">⌀ ${fmtDur(media)}</div>` : ''}
            </div>
          </div>
          <div style="overflow-x:auto">
            <table style="width:100%;border-collapse:collapse">
              <thead style="background:var(--surface2);border-bottom:1px solid var(--border)">
                <tr>
                  <th style="${TH}text-align:left">PEDIDO</th>
                  <th style="${TH}">DATA</th>
                  <th style="${TH}">INÍCIO</th>
                  <th style="${TH}">FIM</th>
                  ${extraTh}
                  <th style="${TH}text-align:right">DURAÇÃO</th>
                </tr>
              </thead>
              <tbody>${linhas}</tbody>
            </table>
          </div>
        </div>`;
    });
  }

  wrap.innerHTML = `
    <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:20px">${subAbas}</div>
    ${nota}
    ${kpiBar}
    ${tabelasHtml}`;
}

function pfSwitchAba(id) {
  _pfTimingAba = id;
  pfRenderTiming();  // filtroNome vem do dropdown automaticamente
}

// ── Aba Ocorrências ────────────────────────────────────────────────────────
let _pfOcorrencias = [];

const OC_TIPOS = {
  processo_errado:      { label: 'Processo Errado',          icon: '',  cor: 'var(--amber)' },
  absenteismo:          { label: 'Absenteísmo',              icon: '',  cor: 'var(--red)' },
  conduta_inapropriada: { label: 'Conduta Inapropriada',     icon: '',  cor: 'var(--red)' },
  atraso:               { label: 'Atraso',                   icon: '⏰',  cor: 'var(--orange)' },
  descumprimento_norma: { label: 'Descumprimento de Norma',  icon: '',  cor: 'var(--indigo)' },
  qualidade:            { label: 'Problema de Qualidade',    icon: '',  cor: '#db2777' }, // rosa — sem token equivalente no app
  outro:                { label: 'Outro',                    icon: '',  cor: 'var(--text3)' },
};

const OC_GRAVIDADE = {
  leve:     { label: 'Leve',     bg: 'rgba(87,185,129,.12)',  cor: 'var(--green)' },
  moderada: { label: 'Moderada', bg: 'rgba(224,168,62,.12)',  cor: 'var(--amber)' },
  grave:    { label: 'Grave',    bg: 'rgba(201,82,79,.12)',   cor: 'var(--red)' },
};

async function pfCarregarOcorrencias() {
  const wrap = document.getElementById('pf-ocorrencias-wrap');
  if (!wrap) return;
  const ini   = document.getElementById('pf-ini')?.value   || '';
  const fim   = document.getElementById('pf-fim')?.value   || '';
  const colab = document.getElementById('pf-colab')?.value || '';

  wrap.innerHTML = pfRenderOcorrenciasUI([], true);

  const qs = new URLSearchParams();
  if (ini)   qs.set('ini', ini);
  if (fim)   qs.set('fim', fim);
  if (colab) qs.set('colaborador', colab);
  qs.set('_', Date.now());

  const dados = await apiFetch(`/performance/ocorrencias?${qs}`);
  _pfOcorrencias = Array.isArray(dados) ? dados : [];
  wrap.innerHTML = pfRenderOcorrenciasUI(_pfOcorrencias, false);
}

function pfRenderOcorrenciasUI(lista, carregando) {
  const ini   = document.getElementById('pf-ini')?.value   || '';
  const fim   = document.getElementById('pf-fim')?.value   || '';
  const fmtDt = d => { if (!d) return ''; const [y,m,dd]=d.split('-'); return `${dd}/${m}/${y}`; };

  const tiposOpts = Object.entries(OC_TIPOS).map(([v,{label}])=>`<option value="${v}">${label}</option>`).join('');
  const gravsOpts = Object.entries(OC_GRAVIDADE).map(([v,{label}])=>`<option value="${v}">${label}</option>`).join('');
  const usuariosOpts = _pfUsuarios.map(u=>`<option value="${pfEsc(u.nome)}">${pfEsc(u.nome)}</option>`).join('');

  const INP = 'width:100%;padding:10px 12px;background:var(--surface);border:1.5px solid var(--border);border-radius:10px;color:var(--text);font-size:14px;outline:none;box-sizing:border-box';
  const LBL = 'display:block;font-size:12px;font-weight:700;color:var(--text);margin-bottom:6px';

  // Formulário de registro
  const form = `
    <div class="card" style="padding:24px;margin-bottom:24px;border:1.5px solid var(--border)">
      <div style="display:flex;align-items:center;gap:10px;margin-bottom:20px">
        
        <div>
          <div style="font-size:15px;font-weight:800;color:var(--text)">Registrar Ocorrência</div>
          <div style="font-size:12px;color:var(--text3);margin-top:2px">Registre faltas, processos errados, condutas ou ausências de colaboradores</div>
        </div>
      </div>

      <div style="display:grid;grid-template-columns:1fr 1fr;gap:16px;margin-bottom:16px" class="pf-grid-2">
        <div>
          <label style="${LBL}">Colaborador <span style="color:var(--red)">*</span></label>
          <select id="oc-colab" style="${INP}">
            <option value="">— Selecione o colaborador —</option>${usuariosOpts}
          </select>
        </div>
        <div>
          <label style="${LBL}">Tipo de Ocorrência <span style="color:var(--red)">*</span></label>
          <select id="oc-tipo" style="${INP}">
            <option value="">— Selecione o tipo —</option>${tiposOpts}
          </select>
        </div>
        <div>
          <label style="${LBL}">Gravidade</label>
          <select id="oc-grav" style="${INP}">
            ${gravsOpts}
          </select>
        </div>
        <div>
          <label style="${LBL}">Data da ocorrência <span style="color:var(--red)">*</span></label>
          <input type="date" id="oc-data" value="${new Date().toISOString().slice(0,10)}" style="${INP}">
        </div>
        <div>
          <label style="${LBL}">Turno</label>
          <select id="oc-turno" style="${INP}">
            <option value="">— Selecione o turno —</option>
            <option value="Manha">Manhã</option>
            <option value="Tarde">Tarde</option>
            <option value="Noite">Noite</option>
          </select>
        </div>
      </div>

      <div style="margin-bottom:20px">
        <label style="${LBL}">Descrição / O que aconteceu <span style="color:var(--red)">*</span></label>
        <textarea id="oc-desc" rows="4"
          placeholder="Descreva com detalhes o que ocorreu: local, horário, o que foi feito de errado, impacto na operação..."
          style="${INP}resize:vertical;font-family:inherit;line-height:1.5"></textarea>
      </div>

      <button onclick="pfSalvarOcorrencia()"
        style="background:var(--accent);color:#fff;border:none;border-radius:10px;padding:12px 24px;font-size:14px;font-weight:700;cursor:pointer;display:flex;align-items:center;gap:8px">
        Registrar Ocorrência
      </button>
    </div>`;

  // Lista de ocorrências
  if (carregando) {
    return form + `<div style="text-align:center;padding:32px;color:var(--text3)">Carregando...</div>`;
  }

  // Totais por tipo
  const contTipo = {};
  const contGrav = {};
  lista.forEach(o => {
    contTipo[o.tipo] = (contTipo[o.tipo]||0) + 1;
    contGrav[o.gravidade] = (contGrav[o.gravidade]||0) + 1;
  });

  const kpis = lista.length === 0 ? '' : `
    <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(160px,1fr));gap:14px;margin-bottom:24px">
      <div style="background:var(--surface2);border:1px solid var(--border);border-radius:12px;padding:16px 18px">
        <div style="font-size:11px;font-weight:700;color:var(--text3);margin-bottom:6px">Total de Ocorrências</div>
        <div style="font-size:32px;font-weight:900;color:var(--text)">${lista.length}</div>
      </div>
      ${Object.entries(contGrav).map(([g,n])=>{const gc=OC_GRAVIDADE[g]||{cor:'var(--text3)',bg:'var(--surface2)',label:g};return`
      <div style="background:var(--surface2);border:1px solid var(--border);border-radius:12px;padding:16px 18px">
        <div style="font-size:11px;font-weight:700;color:${gc.cor};margin-bottom:6px">${gc.label}</div>
        <div style="font-size:32px;font-weight:900;color:var(--text)">${n}</div>
      </div>`;}).join('')}
    </div>`;

  const rows = lista.length === 0
    ? `<div style="text-align:center;padding:48px;color:var(--text3)">
        
        <div style="font-size:13px;font-weight:700">Nenhuma ocorrência no período</div>
       </div>`
    : lista.map(o => {
        const t  = OC_TIPOS[o.tipo]    || { icon:'', label: o.tipo,      cor:'var(--text3)' };
        const g  = OC_GRAVIDADE[o.gravidade] || { label: o.gravidade, bg:'var(--surface2)', cor:'var(--text3)' };
        const tu = { Manha:'Manhã', Tarde:'Tarde', Noite:'Noite' }[o.turno] || o.turno || '—';
        // Borda esquerda colorida pela gravidade
        const bordaGrav = { leve:'var(--green)', moderada:'var(--amber)', grave:'var(--red)' }[o.gravidade] || 'var(--text3)';
        return `
          <div style="background:var(--surface);border:1.5px solid var(--border);border-left:4px solid ${bordaGrav};border-radius:12px;padding:18px 20px;margin-bottom:14px">
            <div style="display:flex;align-items:flex-start;gap:14px;flex-wrap:wrap">
              <div style="flex:1;min-width:200px">
                <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:8px">
                  <span style="font-size:20px">${t.icon}</span>
                  <span style="font-size:15px;font-weight:800;color:var(--text)">${pfEsc(o.colaborador_nome)}</span>
                  <span style="background:${g.bg};color:${g.cor};border-radius:20px;padding:3px 12px;font-size:12px;font-weight:700">${g.label}</span>
                  <span style="background:var(--surface2);border:1px solid var(--border);color:${t.cor};border-radius:20px;padding:3px 12px;font-size:12px;font-weight:700">${t.label}</span>
                </div>
                <div style="font-size:14px;color:var(--text);line-height:1.5;margin-bottom:8px">${pfEsc(o.descricao)}</div>
                <div style="font-size:12px;color:var(--text3)">
                  ${fmtDt(o.data)} &nbsp;·&nbsp; ${tu} &nbsp;·&nbsp; Registrado por: <b style="color:var(--text2)">${pfEsc(o.supervisor_nome)}</b>
                </div>
              </div>
              <button onclick="pfExcluirOcorrencia(${o.id})"
                style="background:none;border:1.5px solid var(--border);border-radius:8px;padding:8px 12px;color:var(--text3);font-size:14px;cursor:pointer;flex-shrink:0"
                title="Excluir ocorrência">Excluir</button>
            </div>
          </div>`;
      }).join('');

  return form + kpis + `
    <div style="font-size:13px;font-weight:700;color:var(--text);margin-bottom:14px">
      Ocorrências Registradas${lista.length ? ` — ${lista.length} no período` : ''}
    </div>
    ${rows}`;
}

async function pfSalvarOcorrencia() {
  const colaborador_nome = document.getElementById('oc-colab')?.value;
  const tipo             = document.getElementById('oc-tipo')?.value;
  const gravidade        = document.getElementById('oc-grav')?.value || 'leve';
  const descricao        = document.getElementById('oc-desc')?.value?.trim();
  const data             = document.getElementById('oc-data')?.value;
  const turno            = document.getElementById('oc-turno')?.value || '';

  if (!colaborador_nome) { pfToast('Selecione o colaborador.','aviso'); return; }
  if (!tipo)             { pfToast('Selecione o tipo de ocorrência.','aviso'); return; }
  if (!descricao)        { pfToast('Preencha a descrição.','aviso'); return; }
  if (!data)             { pfToast('Informe a data.','aviso'); return; }

  const r = await apiFetch('/performance/ocorrencias', {
    method:'POST', headers:{'Content-Type':'application/json'},
    body: JSON.stringify({ colaborador_nome, tipo, gravidade, descricao, data, turno })
  });
  if (r) {
    pfToast('Ocorrência registrada!','sucesso');
    pfCarregarOcorrencias();
  }
}

async function pfExcluirOcorrencia(id) {
  if (!confirm('Excluir esta ocorrência? Ação não pode ser desfeita.')) return;
  const r = await apiFetch(`/performance/ocorrencias/${id}`, { method:'DELETE' });
  if (r) { pfToast('Ocorrência excluída.','sucesso'); pfCarregarOcorrencias(); }
}

// ── Exportar Excel ─────────────────────────────────────────────────────────
// ── Análise do turno (pontos de atenção) — regras simples sobre os dados já carregados ──
function pfGerarInsights() {
  const insights = [];
  const colab = _pfDados?.colaboradores || [];
  const comTempo = colab.filter(c => c.tempo_medio_min != null);

  if (comTempo.length >= 2) {
    const ordenado = [...comTempo].sort((a,b) => a.tempo_medio_min - b.tempo_medio_min);
    const rapido = ordenado[0], lento = ordenado[ordenado.length-1];
    if (lento.tempo_medio_min > rapido.tempo_medio_min * 1.5) {
      insights.push(`${pfEsc(lento.nome)} levou em média ${pfFmtTempo(lento.tempo_medio_min)} por pedido — cerca de ${(lento.tempo_medio_min/rapido.tempo_medio_min).toFixed(1)}x mais que ${pfEsc(rapido.nome)} (${pfFmtTempo(rapido.tempo_medio_min)}). Vale entender se foi complexidade dos pedidos recebidos ou dificuldade pontual.`);
    }
  }

  const totPed = colab.reduce((s,c) => s + (c.pedidos||0), 0);
  const totRep = colab.reduce((s,c) => s + (c.reposicoes||0), 0);
  if (totPed > 0) {
    const repPct = Math.round((totRep/totPed)*100);
    if (repPct > 40) insights.push(`${repPct}% dos pedidos precisaram de reposição de estoque — indica ruptura frequente nesse período. Vale revisar quais SKUs mais geraram falta.`);
  }

  const ck = _pfDados?.checkout;
  if (ck && (ck.concluidos + ck.pendentes) > 0) {
    const pctPend = Math.round((ck.pendentes/(ck.concluidos+ck.pendentes))*100);
    if (pctPend > 30) insights.push(`Checkout com ${ck.pendentes} pedido(s) pendente(s) (${pctPend}% do total do período) — pode estar represando a saída dos pedidos.`);
  }

  const emb = _pfDados?.embalagem;
  if (emb && (emb.concluidos + emb.pendentes) > 0) {
    const pctPend = Math.round((emb.pendentes/(emb.concluidos+emb.pendentes))*100);
    if (pctPend > 30) insights.push(`Embalagem com ${emb.pendentes} pedido(s) pendente(s) (${pctPend}% do total do período) — candidata a gargalo do turno.`);
  }

  const semTempo = colab.filter(c => c.tempo_medio_min == null).length;
  if (semTempo > 0) insights.push(`${semTempo} colaborador(es) sem tempo de separação registrado — verifique se estão batendo início/fim corretamente no app.`);

  if (!insights.length) insights.push('Nenhum ponto crítico identificado automaticamente para o período selecionado — operação dentro do esperado.');
  return insights;
}

function pfAbrirAnalisePdf() {
  if (!_pfDados) { pfToast('Carregue os dados antes de gerar a análise.', 'aviso'); return; }
  const ini   = document.getElementById('pf-ini')?.value || '';
  const fim   = document.getElementById('pf-fim')?.value || '';
  const turno = document.getElementById('pf-turno')?.value || '';
  const turnoLabel = { Manha:'Manhã', Tarde:'Tarde', Noite:'Noite' }[turno] || 'Todos';

  const colab      = _pfDados.colaboradores || [];
  const totPed     = colab.reduce((s,c) => s + (c.pedidos||0), 0);
  const totItens   = colab.reduce((s,c) => s + (c.itens||0), 0);
  const totRep     = colab.reduce((s,c) => s + (c.reposicoes||0), 0);
  const totSkus    = _pfDados.total_skus || 0;
  const totRuas    = new Set((_pfDados.ruas||[]).map(r => r.rua)).size;
  const comTempo   = colab.filter(c => c.tempo_medio_min != null);
  const tempoMedio = comTempo.length ? comTempo.reduce((s,c) => s+c.tempo_medio_min, 0) / comTempo.length : null;
  const ck  = _pfDados.checkout  || {};
  const emb = _pfDados.embalagem || {};
  const rep = _pfDados.reposicao || {};
  const insights = pfGerarInsights();

  const linha = (label, val) => `<tr><td style="padding:6px 10px;color:#555;font-size:12px">${label}</td><td style="padding:6px 10px;text-align:right;font-weight:700;font-size:12px">${val}</td></tr>`;

  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Análise do Turno</title>
  <style>
    body{font-family:Arial,Helvetica,sans-serif;color:#1a1a1a;padding:32px;max-width:800px;margin:0 auto}
    h1{font-size:20px;margin-bottom:2px}
    .sub{color:#666;font-size:12px;margin-bottom:24px}
    h2{font-size:14px;margin:24px 0 8px;border-bottom:2px solid #4f46e5;padding-bottom:4px}
    table{width:100%;border-collapse:collapse;margin-bottom:8px}
    tr{border-bottom:1px solid #eee}
    ul{padding-left:18px;font-size:13px;line-height:1.7}
    li{margin-bottom:6px}
    .grid{display:grid;grid-template-columns:1fr 1fr;gap:16px}
    .box{border:1px solid #ddd;border-radius:8px;padding:12px}
    .box h3{font-size:11px;text-transform:uppercase;letter-spacing:.5px;color:#888;margin:0 0 4px}
    @media print{ body{padding:12px} }
  </style></head><body>
    <h1>Análise de Performance — Logística</h1>
    <div class="sub">Período: ${ini||'—'} a ${fim||'—'} · Turno: ${turnoLabel} · Gerado em ${new Date().toLocaleString('pt-BR')}</div>

    <h2>Resumo geral — todo o processo</h2>
    <div class="grid">
      <div class="box"><h3>Separação</h3><table>
        ${linha('Pedidos separados', pfFmtN(totPed))}
        ${linha('Itens separados', pfFmtN(totItens))}
        ${linha('SKUs (total)', pfFmtN(totSkus))}
        ${linha('Ruas percorridas (total)', pfFmtN(totRuas))}
        ${linha('Tempo médio de separação', tempoMedio!=null ? pfFmtTempo(tempoMedio) : '—')}
        ${linha('Colaboradores', colab.length)}
      </table></div>
      <div class="box"><h3>Reposição</h3><table>
        ${linha('Reposições geradas', pfFmtN(totRep))}
        ${linha('Tempo médio de resolução', rep.tempo_medio_min!=null ? pfFmtTempo(rep.tempo_medio_min) : '—')}
      </table></div>
      <div class="box"><h3>Checkout</h3><table>
        ${linha('Pedidos concluídos / pendentes', `${ck.concluidos||0} / ${ck.pendentes||0}`)}
        ${linha('Itens conferidos', pfFmtN(ck.itens||0))}
        ${linha('Tempo médio', ck.tempo_medio_min!=null ? pfFmtTempo(ck.tempo_medio_min) : '—')}
      </table></div>
      <div class="box"><h3>Embalagem</h3><table>
        ${linha('Pedidos concluídos / pendentes', `${emb.concluidos||0} / ${emb.pendentes||0}`)}
        ${linha('Itens embalados', pfFmtN(emb.itens||0))}
        ${linha('Tempo médio', emb.tempo_medio_min!=null ? pfFmtTempo(emb.tempo_medio_min) : '—')}
      </table></div>
    </div>

    <h2>Pontos de atenção</h2>
    <ul>${insights.map(i => `<li>${i}</li>`).join('')}</ul>

    <h2>Por colaborador (separação)</h2>
    <table>
      <tr style="border-bottom:2px solid #333;font-size:11px;text-transform:uppercase;color:#666">
        <td style="padding:6px 10px">Nome</td><td style="padding:6px 10px;text-align:right">Pedidos</td>
        <td style="padding:6px 10px;text-align:right">Itens</td><td style="padding:6px 10px;text-align:right">Reposições</td>
        <td style="padding:6px 10px;text-align:right">Tempo médio</td>
      </tr>
      ${colab.map(c => `<tr>
        <td style="padding:6px 10px;font-size:12px">${pfEsc(c.nome||'—')}</td>
        <td style="padding:6px 10px;text-align:right;font-size:12px">${c.pedidos||0}</td>
        <td style="padding:6px 10px;text-align:right;font-size:12px">${c.itens||0}</td>
        <td style="padding:6px 10px;text-align:right;font-size:12px">${c.reposicoes||0}</td>
        <td style="padding:6px 10px;text-align:right;font-size:12px">${c.tempo_medio_min!=null ? pfFmtTempo(c.tempo_medio_min) : '—'}</td>
      </tr>`).join('')}
    </table>

    <div style="margin-top:28px;text-align:center;color:#999;font-size:11px">Gerado automaticamente pelo WMS Miess — análise baseada em regras simples sobre os dados do período, não substitui avaliação humana.</div>
    <script>window.onload = () => setTimeout(() => window.print(), 300);<\/script>
  </body></html>`;

  const w = window.open('', '_blank');
  if (!w) { pfToast('Habilite pop-ups no navegador para gerar a análise.', 'aviso'); return; }
  w.document.write(html);
  w.document.close();
}

function pfExportarExcel() {
  const ini = document.getElementById('pf-ini')?.value || '';
  const fim = document.getElementById('pf-fim')?.value || '';
  const fmtHora = v => { if (!v) return ''; return v.includes('T') ? v.slice(11,16) : v.slice(0,5); };
  const fmtData = d => { if (!d) return ''; const [y,m,dd]=d.split('-'); return `${dd}/${m}/${y}`; };

  // Na aba Ocorrências → exporta lista de ocorrências
  if (_pfAbaAtiva === 'ocorrencias') {
    if (!_pfOcorrencias.length) { pfToast('Nenhuma ocorrência para exportar.','aviso'); return; }
    const cols = ['Data','Colaborador','Tipo','Gravidade','Turno','Descrição','Registrado por'];
    const tipoLabel = v => OC_TIPOS[v]?.label || v;
    const gravLabel = v => OC_GRAVIDADE[v]?.label || v;
    const turnoLabel = v => ({ Manha:'Manhã', Tarde:'Tarde', Noite:'Noite' }[v] || v || '—');
    const rows = _pfOcorrencias.map(o => [
      fmtData(o.data), o.colaborador_nome, tipoLabel(o.tipo), gravLabel(o.gravidade),
      turnoLabel(o.turno), o.descricao, o.supervisor_nome
    ]);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([cols, ...rows]), 'Ocorrências');
    XLSX.writeFile(wb, `ocorrencias_${(ini||'').replace(/-/g,'')}${fim?'-'+(fim).replace(/-/g,''):''}.xlsx`);
    pfToast('Excel exportado!','sucesso');
    return;
  }

  // Na aba Ranking Bonificação → exporta a nota calculada por colaborador
  if (_pfAbaAtiva === 'ranking') {
    if (!_pfRanking.length) { pfToast('Nenhum dado de ranking para exportar.','aviso'); return; }
    const cols = ['Setor','Colaborador','% Meta','Ocorrências','Desconto','Nota','Faixa'];
    const rows = [..._pfRanking]
      .sort((a,b) => (PF_PERFIL_LABEL[a.perfil]||a.perfil).localeCompare(PF_PERFIL_LABEL[b.perfil]||b.perfil) || b.nota - a.nota)
      .map(r => [PF_PERFIL_LABEL[r.perfil]||r.perfil, r.nome, r.pct!=null?r.pct+'%':'', r.qtdOcorr||0, r.desconto||0, r.nota, r.faixa]);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([cols, ...rows]), 'Ranking');
    XLSX.writeFile(wb, `ranking-bonificacao_${(ini||'').replace(/-/g,'')}${fim?'-'+(fim).replace(/-/g,''):''}.xlsx`);
    pfToast('Excel exportado!','sucesso');
    return;
  }

  // Na aba Tempos → exporta pedido a pedido
  if (_pfAbaAtiva === 'tempos' && _pfTiming) {
    const ABAS_EXP = [
      { id:'separacao', label:'Separação',
        cols:['Colaborador','Pedido','Data','Início','Fim','Duração (min)','Total Itens','SKUs'],
        row: r => [r.colaborador||'', r.numero_pedido||'', fmtData(r.data), fmtHora(r.iniciado_em), fmtHora(r.concluido_em), r.duracao_min??'', r.total_itens??'', r.skus??''] },
      { id:'reposicao', label:'Reposição',
        cols:['Colaborador','Pedido','Data','Início','Fim','Duração (min)','Resultado','Código','Descrição'],
        row: r => [r.colaborador||'', r.numero_pedido||'', fmtData(r.data), fmtHora(r.iniciado_em), fmtHora(r.concluido_em), r.duracao_min??'', r.resultado||'', r.codigo||'', r.descricao||''] },
      { id:'checkout', label:'Checkout',
        cols:['Colaborador','Pedido','Data','Início','Fim','Total Itens','SKUs','Duração (min)'],
        row: r => [r.colaborador||'', r.numero_pedido||'', fmtData(r.data), fmtHora(r.iniciado_em), fmtHora(r.concluido_em), r.total_itens??'', r.skus??'', r.duracao_min??''] },
      { id:'embalagem', label:'Embalagem',
        cols:['Colaborador','Pedido','Data','Início','Fim','Total Itens','SKUs','Duração (min)'],
        row: r => [r.colaborador||'', r.numero_pedido||'', fmtData(r.data), fmtHora(r.iniciado_em), fmtHora(r.concluido_em), r.total_itens??'', r.skus??'', r.duracao_min??''] },
    ];
    const wb = XLSX.utils.book_new();
    let temDados = false;
    ABAS_EXP.forEach(({ id, label, cols, row }) => {
      const rows = _pfTiming[id] || [];
      if (!rows.length) return;
      temDados = true;
      XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([cols, ...rows.map(row)]), label);
    });
    if (!temDados) { pfToast('Nenhum dado de tempo para exportar.','aviso'); return; }
    XLSX.writeFile(wb, `tempos-por-pedido_${(ini||'').replace(/-/g,'')}${fim?'-'+(fim).replace(/-/g,''):''}.xlsx`);
    pfToast('Excel exportado!','sucesso');
    return;
  }

  // Aba Resumo → exporta agregado por colaborador
  const colab = _pfFiltrados?.length ? _pfFiltrados : _pfDados?.colaboradores;
  if (!colab?.length) { pfToast('Sem dados para exportar.','aviso'); return; }

  const nomeAtualExp = document.getElementById('pf-colab')?.value || '';
  const fmtTurno = v => v === 'Manha' ? 'Manhã' : (v || '');

  const abaResumo = [
    ['#','Colaborador','Turno','Pedidos','Itens','SKUs','Reposições','Itens/Ped','Tempo Médio (min)'],
    ...colab.map((c,i) => [
      i+1, c.nome, fmtTurno(c.turno),
      c.pedidos, c.itens, c.skus, c.reposicoes,
      c.pedidos > 0 ? parseFloat((c.itens/c.pedidos).toFixed(1)) : 0,
      c.tempo_medio_min != null ? parseFloat(c.tempo_medio_min.toFixed(1)) : '',
    ])
  ];

  const pcdSrc = (_pfDados?.por_colab_dia || []);
  const pcdFilt = nomeAtualExp ? pcdSrc.filter(r => r.colaborador === nomeAtualExp) : pcdSrc;
  const abaDia2 = [
    ['Data','Colaborador','Turno','Pedidos','Itens','SKUs','Ruas','Itens/Ped','Itens/Rua','Tempo Médio (min)'],
    ...pcdFilt.map(r => {
      const ped = r.pedidos || 0;
      const it  = r.itens   || 0;
      const ru  = r.ruas    || 0;
      return [
        fmtData(r.data), r.colaborador, fmtTurno(r.turno),
        ped, it, r.skus ?? '', ru,
        ped > 0 ? parseFloat((it/ped).toFixed(1)) : '',
        ru  > 0 ? parseFloat((it/ru).toFixed(1))  : '',
        r.tempo_medio != null ? parseFloat(r.tempo_medio) : '',
      ];
    })
  ];

  const ruasSrc = (_pfDados?.ruas || []);
  const ruasFilt = nomeAtualExp ? ruasSrc.filter(r => r.nome === nomeAtualExp) : ruasSrc;
  const ruasAgg = (() => {
    const m = {};
    ruasFilt.forEach(r => {
      const k = `${r.nome}||${r.rua}`;
      if (!m[k]) m[k] = { colaborador: r.nome, rua: r.rua, itens: 0, pedidos: 0 };
      m[k].itens   += r.itens   || 0;
      m[k].pedidos += r.pedidos || 0;
    });
    return Object.values(m).sort((a,b) => b.itens - a.itens);
  })();
  const abaRuas = [
    ['Colaborador','Rua','Itens','Pedidos','Itens/Pedido'],
    ...ruasAgg.map(r => [
      r.colaborador, r.rua, r.itens, r.pedidos,
      r.pedidos > 0 ? parseFloat((r.itens/r.pedidos).toFixed(1)) : '',
    ])
  ];

  const abaDia = [
    ['Data','Pedidos','Itens'],
    ...(_pfDados?.por_dia||[]).map(r => [fmtData(r.data), r.pedidos, r.itens])
  ];

  const filtrarSetor = rows => nomeAtualExp ? (rows||[]).filter(r => r.nome === nomeAtualExp) : (rows||[]);
  const abaCheckout = [
    ['Colaborador','Concluídos','Pendentes','Itens','Tempo Médio (min)'],
    ...filtrarSetor(_pfDados?.checkout_colaboradores).map(r => [
      r.nome, r.concluidos, r.pendentes, r.itens ?? '',
      r.tempo_medio_min != null ? parseFloat(r.tempo_medio_min.toFixed(1)) : '',
    ])
  ];
  const abaEmbalagem = [
    ['Colaborador','Concluídos','Pendentes','Itens','Tempo Médio (min)'],
    ...filtrarSetor(_pfDados?.embalagem_colaboradores).map(r => [
      r.nome, r.concluidos, r.pendentes, r.itens ?? '',
      r.tempo_medio_min != null ? parseFloat(r.tempo_medio_min.toFixed(1)) : '',
    ])
  ];
  const abaReposicao = [
    ['Colaborador','Concluídos','Pendentes','Tempo Médio (min)'],
    ...filtrarSetor(_pfDados?.reposicao_colaboradores).map(r => [
      r.nome, r.concluidos, r.pendentes,
      r.tempo_medio_min != null ? parseFloat(r.tempo_medio_min.toFixed(1)) : '',
    ])
  ];

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(abaResumo), 'Resumo');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(abaDia2),   'Por Colab-Dia');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(abaRuas),   'Ruas');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(abaDia),    'Por Dia');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(abaCheckout),  'Checkout');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(abaEmbalagem), 'Embalagem');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(abaReposicao), 'Reposição');
  XLSX.writeFile(wb, `performance-separadores_${(ini||'').replace(/-/g,'')}${fim?'-'+(fim).replace(/-/g,''):''}.xlsx`);
  pfToast('Excel exportado!','sucesso');
}

// ── ABA METAS ─────────────────────────────────────────────────────────────
const PF_PERFIL_LABEL = {
  separador: 'Separação',
  checkout:  'Checkout',
  embalador: 'Embalagem',
  repositor: 'Reposição',
};
const PF_PERFIL_UNIDADE = {
  separador: 'pedidos',
  checkout:  'pedidos',
  embalador: 'pedidos',
  repositor: 'SKUs',
};
// Espelha METAS em routes/performance-dash.js — só usado quando não há
// nenhuma sessão registrada no período (para ainda assim mostrar a meta cheia).
const PF_PERFIL_META = {
  separador: 65,
  checkout:  90,
  embalador: 120,
  repositor: 90,
};

// ── Padrões — detecção estatística de sinais por colaborador ───────────────
const PF_NIVEL_INFO = {
  critico:  { label: 'Crítico',  cor: 'var(--red)',   borda: 'var(--red)'   },
  atencao:  { label: 'Atenção',  cor: 'var(--amber)', borda: 'var(--amber)' },
  melhoria: { label: 'Melhora',  cor: 'var(--green)', borda: 'var(--green)' },
  ok:       { label: 'OK',       cor: 'var(--text3)', borda: 'var(--border)' },
};

// ── Eficiência de rota ──────────────────────────────────────────────────────
async function pfCarregarEficienciaRota() {
  const wrap = document.getElementById('pf-rota-wrap');
  if (!wrap) return;
  const ini   = document.getElementById('pf-ini')?.value   || '';
  const fim   = document.getElementById('pf-fim')?.value   || '';
  const turno = document.getElementById('pf-turno')?.value || '';
  wrap.innerHTML = `<div style="text-align:center;padding:48px;color:var(--text3)">Analisando rotas...</div>`;
  const qs = new URLSearchParams({ ini, fim });
  if (turno) qs.set('turno', turno);
  qs.set('_', Date.now());
  const dados = await apiFetch(`/performance/eficiencia-rota?${qs}`);
  wrap.innerHTML = pfRenderEficienciaRota(dados);
}

function pfRenderEficienciaRota(d) {
  if (!d || d.erro) {
    return `<div style="text-align:center;padding:48px;color:var(--text3)">${pfEsc((d && d.erro) || 'Não foi possível calcular a eficiência de rota do período.')}</div>`;
  }
  const t = d.totais || {}, r = d.regras || {};
  const card = (rotulo, valor, sub) => `
    <div style="background:var(--surface2);border:1px solid var(--border);border-radius:12px;padding:16px 18px">
      <div style="font-size:11px;font-weight:700;color:var(--text3);margin-bottom:6px">${rotulo}</div>
      <div style="font-size:28px;font-weight:700;color:var(--text);line-height:1.1">${valor}</div>
      ${sub ? `<div style="font-size:11px;color:var(--text3);margin-top:6px">${sub}</div>` : ''}
    </div>`;
  const seg = s => s == null ? '—' : (s >= 60 ? `${Math.floor(s / 60)}min ${String(s % 60).padStart(2, '0')}s` : `${s}s`);
  const alto = (v, lim) => v > lim ? 'color:var(--red);font-weight:700' : '';
  const kpis = `
    <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(180px,1fr));gap:14px;margin-bottom:18px">
      ${card('Pedidos analisados', t.pedidos_analisados ?? 0, `de ${t.pedidos ?? 0} concluídos no período`)}
      ${card('Caminhada evitável', `${t.caminhada_evitavel_pct ?? 0}%`, `${(t.metros_evitaveis ?? 0).toLocaleString('pt-BR')} m no período (~${t.minutos_evitaveis ?? 0} min a ${String(r.velocidade_m_s ?? 1.1).replace('.', ',')} m/s)`)}
      ${card('Pedidos fora da rota', t.pedidos_fora_rota ?? 0, `rota ideal evitaria mais de ${r.fora_da_rota_pct}%`)}
      ${card('Pedidos com rajada', t.pedidos_com_rajada ?? 0, `${r.rajada_min_itens}+ itens marcados com até ${r.rajada_seg}s entre si`)}
    </div>`;
  const linhasSep = (d.separadores || []).map(s => `
    <tr style="border-top:1px solid var(--border)">
      <td style="padding:10px 12px;font-weight:600">${pfEsc(s.nome)}</td>
      <td style="padding:10px 12px;color:var(--text3)">${pfEsc(PF_LABEL_TURNO[s.turno] || s.turno || '')}</td>
      <td style="padding:10px 12px;text-align:right">${s.pedidos_analisados}<span style="color:var(--text3)"> / ${s.pedidos}</span></td>
      <td style="padding:10px 12px;text-align:right;${alto(s.caminhada_evitavel_pct, 25)}">${s.caminhada_evitavel_pct}%</td>
      <td style="padding:10px 12px;text-align:right">${s.metros_evitaveis_por_pedido} m <span style="color:var(--text3)">de ${s.metros_por_pedido} m</span></td>
      <td style="padding:10px 12px;text-align:right;${alto(s.pedidos_fora_rota_pct, 40)}">${s.pedidos_fora_rota}<span style="color:var(--text3)">(${s.pedidos_fora_rota_pct}%)</span></td>
      <td style="padding:10px 12px;text-align:right;${alto(s.pedidos_com_rajada_pct, 30)}">${s.pedidos_com_rajada} <span style="color:var(--text3)">(${s.pedidos_com_rajada_pct}%)</span></td>
      <td style="padding:10px 12px;text-align:right;${alto(s.itens_em_rajada_pct, 20)}">${s.itens_em_rajada_pct}%</td>
      <td style="padding:10px 12px;text-align:right">${seg(s.intervalo_mediano_seg)}</td>
    </tr>`).join('');
  const th = (txt, dir) => `<th style="padding:10px 12px;text-align:${dir || 'right'};font-size:11px;font-weight:700;color:var(--text3)">${txt}</th>`;
  const tabelaSep = `
    <div style="background:var(--surface);border:1px solid var(--border);border-radius:12px;overflow-x:auto;margin-bottom:18px">
      <div style="padding:14px 16px;font-size:13px;font-weight:700">Por separador</div>
      <table style="width:100%;border-collapse:collapse;font-size:13px">
        <thead><tr>${th('Separador', 'left')}${th('Turno', 'left')}${th('Pedidos analisados')}${th('Caminhada evitável')}${th('Metros evitáveis por pedido')}${th('Fora da rota')}${th('Com rajada')}${th('Itens em rajada')}${th('Intervalo típico entre itens')}</tr></thead>
        <tbody>${linhasSep || `<tr><td colspan="9" style="padding:24px;text-align:center;color:var(--text3)">Nenhum pedido concluído com hora de marcação neste período.</td></tr>`}</tbody>
      </table>
    </div>`;
  const linhasPior = (d.piores || []).map(p => `
    <tr style="border-top:1px solid var(--border);cursor:pointer" onclick="abrirRastreioPedido('${pfEsc(p.numero)}')" title="Abrir o rastreio deste pedido">
      <td style="padding:10px 12px;font-family:'Space Mono',monospace;font-weight:700;color:var(--accent)">#${pfEsc(p.numero)}</td>
      <td style="padding:10px 12px">${pfEsc(p.nome)}</td>
      <td style="padding:10px 12px;text-align:right">${p.passos}</td>
      <td style="padding:10px 12px;text-align:right;${alto(p.evitavelPct, 25)}">${p.evitavelPct}%</td>
      <td style="padding:10px 12px;text-align:right">${p.metrosEvitaveis} m</td>
      <td style="padding:10px 12px;text-align:right">${p.itens}</td>
      <td style="padding:10px 12px;text-align:right;${p.itensEmRajada ? 'color:var(--red);font-weight:700' : 'color:var(--text3)'}">${p.itensEmRajada}</td>
    </tr>`).join('');
  const tabelaPior = (d.piores || []).length ? `
    <div style="background:var(--surface);border:1px solid var(--border);border-radius:12px;overflow-x:auto;margin-bottom:18px">
      <div style="padding:14px 16px;font-size:13px;font-weight:700">Pedidos mais fora da rota <span style="font-weight:400;color:var(--text3)">· clique para abrir o rastreio</span></div>
      <table style="width:100%;border-collapse:collapse;font-size:13px">
        <thead><tr>${th('Pedido', 'left')}${th('Separador', 'left')}${th('Paradas')}${th('Caminhada evitável')}${th('Metros evitáveis')}${th('Itens marcados')}${th('Itens em rajada')}</tr></thead>
        <tbody>${linhasPior}</tbody>
      </table>
    </div>` : '';
  const nota = `
    <div style="padding:12px 14px;background:var(--surface2);border-radius:8px;font-size:12px;color:var(--text3);line-height:1.6">
      <b style="color:var(--text2)">Como ler.</b> Caminhada evitável compara a ordem real em que os itens foram marcados com a melhor ordem para os mesmos endereços, usando as distâncias em metros do Estoque 3D (caminho pelas ruas do galpão). O mapa do rastreio usa um desenho esquemático, por isso os percentuais dele podem diferir.
      Rajada é quando ${r.rajada_min_itens} ou mais itens seguidos são marcados com até ${r.rajada_seg} segundos entre um e outro, sinal de marcação sem passar pelo endereço. Fica vermelho acima de 25% (caminhada), 40% (pedidos fora da rota), 30% (pedidos com rajada) e 20% (itens em rajada).
      É um indicador para investigar, não prova de erro: pedido em lote, item bloqueado ou corredor ocupado também alteram a ordem. Só entram pedidos com ${r.min_passos}+ paradas distintas; o intervalo típico ignora pausas acima de 30 minutos.
    </div>`;
  return kpis + tabelaSep + tabelaPior + nota;
}

async function pfCarregarPadroes() {
  const wrap = document.getElementById('pf-padroes-wrap');
  if (!wrap) return;
  const ini   = document.getElementById('pf-ini')?.value   || '';
  const fim   = document.getElementById('pf-fim')?.value   || '';
  const turno = document.getElementById('pf-turno')?.value || '';

  wrap.innerHTML = `<div style="text-align:center;padding:48px;color:var(--text3)">Analisando padrões...</div>`;

  const qs = new URLSearchParams({ ini, fim });
  if (turno) qs.set('turno', turno);
  qs.set('_', Date.now());

  const dados = await apiFetch(`/performance/padroes?${qs}`);
  wrap.innerHTML = pfRenderPadroesUI(dados);
}

function pfRenderPadroesUI(dados) {
  if (!dados || dados.erro) {
    return `<div style="text-align:center;padding:48px;color:var(--text3)">Não foi possível calcular os padrões do período.</div>`;
  }

  const resumo = dados.resumo || { total_avaliado: 0, criticos: 0, atencao: 0 };
  const kpis = `
    <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(160px,1fr));gap:14px;margin-bottom:20px">
      <div style="background:var(--surface2);border:1px solid var(--border);border-radius:12px;padding:16px 18px">
        <div style="font-size:11px;font-weight:700;color:var(--text3);margin-bottom:6px">Colaboradores Avaliados</div>
        <div style="font-size:32px;font-weight:900;color:var(--text)">${resumo.total_avaliado}</div>
      </div>
      <div style="background:var(--surface2);border:1px solid var(--border);border-radius:12px;padding:16px 18px">
        <div style="font-size:11px;font-weight:700;color:var(--red);margin-bottom:6px">Críticos</div>
        <div style="font-size:32px;font-weight:900;color:var(--text)">${resumo.criticos}</div>
      </div>
      <div style="background:var(--surface2);border:1px solid var(--border);border-radius:12px;padding:16px 18px">
        <div style="font-size:11px;font-weight:700;color:var(--amber);margin-bottom:6px">Atenção</div>
        <div style="font-size:32px;font-weight:900;color:var(--text)">${resumo.atencao}</div>
      </div>
    </div>`;

  if (!dados.colaboradores || !dados.colaboradores.length) {
    return kpis + `
      <div style="text-align:center;padding:48px;color:var(--text3)">
        <div style="font-size:13px;font-weight:700">Nenhum padrão relevante identificado automaticamente no período</div>
        <div style="font-size:12px;margin-top:4px">Operação dentro do esperado para os dados disponíveis.</div>
      </div>`;
  }

  const cards = dados.colaboradores.map(c => {
    const nv = PF_NIVEL_INFO[c.nivel_geral] || PF_NIVEL_INFO.ok;
    const sinaisHtml = c.sinais.map(s => {
      const sv = PF_NIVEL_INFO[s.nivel] || PF_NIVEL_INFO.ok;
      return `
        <div style="display:flex;gap:10px;align-items:flex-start;padding:8px 0;border-top:1px solid var(--border)">
          <span style="background:${sv.cor};color:#fff;border-radius:20px;padding:2px 10px;font-size:11px;font-weight:800;white-space:nowrap">${sv.label}</span>
          <span style="font-size:13px;color:var(--text);line-height:1.5">${pfEsc(s.texto)}</span>
        </div>`;
    }).join('');

    return `
      <div class="card" style="border-left:4px solid ${nv.borda};padding:16px 20px;margin-bottom:14px">
        <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:4px">
          <span style="font-size:15px;font-weight:800;color:var(--text)">${pfEsc(c.nome)}</span>
          ${c.turno ? `<span style="font-size:11px;color:var(--text3)">${pfEsc(c.turno)}</span>` : ''}
          <span style="margin-left:auto;background:${nv.cor};color:#fff;border-radius:20px;padding:3px 12px;font-size:11px;font-weight:700">${nv.label}</span>
        </div>
        ${sinaisHtml}
      </div>`;
  }).join('');

  return kpis + `
    <div style="font-size:13px;font-weight:700;color:var(--text);margin-bottom:14px">
      Sinais detectados — ${dados.colaboradores.length} colaborador(es)
    </div>
    ${cards}
    <div style="font-size:11px;color:var(--text3);margin-top:16px;line-height:1.5">
      Os sinais acima são indícios estatísticos a partir de dados já registrados pelo sistema — não são veredito de culpa.
      Vale confirmar a causa (processo, estoque, complexidade do pedido) antes de qualquer ação com o colaborador.
    </div>`;
}

async function pfCarregarMetas() {
  const wrap = document.getElementById('pf-metas-wrap');
  if (!wrap) return;
  const ini = document.getElementById('pf-ini')?.value || '';
  const fim = document.getElementById('pf-fim')?.value || '';
  if (!ini || !fim) { wrap.innerHTML = `<div style="padding:48px;text-align:center;color:var(--text3)">Selecione o período e clique em Filtrar.</div>`; return; }

  wrap.innerHTML = `<div style="padding:48px;text-align:center;color:var(--text3)">Carregando metas...</div>`;

  const dados = await apiFetch(`/performance/metas?ini=${ini}&fim=${fim}`);
  if (!dados || dados.erro) {
    wrap.innerHTML = `<div style="padding:48px;text-align:center;color:var(--red)">Erro ao carregar metas.</div>`;
    return;
  }
  if (!dados.length) {
    wrap.innerHTML = `<div style="padding:48px;text-align:center;color:var(--text3)">Nenhum dado de sessão encontrado no período.<br><small>Os dados são registrados a partir de agora — logins anteriores a esta atualização não constam.</small></div>`;
    return;
  }

  // Agrupar por perfil
  const porPerfil = {};
  for (const r of dados) {
    if (!porPerfil[r.perfil]) porPerfil[r.perfil] = [];
    porPerfil[r.perfil].push(r);
  }

  const fmtMin = min => {
    const h = Math.floor(min / 60);
    const m = min % 60;
    return `${h}h${String(m).padStart(2,'0')}`;
  };
  const pctCor = pct => {
    if (pct === null) return 'var(--text3)';
    if (pct >= 100) return 'var(--green)';
    if (pct >= 80)  return 'var(--amber)';
    return 'var(--red)';
  };
  const fmtData = d => { if (!d) return '—'; const [y,m,dy] = d.split('-'); return `${dy}/${m}/${y}`; };

  const ordemPerfil = ['separador','checkout','embalador','repositor'];
  let html = '';

  for (const perfil of ordemPerfil) {
    const rows = porPerfil[perfil] || [];

    if (!rows.length) {
      html += `
      <div class="card" style="margin-bottom:16px;padding:0;overflow:hidden">
        <div style="padding:12px 18px;background:var(--surface2);border-bottom:1px solid var(--border);display:flex;align-items:center;gap:10px">
          <span style="font-size:14px;font-weight:900;color:var(--text)">${PF_PERFIL_LABEL[perfil]||perfil}</span>
          <span style="font-size:11px;color:var(--text3)">Meta cheia: ${PF_PERFIL_META[perfil]??'—'} ${PF_PERFIL_UNIDADE[perfil]||''}/turno</span>
        </div>
        <div style="padding:24px 18px;text-align:center;color:var(--text3);font-size:12px">Nenhuma sessão registrada neste perfil no período.</div>
      </div>`;
      continue;
    }

    // Totais consolidados por colaborador
    const totais = {};
    for (const r of rows) {
      if (!totais[r.nome]) totais[r.nome] = { nome: r.nome, turno: r.turno, minutos: 0, metaProp: 0, realizado: 0 };
      totais[r.nome].minutos   += r.minutos_logado;
      totais[r.nome].metaProp  += r.meta_proporcional;
      totais[r.nome].realizado += r.realizado;
    }

    html += `
    <div class="card" style="margin-bottom:16px;padding:0;overflow:hidden">
      <div style="padding:12px 18px;background:var(--surface2);border-bottom:1px solid var(--border);display:flex;align-items:center;gap:10px">
        <span style="font-size:14px;font-weight:900;color:var(--text)">${PF_PERFIL_LABEL[perfil]||perfil}</span>
        <span style="font-size:11px;color:var(--text3)">Meta cheia: ${rows[0].meta_cheia} ${PF_PERFIL_UNIDADE[perfil]||''}/turno</span>
      </div>

      <!-- Resumo por colaborador -->
      <div style="padding:12px 18px;border-bottom:1px solid var(--border)">
        <div style="font-size:11px;font-weight:800;color:var(--text3);letter-spacing:.5px;margin-bottom:10px">Resumo do período</div>
        <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));gap:10px">
          ${Object.values(totais).map(t => {
            const pct = t.metaProp > 0 ? Math.round((t.realizado / t.metaProp) * 100) : null;
            const cor = pctCor(pct);
            const barW = pct !== null ? Math.min(100, pct) : 0;
            return `
            <div style="background:var(--surface2);border-radius:10px;padding:10px 12px;border:1px solid var(--border)">
              <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px">
                <div style="font-size:12px;font-weight:800;color:var(--text)">${t.nome}</div>
                <span style="font-size:11px;color:var(--text3)">${PF_LABEL_TURNO[t.turno]||t.turno||'—'}</span>
              </div>
              <div style="display:flex;justify-content:space-between;font-size:11px;color:var(--text3);margin-bottom:4px">
                <span><i class="ti ti-clock" aria-hidden="true"></i> ${fmtMin(t.minutos)}</span>
                <span>Meta: <b style="color:var(--text)">${t.metaProp.toFixed(1)}</b> | Realiz.: <b style="color:${cor}">${t.realizado}</b></span>
              </div>
              <div style="background:var(--surface);border-radius:4px;height:6px;overflow:hidden;margin-bottom:4px">
                <div style="height:100%;width:${barW}%;background:${cor};border-radius:4px;transition:width .4s"></div>
              </div>
              <div style="text-align:right;font-size:11px;font-weight:800;color:${cor}">${pct !== null ? pct+'%' : '—'}</div>
            </div>`;
          }).join('')}
        </div>
      </div>

      <!-- Detalhe por dia -->
      <div style="overflow-x:auto">
        <table style="width:100%;border-collapse:collapse;font-size:11px">
          <thead>
            <tr style="background:var(--surface2)">
              <th style="padding:8px 12px;text-align:left;font-size:11px;font-weight:800;color:var(--text3)">DATA</th>
              <th style="padding:8px 12px;text-align:left;font-size:11px;font-weight:800;color:var(--text3)">COLABORADOR</th>
              <th style="padding:8px 12px;text-align:center;font-size:11px;font-weight:800;color:var(--text3)">TURNO</th>
              <th style="padding:8px 12px;text-align:center;font-size:11px;font-weight:800;color:var(--text3)">LOGADO</th>
              <th style="padding:8px 12px;text-align:center;font-size:11px;font-weight:800;color:var(--text3)">META PROP.</th>
              <th style="padding:8px 12px;text-align:center;font-size:11px;font-weight:800;color:var(--text3)">REALIZADO</th>
              <th style="padding:8px 12px;text-align:center;font-size:11px;font-weight:800;color:var(--text3)">%</th>
            </tr>
          </thead>
          <tbody>
            ${rows.map(r => {
              const cor = pctCor(r.pct_atingido);
              const barW = r.pct_atingido !== null ? Math.min(100, r.pct_atingido) : 0;
              return `
              <tr style="border-bottom:1px solid var(--border)">
                <td style="padding:7px 12px;color:var(--text3)">${fmtData(r.data)}</td>
                <td style="padding:7px 12px;font-weight:700;color:var(--text)">${r.nome}</td>
                <td style="padding:7px 12px;text-align:center;color:var(--text3)">${PF_LABEL_TURNO[r.turno]||r.turno||'—'}</td>
                <td style="padding:7px 12px;text-align:center;font-family:monospace;font-weight:700;color:var(--text)">${fmtMin(r.minutos_logado)}</td>
                <td style="padding:7px 12px;text-align:center;font-weight:700;color:var(--text)">${r.meta_proporcional}</td>
                <td style="padding:7px 12px;text-align:center;font-weight:800;color:${cor}">${r.realizado}</td>
                <td style="padding:7px 12px;text-align:center;min-width:80px">
                  <div style="display:flex;align-items:center;gap:6px">
                    <div style="flex:1;background:var(--surface2);border-radius:3px;height:5px;overflow:hidden">
                      <div style="height:100%;width:${barW}%;background:${cor};border-radius:3px"></div>
                    </div>
                    <span style="font-size:11px;font-weight:800;color:${cor};min-width:30px;text-align:right">${r.pct_atingido !== null ? r.pct_atingido+'%' : '—'}</span>
                  </div>
                </td>
              </tr>`;
            }).join('')}
          </tbody>
        </table>
      </div>
    </div>`;
  }

  wrap.innerHTML = html;
}

// ── ABA RANKING BONIFICAÇÃO ──────────────────────────────────────────────
// Nota = % da meta batida no período (capado em 120%) − desconto por
// ocorrência de Qualidade/Processo Errado no mesmo período. Reaproveita
// /performance/metas e /performance/ocorrencias, já existentes — nenhum
// dado novo precisa ser instrumentado.
const PF_RANKING_DESCONTO = { leve: 10, moderada: 25, grave: 50 };
const PF_RANKING_TIPOS_PENALIZADOS = ['qualidade', 'processo_errado'];

async function pfCarregarRanking() {
  const wrap = document.getElementById('pf-ranking-wrap');
  if (!wrap) return;
  const ini = document.getElementById('pf-ini')?.value || '';
  const fim = document.getElementById('pf-fim')?.value || '';
  if (!ini || !fim) { wrap.innerHTML = `<div style="padding:48px;text-align:center;color:var(--text3)">Selecione o período e clique em Filtrar.</div>`; return; }

  wrap.innerHTML = `<div style="padding:48px;text-align:center;color:var(--text3)">Calculando ranking...</div>`;

  const [metas, ocorrencias] = await Promise.all([
    apiFetch(`/performance/metas?ini=${ini}&fim=${fim}`),
    apiFetch(`/performance/ocorrencias?ini=${ini}&fim=${fim}`),
  ]);
  if (!metas || metas.erro) {
    wrap.innerHTML = `<div style="padding:48px;text-align:center;color:var(--red)">Erro ao carregar dados de meta.</div>`;
    return;
  }
  if (!metas.length) {
    wrap.innerHTML = `<div style="padding:48px;text-align:center;color:var(--text3)">Nenhum dado de sessão encontrado no período.</div>`;
    return;
  }

  // Totais de meta por colaborador+perfil no período (mesmo agrupamento da aba Metas)
  const totais = {};
  for (const r of metas) {
    const k = `${r.nome}|${r.perfil}`;
    if (!totais[k]) totais[k] = { nome: r.nome, perfil: r.perfil, turno: r.turno, metaProp: 0, realizado: 0 };
    totais[k].metaProp  += r.meta_proporcional;
    totais[k].realizado += r.realizado;
  }

  // Desconto por ocorrência de qualidade/processo no período, por colaborador
  const descontos   = {};
  const ocorrPorNome = {};
  for (const o of (Array.isArray(ocorrencias) ? ocorrencias : [])) {
    if (!PF_RANKING_TIPOS_PENALIZADOS.includes(o.tipo)) continue;
    descontos[o.colaborador_nome] = (descontos[o.colaborador_nome] || 0) + (PF_RANKING_DESCONTO[o.gravidade] || 0);
    (ocorrPorNome[o.colaborador_nome] ||= []).push(o);
  }

  const linhas = Object.values(totais).map(t => {
    const pct       = t.metaProp > 0 ? Math.round((t.realizado / t.metaProp) * 100) : null;
    const pctCapado = pct !== null ? Math.min(pct, 120) : 0;
    const desconto  = descontos[t.nome] || 0;
    const nota      = Math.max(0, pctCapado - desconto);
    const qtdOcorr  = (ocorrPorNome[t.nome] || []).length;
    // Hex literal (não var()) de propósito — mais abaixo o código concatena
    // sufixo de opacidade no hex (`${r.faixaCor}22`), que só funciona com hex
    // cru. Mesmas cores de --green/--amber/--red em app.css.
    let faixa, faixaCor;
    if      (nota >= 90) { faixa = 'Bônus cheio';    faixaCor = '#57B981'; }
    else if (nota >= 70) { faixa = 'Bônus parcial';  faixaCor = '#E0A83E'; }
    else                 { faixa = 'Sem bônus';      faixaCor = '#C9524F'; }
    return { ...t, pct, desconto, nota, qtdOcorr, faixa, faixaCor };
  });
  _pfRanking = linhas;

  const porPerfil = {};
  for (const l of linhas) (porPerfil[l.perfil] ||= []).push(l);

  const ordemPerfil = ['separador', 'checkout', 'embalador', 'repositor'];
  let html = `
  <div style="background:var(--surface);border:1px solid var(--border);border-radius:var(--r);padding:12px 16px;margin-bottom:16px;font-size:11px;color:var(--text3);line-height:1.6">
    <b style="color:var(--text)">Como a nota é calculada:</b> % da meta batida no período (capado em 120%) menos desconto por ocorrência de <b>Qualidade</b> ou <b>Processo Errado</b> no mesmo período (leve −10, moderada −25, grave −50). ≥90 = bônus cheio · 70–89 = bônus parcial · &lt;70 = sem bônus. Critério de referência — ajuste pesos e faixas conforme a política definida com o time.
  </div>`;

  for (const perfil of ordemPerfil) {
    const rows = (porPerfil[perfil] || []).sort((a, b) => b.nota - a.nota);
    if (!rows.length) continue;
    html += `
    <div class="card" style="margin-bottom:16px;padding:0;overflow:hidden">
      <div style="padding:12px 18px;background:var(--surface2);border-bottom:1px solid var(--border);display:flex;align-items:center;gap:10px">
        <span style="font-size:14px;font-weight:900;color:var(--text)">${PF_PERFIL_LABEL[perfil] || perfil}</span>
      </div>
      <div style="overflow-x:auto">
        <table style="width:100%;border-collapse:collapse;font-size:11px">
          <thead>
            <tr style="background:var(--surface2)">
              <th style="padding:8px 12px;text-align:center;font-size:11px;font-weight:800;color:var(--text3)">#</th>
              <th style="padding:8px 12px;text-align:left;font-size:11px;font-weight:800;color:var(--text3)">COLABORADOR</th>
              <th style="padding:8px 12px;text-align:center;font-size:11px;font-weight:800;color:var(--text3)">% META</th>
              <th style="padding:8px 12px;text-align:center;font-size:11px;font-weight:800;color:var(--text3)">OCORRÊNCIAS</th>
              <th style="padding:8px 12px;text-align:center;font-size:11px;font-weight:800;color:var(--text3)">DESCONTO</th>
              <th style="padding:8px 12px;text-align:center;font-size:11px;font-weight:800;color:var(--text3)">NOTA</th>
              <th style="padding:8px 12px;text-align:center;font-size:11px;font-weight:800;color:var(--text3)">FAIXA</th>
            </tr>
          </thead>
          <tbody>
            ${rows.map((r, i) => `
            <tr style="border-bottom:1px solid var(--border)">
              <td style="padding:7px 12px;text-align:center;color:var(--text3)">${i + 1}</td>
              <td style="padding:7px 12px;font-weight:700;color:var(--text)">${pfEsc(r.nome)}</td>
              <td style="padding:7px 12px;text-align:center;color:var(--text)">${r.pct != null ? r.pct + '%' : '—'}</td>
              <td style="padding:7px 12px;text-align:center;color:${r.qtdOcorr ? 'var(--red)' : 'var(--text3)'}">${r.qtdOcorr || 0}</td>
              <td style="padding:7px 12px;text-align:center;color:${r.desconto ? 'var(--red)' : 'var(--text3)'}">${r.desconto ? '-' + r.desconto : '—'}</td>
              <td style="padding:7px 12px;text-align:center;font-weight:800;color:${r.faixaCor}">${r.nota}</td>
              <td style="padding:7px 12px;text-align:center">
                <span style="background:${r.faixaCor}22;color:${r.faixaCor};border-radius:20px;padding:3px 10px;font-size:11px;font-weight:800">${r.faixa}</span>
              </td>
            </tr>`).join('')}
          </tbody>
        </table>
      </div>
    </div>`;
  }

  wrap.innerHTML = html || `<div style="padding:48px;text-align:center;color:var(--text3)">Nenhum colaborador com sessão registrada no período.</div>`;
}

// ── Rastreio de pedido ─────────────────────────────────────────────────────
async function pfBuscarPedido(num) {
  const el = document.getElementById('pf-pedido-result');
  if (!num) { pfToast('Digite o número do pedido','aviso'); return; }
  if (el) el.innerHTML = '<span style="color:var(--text3);font-size:12px">Buscando...</span>';
  const dados = await apiFetch(`/performance/pedido/${encodeURIComponent(num)}`);
  if (!dados || dados.erro) {
    if (el) el.innerHTML = `<div style="color:var(--red);font-size:12px;padding:8px 0">${pfEsc(dados?.erro || 'Pedido não encontrado')}</div>`;
    return;
  }
  if (el) el.innerHTML = pfRenderPedidoDetalhe(dados);
}

function pfFecharRastreio() {
  const el  = document.getElementById('pf-pedido-result');
  const inp = document.getElementById('pf-pedido-input');
  if (el)  el.innerHTML = '';
  if (inp) inp.value   = '';
}

// ── Mapa do estoque — layout confirmado com o usuário em 2026-08-19, lido
// direto de "Layout do estoque.xlsx" e "Dificuldade estoque.xlsx" (célula por
// célula, sem interpretar desenho). Coordenadas fixas do SVG (viewBox 0 0 680 434).
// ZA cobre os corredores F a X (reto, no topo). Arara 25-26 fica no fundo
// entre Y e Z e desce em L (16-24) pela lateral direita. F, G e H só têm
// fundo (sem frente própria) — o espaço de frente de H é ocupado pela arara
// 1-7. Embaixo, na mesma linha: arara 8-14 (de I a M), corredores E a A
// empilhados (de Q a U), arara 15 (de W a X).
const PF_ESTOQUE_RUAS_FZ = ['F','G','H','I','J','K','L','M','N','O','P','Q','R','S','T','U','V','W','X','Y','Z'];
const PF_ESTOQUE_RUAS_AE = ['E','D','C','B','A'];
const pfColX = i => 45 + i * 22;
const PF_ESTOQUE_SO_FUNDO = new Set(['F','G','H']); // sem retângulo de frente

// Coordenada X de cada corredor F-Z (a mesma pro lado Frente e pro lado Fundo
// — só muda o Y, que depende da colmeia).
const PF_ESTOQUE_X_FZ = {};
PF_ESTOQUE_RUAS_FZ.forEach((r, i) => { PF_ESTOQUE_X_FZ[r] = pfColX(i) + 9.5; });
// A-E: achatados (altura 19, igual à largura de um corredor F-Z), empilhados
// na faixa de Q a U, mesma linha das araras 8-14 e 15.
const PF_ESTOQUE_LINHA_BAIXO_Y = 280;
const PF_ESTOQUE_ALTURA_BAIXO = 19;
const PF_ESTOQUE_POS_AE = {};
PF_ESTOQUE_RUAS_AE.forEach((r, i) => {
  const y = PF_ESTOQUE_LINHA_BAIXO_Y + i * (PF_ESTOQUE_ALTURA_BAIXO + 4);
  PF_ESTOQUE_POS_AE[r] = [340.5, y + PF_ESTOQUE_ALTURA_BAIXO / 2];
});
const PF_ESTOQUE_Y_FUNDO  = 149; // centro do retângulo de fundo (y118-180)
const PF_ESTOQUE_Y_FRENTE = 219; // centro do retângulo de frente (y188-250)

// Faixas de colmeia (DE-ATÉ) por rua → Frente ou Fundo. Espelha (sem a coluna
// de dificuldade, que o mapa não usa) lib/pontuacao.js SEGMENTOS_ESTOQUE,
// conferido contra "Dificuldade estoque.xlsx" em 2026-08-19.
const PF_SEGMENTOS_RUA = [
  ['A',1,84,'Frente'],['B',1,168,'Frente'],['C',1,168,'Frente'],['D',1,168,'Frente'],['E',1,77,'Frente'],
  ['F',1,40,'Fundo'],['G',41,96,'Fundo'],['H',1,112,'Fundo'],
  ['I',1,112,'Fundo'],['I',113,203,'Frente'],
  ['J',1,91,'Frente'],['J',204,287,'Frente'],['J',92,147,'Fundo'],['J',148,203,'Fundo'],
  ['K',1,84,'Frente'],['K',197,287,'Frente'],['K',85,140,'Fundo'],['K',141,196,'Fundo'],
  ['L',1,91,'Frente'],['L',204,294,'Frente'],['L',148,203,'Fundo'],['L',92,147,'Fundo'],
  ['M',1,91,'Frente'],['M',204,287,'Frente'],['M',92,147,'Fundo'],['M',148,203,'Fundo'],
  ['N',1,84,'Frente'],['N',197,287,'Frente'],['N',141,196,'Fundo'],['N',85,140,'Fundo'],
  ['O',1,91,'Frente'],['O',204,294,'Frente'],['O',92,147,'Fundo'],['O',148,203,'Fundo'],
  ['P',1,91,'Frente'],['P',204,287,'Frente'],['P',92,147,'Fundo'],['P',148,203,'Fundo'],
  ['Q',1,84,'Frente'],['Q',197,287,'Frente'],['Q',85,140,'Fundo'],['Q',141,196,'Fundo'],
  ['R',1,91,'Frente'],['R',204,294,'Frente'],['R',92,147,'Fundo'],['R',148,203,'Fundo'],
  ['S',1,91,'Frente'],['S',204,294,'Frente'],['S',92,147,'Fundo'],['S',148,203,'Fundo'],
  ['T',1,84,'Frente'],['T',197,287,'Frente'],['T',85,140,'Fundo'],['T',141,196,'Fundo'],
  ['U',1,91,'Frente'],['U',204,347,'Frente'],['U',92,147,'Fundo'],['U',148,203,'Fundo'],
  ['V',1,144,'Frente'],['V',257,360,'Frente'],['V',145,200,'Fundo'],['V',201,256,'Fundo'],
  ['W',1,104,'Frente'],['W',241,352,'Frente'],['W',105,160,'Fundo'],['W',161,240,'Fundo'],
  ['X',1,112,'Frente'],['X',233,352,'Frente'],['X',113,192,'Fundo'],['X',193,232,'Fundo'],
  ['Y',1,120,'Frente'],['Y',201,320,'Frente'],['Y',121,160,'Fundo'],['Y',161,200,'Fundo'],
  ['Z',1,120,'Frente'],['Z',121,160,'Fundo'],
];
function pfLocalPosicao(rua, numero) {
  if (numero != null) {
    for (const [r, de, ate, local] of PF_SEGMENTOS_RUA) {
      if (r === rua && de <= numero && numero <= ate) return local;
    }
  }
  for (const [r,,,local] of PF_SEGMENTOS_RUA) { if (r === rua) return local; }
  return 'Frente';
}

// ZA: 518 colmeias num rack só, no fundo do galpão — ZA001 perto do corredor
// X, ZA518 perto do corredor F (confirmado com o usuário em 2026-08-19).
// Interpola linearmente ao longo do retângulo do ZA (x45 a x460).
function pfPosicaoZA(numero) {
  const n = Math.max(1, Math.min(518, numero || 1));
  const x = 460 - (n - 1) / 517 * 415;
  return [x, 84];
}
// Araras 1-26 — 5 paredes diferentes, lidas direto de "Layout do estoque.xlsx"
// em 2026-08-19: 1-7 no espaço de frente do corredor H (sem coluna extra);
// 8-14 na parede em frente aos corredores I a M; 15 em frente a W-X; 16-24 na
// lateral do corredor Z (braço vertical do L); 25-26 no fundo entre Y e Z
// (braço horizontal do L).
function pfPosicaoArara(numero) {
  const n = numero || 1;
  if (n <= 7)  return [98.5, 219];                 // frente do corredor H
  if (n <= 14) {                                    // parede 8-14 (frente a I-M), x111-218
    const t = (n - 8) / 6;
    return [111 + t * 107, PF_ESTOQUE_LINHA_BAIXO_Y + PF_ESTOQUE_ALTURA_BAIXO / 2];
  }
  if (n === 15) return [439.5, PF_ESTOQUE_LINHA_BAIXO_Y + PF_ESTOQUE_ALTURA_BAIXO / 2]; // W-X
  if (n <= 24) {                                    // lateral do Z (16-24), braço vertical x524-544
    const t = (n - 16) / 8;
    return [534, 250 - t * 150];
  }
  return [463 + (n - 25) * 81, 84];                 // 25-26, fundo Y a Z, braço horizontal
}

// Extrai zona/rua/número de um endereço tipo "N144/VERT-N08-CX21", "ZA245"
// ou "ARARA12" — endereço primário é a parte antes do '/', mesma lógica de
// lib/pontuacao.js.
function pfExtrairPosicao(endereco) {
  if (!endereco) return null;
  const end = String(endereco).split(',')[0].split('/')[0].trim().toUpperCase();
  if (end.includes('ARARA')) {
    const m = end.match(/(\d+)/);
    return { zona: 'ARARA', numero: m ? parseInt(m[1], 10) : null };
  }
  if (end.startsWith('ZA')) {
    const n = parseInt(end.slice(2), 10);
    return { zona: 'ZA', numero: Number.isFinite(n) ? n : null };
  }
  const m = end.match(/^([A-Z]+)(\d+)/);
  if (!m) return null;
  return { zona: 'RUA', rua: m[1], numero: parseInt(m[2], 10) };
}

function pfPosicaoNoMapa(posInfo) {
  if (!posInfo) return null;
  if (posInfo.zona === 'ZA') return pfPosicaoZA(posInfo.numero);
  if (posInfo.zona === 'ARARA') return pfPosicaoArara(posInfo.numero);
  if (posInfo.zona === 'RUA') {
    if (PF_ESTOQUE_POS_AE[posInfo.rua]) return PF_ESTOQUE_POS_AE[posInfo.rua];
    if (PF_ESTOQUE_X_FZ[posInfo.rua] != null) {
      if (PF_ESTOQUE_SO_FUNDO.has(posInfo.rua)) return [PF_ESTOQUE_X_FZ[posInfo.rua], PF_ESTOQUE_Y_FUNDO];
      const local = pfLocalPosicao(posInfo.rua, posInfo.numero);
      return [PF_ESTOQUE_X_FZ[posInfo.rua], local === 'Fundo' ? PF_ESTOQUE_Y_FUNDO : PF_ESTOQUE_Y_FRENTE];
    }
  }
  return null;
}

function pfLayoutEstoqueSVG() {
  const box = (x, y, w, h, texto, peso, roxo) => `
    <rect x="${x}" y="${y}" width="${w}" height="${h}" rx="4" fill="var(--surface2)" stroke="${roxo ? 'var(--accent)' : 'var(--border)'}" stroke-width="0.75"/>
    <text x="${x + w / 2}" y="${y + h / 2}" text-anchor="middle" dominant-baseline="central" font-size="${w < 30 ? 9 : 11}" font-weight="${peso||400}" fill="${roxo ? 'var(--accent)' : 'var(--text2)'}">${texto}</text>`;

  let s = '';
  s += box(45, 68, 415, 32, 'ZA 1-518', 700);
  s += `
    <polygon points="463,68 544,68 544,250 524,250 524,100 463,100" fill="var(--surface2)" stroke="var(--border)" stroke-width="0.75"/>
    <text x="503.5" y="84" text-anchor="middle" dominant-baseline="central" font-size="10" font-weight="700" fill="var(--text2)">Arara 25-26</text>
    <text x="534" y="185" text-anchor="middle" dominant-baseline="central" font-size="9" font-weight="700" fill="var(--text2)">Arara 16-24</text>`;
  s += `<line x1="111" y1="184" x2="504" y2="184" stroke="var(--border)" stroke-width="0.75" stroke-dasharray="3,3"/>`;
  PF_ESTOQUE_RUAS_FZ.forEach((r, i) => {
    const x = pfColX(i);
    // Legenda da rua fica acima da caixa (não dentro) — dentro é onde o
    // marcador do caminho pode cair em cima e esconder a letra.
    s += `<text x="${x + 9.5}" y="109" text-anchor="middle" dominant-baseline="central" font-size="10" font-weight="700" fill="var(--text2)">${r}</text>`;
    s += `<rect x="${x}" y="118" width="19" height="62" rx="4" fill="var(--surface2)" stroke="var(--border)" stroke-width="0.75"/>`;
    if (!PF_ESTOQUE_SO_FUNDO.has(r)) {
      s += `<rect x="${x}" y="188" width="19" height="62" rx="4" fill="var(--surface2)" stroke="var(--border)" stroke-width="0.75"/>`;
    }
  });
  // Arara 1-7 no espaço de frente do corredor H (mesma coluna, sem empurrar nada) —
  // caixa é estreita demais pro nome completo, então o nome vai numa legenda abaixo.
  s += box(PF_ESTOQUE_X_FZ['H'] - 9.5, 188, 19, 62, '1-7', 700, true);
  s += `<text x="${PF_ESTOQUE_X_FZ['H']}" y="264" text-anchor="middle" dominant-baseline="central" font-size="9" font-weight="700" fill="var(--accent)">Arara 1-7</text>`;

  // Linha de baixo: arara 8-14 (I a M), corredores E a A empilhados (Q a U), arara 15 (W a X)
  s += box(111, PF_ESTOQUE_LINHA_BAIXO_Y, 107, PF_ESTOQUE_ALTURA_BAIXO, 'Arara 8-14', 700, true);
  PF_ESTOQUE_RUAS_AE.forEach((r, i) => {
    const y = PF_ESTOQUE_LINHA_BAIXO_Y + i * (PF_ESTOQUE_ALTURA_BAIXO + 4);
    // Legenda da rua fica à esquerda da caixa (fora dela) pelo mesmo motivo
    // do F-Z: dentro é onde o marcador do caminho pode cobrir a letra.
    s += `<text x="279" y="${y + PF_ESTOQUE_ALTURA_BAIXO / 2}" text-anchor="end" dominant-baseline="central" font-size="10" font-weight="700" fill="var(--text2)">${r}</text>`;
    s += box(287, y, 107, PF_ESTOQUE_ALTURA_BAIXO, '');
  });
  s += box(419, PF_ESTOQUE_LINHA_BAIXO_Y, 60, PF_ESTOQUE_ALTURA_BAIXO, 'Arara 15', 700, true);
  return s;
}

// Reconstrói o caminho percorrido pelo separador: só itens já conferidos
// (hora_verificado preenchido), na ordem real de conferência — itens já vêm
// ordenados assim pela API. Ignora repetições consecutivas na mesma posição
// (item seguinte na mesma rua+lado, ou mesma colmeia de ZA, não é um novo
// "passo" no mapa — mas trocar de fundo pra frente na mesma rua já conta,
// porque exige atravessar o corredor transversal).
function pfCaminhoSeparacao(itens) {
  const passos = [];
  for (const it of (itens || [])) {
    if (!it.hora_verificado) continue;
    const posInfo = pfExtrairPosicao(it.endereco);
    if (!posInfo) continue;
    const xy = pfPosicaoNoMapa(posInfo);
    if (!xy) continue;
    const chave = posInfo.zona === 'RUA' ? `${posInfo.rua}-${pfLocalPosicao(posInfo.rua, posInfo.numero)}`
                : posInfo.zona === 'ZA'  ? `ZA-${posInfo.numero}`
                : `ARARA-${posInfo.numero}`;
    const ultimo = passos[passos.length - 1];
    if (ultimo && ultimo.chave === chave) continue;
    passos.push({ chave, xy });
  }
  return passos;
}

// Vizinho mais próximo: a partir de `atual`, sempre visita a posição restante
// mais perto (distância euclidiana nas coordenadas do mapa esquemático — não
// é metro real, é só uma proxy relativa de "quão longe" cada corredor fica).
// Heurística simples, não é o ótimo matemático, mas dá uma rota bem melhor
// que a ordem arbitrária em segundos.
function pfRotaMaisProxima(inicio, restantes) {
  const pendentes = restantes.slice();
  const rota = [];
  let atual = inicio;
  while (pendentes.length) {
    let idx = 0, menorDist = Infinity;
    pendentes.forEach((p, i) => {
      const d = Math.hypot(p[0] - atual[0], p[1] - atual[1]);
      if (d < menorDist) { menorDist = d; idx = i; }
    });
    atual = pendentes.splice(idx, 1)[0];
    rota.push(atual);
  }
  return rota;
}
function pfDistanciaRota(pontos) {
  let d = 0;
  for (let i = 1; i < pontos.length; i++) d += Math.hypot(pontos[i][0] - pontos[i-1][0], pontos[i][1] - pontos[i-1][1]);
  return d;
}

// Refinamento 2-opt: o vizinho mais próximo é guloso e pode prender numa
// escolha ruim (deixar um ponto isolado pra visitar por último). 2-opt
// desfaz cruzamentos — testa inverter cada trecho do caminho e mantém se
// encurtar — até não sobrar melhoria. Só o ponto de partida (onde o
// separador realmente começou) fica fixo; o resto, incluindo onde termina,
// é livre pra reordenar.
function pfDoisOpt(pontos) {
  if (pontos.length < 4) return pontos;
  let rota = pontos.slice();
  let melhorou = true;
  while (melhorou) {
    melhorou = false;
    for (let i = 1; i < rota.length - 1; i++) {
      for (let k = i + 1; k < rota.length; k++) {
        const candidata = rota.slice(0, i).concat(rota.slice(i, k + 1).reverse(), rota.slice(k + 1));
        if (pfDistanciaRota(candidata) < pfDistanciaRota(rota) - 1e-6) {
          rota = candidata;
          melhorou = true;
        }
      }
    }
  }
  return rota;
}

function pfRenderMapaCaminho(itens) {
  const passos = pfCaminhoSeparacao(itens);
  if (!passos.length) {
    return `<div style="padding:24px;text-align:center;color:var(--text3);font-size:12px">Sem itens conferidos ainda pra desenhar o caminho.</div>`;
  }
  const linhaPath = passos.map(p => p.xy.join(',')).join(' ');
  const marcadores = passos.map((p, i) => {
    const [x, y] = p.xy;
    const cor = i === 0 ? 'var(--green)' : (i === passos.length - 1 ? 'var(--red)' : 'var(--accent)');
    return `
    <circle cx="${x}" cy="${y}" r="7" fill="${cor}" stroke="var(--surface)" stroke-width="1.5"/>
    <text x="${x}" y="${y}" text-anchor="middle" dominant-baseline="central" font-size="8" font-weight="800" fill="#fff">${i + 1}</text>`;
  }).join('');

  // Rota ideal: mesmas posições visitadas na real (sem duplicar), começando
  // do mesmo ponto onde o separador de fato começou. Vizinho mais próximo
  // dá um primeiro rascunho rápido, 2-opt refina desfazendo cruzamentos —
  // sem isso a heurística gulosa podia ficar pior que uma rota "ingênua".
  const posicoesUnicas = [...new Map(passos.map(p => [p.chave, p.xy])).values()];
  const rotaInicial = posicoesUnicas.length > 1
    ? [posicoesUnicas[0], ...pfRotaMaisProxima(posicoesUnicas[0], posicoesUnicas.slice(1))]
    : posicoesUnicas;
  const rotaIdeal = pfDoisOpt(rotaInicial);
  // Desloca a linha ideal um pouco (só no desenho, não afeta a distância
  // calculada) pra não ficar exatamente em cima da linha real — sem isso,
  // trechos que coincidem nas duas rotas ficavam ilegíveis, uma escondendo
  // a outra.
  const linhaIdeal = rotaIdeal.map(([x, y]) => `${x + 6},${y + 6}`).join(' ');
  const marcadoresIdeal = rotaIdeal.map(([x, y]) =>
    `<circle cx="${x + 6}" cy="${y + 6}" r="3.5" fill="var(--amber)"/>`
  ).join('');

  const distReal  = pfDistanciaRota(passos.map(p => p.xy));
  const distIdeal = pfDistanciaRota(rotaIdeal);
  const economia  = distReal > 0 ? Math.round((1 - distIdeal / distReal) * 100) : 0;

  return `
  <div style="padding:14px 18px">
    <div style="overflow-x:auto">
      <svg viewBox="0 0 680 434" style="width:100%;min-width:560px;height:auto;display:block">
        ${pfLayoutEstoqueSVG()}
        <polyline points="${linhaIdeal}" fill="none" stroke="var(--amber)" stroke-width="1.5" stroke-linejoin="round" stroke-linecap="round" stroke-dasharray="2,3"/>
        ${marcadoresIdeal}
        <polyline points="${linhaPath}" fill="none" stroke="var(--accent)" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" stroke-dasharray="5,4"/>
        ${marcadores}
      </svg>
    </div>
    <div style="display:flex;gap:16px;margin-top:10px;font-size:11px;color:var(--text3);flex-wrap:wrap">
      <span><span style="display:inline-block;width:8px;height:8px;border-radius:50%;background:var(--green);margin-right:5px"></span>Início</span>
      <span><span style="display:inline-block;width:8px;height:8px;border-radius:50%;background:var(--accent);margin-right:5px"></span>Passagem</span>
      <span><span style="display:inline-block;width:8px;height:8px;border-radius:50%;background:var(--red);margin-right:5px"></span>Fim</span>
      <span><span style="display:inline-block;width:8px;height:8px;border-radius:50%;background:var(--amber);margin-right:5px"></span>Rota ideal sugerida</span>
      <span style="margin-left:auto">${passos.length} corredor(es) visitado(s)</span>
    </div>
    <div style="margin-top:8px;padding:10px 12px;background:var(--surface2);border-radius:8px;font-size:11px;color:var(--text3);line-height:1.6">
      Comparando a rota real com a rota ideal sugerida (mesmas paradas, ordem otimizada pra andar menos):
      ${economia > 5 ? `a real foi <b style="color:var(--amber)">${economia}% mais longa</b> que a ideal.` : economia < -5 ? 'a real ficou mais curta que a sugestão do algoritmo — vale conferir esse caso, não deveria acontecer com frequência.' : 'a real já está bem próxima do ideal.'}
    </div>
  </div>`;
}

function pfRenderPedidoDetalhe(d) {
  const fmtHora = v => { if (!v) return '—'; return v.includes('T') ? v.slice(11, 16) : String(v).slice(0, 5); };
  const fmtDur  = min => {
    if (min == null) return '—';
    if (min < 1) return `${Math.round(min * 60)}s`;
    return pfFmtTempo(min);
  };
  const badgeDur = min => {
    if (min == null) return `<span style="color:var(--text3);font-size:11px">—</span>`;
    const cor = min <= 5 ? 'var(--green)' : min <= 15 ? 'var(--amber)' : 'var(--red)';
    const bg  = min <= 5 ? 'rgba(87,185,129,.12)' : min <= 15 ? 'rgba(224,168,62,.12)' : 'rgba(201,82,79,.12)';
    return `<span style="background:${bg};color:${cor};border-radius:20px;padding:3px 12px;font-size:12px;font-weight:800">${fmtDur(min)}</span>`;
  };
  const resMap = { encontrado:'Enc', buscado:'Enc', abastecido:'Abast', nao_encontrado:'NE', protocolo:'Proto' };

  const sep = d.separacao;
  const ck  = d.checkout;
  const emb = d.embalagem;
  const rep = d.reposicoes || [];

  const tsIni = sep?.iniciado_em ? new Date(sep.iniciado_em).getTime() : null;
  const tsFim = emb?.concluido_em
    ? new Date((emb.data || '') + 'T' + emb.concluido_em).getTime()
    : ck?.concluido_em
    ? new Date((ck.data || '') + 'T' + ck.concluido_em).getTime()
    : null;
  // tsFim < tsIni só acontece com dado inconsistente (ex: iniciado_em com data
  // errada) — nunca é um tempo real negativo, então tratamos como desconhecido
  // em vez de mostrar um total sem sentido.
  const totalMin = tsIni && tsFim && tsFim > tsIni ? Math.round((tsFim - tsIni) / 60000 * 10) / 10 : null;

  const etapaColors = { 'Separação':'var(--accent)', 'Reposição':'var(--accent)', 'Checkout':'var(--accent)', 'Embalagem':'var(--accent)' };
  const etapaCard = (icon, label, grad, corpo, durMin) => {
    const cor = etapaColors[label] || 'var(--text3)';
    return `
    <div style="flex:1;min-width:190px;border-radius:12px;overflow:hidden;border:1px solid var(--border);border-top:3px solid ${cor};display:flex;flex-direction:column">
      <div style="background:var(--surface2);padding:10px 14px;display:flex;align-items:center;gap:8px">
        <span style="width:7px;height:7px;border-radius:50%;background:${cor};flex-shrink:0;display:inline-block"></span>
        <span style="font-size:12px;font-weight:800;color:var(--text);letter-spacing:.3px">${label}</span>
        <span style="margin-left:auto">${badgeDur(durMin)}</span>
      </div>
      <div style="padding:12px 14px;background:var(--surface);font-size:12px;flex:1">${corpo}</div>
    </div>`;
  };

  const linha = (label, val, valCor) => `
    <div style="display:flex;justify-content:space-between;align-items:center;padding:4px 0;border-bottom:1px solid var(--border)">
      <span style="color:var(--text3);font-size:11px;font-weight:700;letter-spacing:.4px">${label}</span>
      <span style="color:${valCor||'var(--text)'};font-weight:600;font-size:12px">${val}</span>
    </div>`;

  // Separação
  const sepCard = etapaCard('','Separação','',
    sep
      ? linha('Colaborador', pfEsc(sep.colaborador||'—')) +
        linha('Início', fmtHora(sep.iniciado_em)) +
        linha('Fim', fmtHora(sep.concluido_em)) +
        linha('Itens', sep.total_itens ?? '—') +
        linha('SKUs', sep.skus ?? '—')
      : '<div style="color:var(--text3);text-align:center;padding:12px 0;font-size:11px">Não iniciada</div>',
    sep?.duracao_min
  );

  // Reposição
  const avisosRep = d.avisos_reposicao || [];
  const repCorpo = (!rep.length && !avisosRep.length)
    ? '<div style="color:var(--text3);text-align:center;padding:12px 0;font-size:11px">Sem reposições</div>'
    : pfRenderAvisosReposicao(avisosRep) + rep.map(r => `
        <div style="padding:7px 8px;background:var(--surface2);border-radius:8px;margin-bottom:6px">
          <div style="font-size:11px;font-weight:700;color:var(--text);margin-bottom:3px">${resMap[r.resultado]||'?'} ${pfEsc(r.codigo||'')} — ${pfEsc((r.descricao||'').slice(0,30))}</div>
          <div style="display:flex;justify-content:space-between;align-items:center">
            <span style="font-size:11px;color:var(--text3)">${pfEsc(r.colaborador||'—')}</span>
            ${badgeDur(r.duracao_min)}
          </div>
          <div style="font-size:11px;color:var(--text3);margin-top:2px">⏱ ${fmtHora(r.iniciado_em)} → ${fmtHora(r.concluido_em)}</div>
        </div>`).join('');
  const repTotalMin = rep.length ? rep.reduce((s,r) => s + (r.duracao_min||0), 0) || null : null;
  const repCard = etapaCard('','Reposição','', repCorpo, repTotalMin);

  // Checkout
  const ckCard = etapaCard('','Checkout','',
    ck
      ? linha('Colaborador', pfEsc(ck.colaborador||'—')) +
        linha('Início', fmtHora(ck.iniciado_em)) +
        linha('Fim', fmtHora(ck.concluido_em)) +
        linha('Itens', ck.total_itens ?? sep?.total_itens ?? '—') +
        linha('SKUs', ck.skus ?? sep?.skus ?? '—') +
        pfRenderEtapasCheckout(d.checkout_etapas)
      : '<div style="color:var(--text3);text-align:center;padding:12px 0;font-size:11px">Não realizado</div>',
    ck?.duracao_min
  );

  // Embalagem
  const embCard = etapaCard('','Embalagem','',
    emb?.concluido_em
      ? linha('Colaborador', pfEsc(emb.colaborador||'—')) +
        linha('Início', fmtHora(emb.iniciado_em)) +
        linha('Fim', fmtHora(emb.concluido_em)) +
        linha('Itens', emb.total_itens ?? sep?.total_itens ?? '—') +
        linha('SKUs', sep?.skus ?? '—')
      : '<div style="color:var(--text3);text-align:center;padding:12px 0;font-size:11px">Não embalado</div>',
    emb?.duracao_min
  );

  // Itens do pedido — lista suspensa (SKU, item, quantidade, endereço)
  const itens = d.itens || [];
  const itensRows = itens.map(it => `
    <tr style="border-bottom:1px solid var(--border)">
      <td style="padding:6px 10px;font-family:'Space Mono',monospace;font-size:11px;color:var(--accent);font-weight:700;white-space:nowrap">${pfEsc(it.codigo||'—')}</td>
      <td style="padding:6px 10px;font-size:11px;color:var(--text)">${pfEsc(it.descricao||'')}</td>
      <td style="padding:6px 10px;font-size:11px;color:var(--text);text-align:center">${it.quantidade ?? '—'}</td>
      <td style="padding:6px 10px;font-size:11px;color:var(--text3);white-space:nowrap">${pfEsc(it.endereco||'—')}</td>
    </tr>`).join('');

  const itensSecao = `
    <details style="border-top:1px solid var(--border)">
      <summary style="padding:12px 18px;cursor:pointer;font-size:12px;font-weight:800;color:var(--text);letter-spacing:.3px;display:flex;align-items:center;justify-content:space-between">
        <span>Itens do Pedido</span>
        <span style="font-size:11px;font-weight:600;color:var(--text3)">${itens.length} SKU(s) · clique para ver</span>
      </summary>
      <div style="overflow-x:auto;max-height:340px;overflow-y:auto;border-top:1px solid var(--border)">
        <table style="width:100%;border-collapse:collapse">
          <thead>
            <tr style="background:var(--surface2)">
              <th style="padding:8px 10px;text-align:left;font-size:11px;font-weight:800;color:var(--text3)">SKU</th>
              <th style="padding:8px 10px;text-align:left;font-size:11px;font-weight:800;color:var(--text3)">ITEM</th>
              <th style="padding:8px 10px;text-align:center;font-size:11px;font-weight:800;color:var(--text3)">QTD</th>
              <th style="padding:8px 10px;text-align:left;font-size:11px;font-weight:800;color:var(--text3)">ENDEREÇO</th>
            </tr>
          </thead>
          <tbody>
            ${itensRows || `<tr><td colspan="4" style="padding:16px;text-align:center;color:var(--text3);font-size:12px">Nenhum item encontrado</td></tr>`}
          </tbody>
        </table>
      </div>
    </details>`;

  // Badge de forma de envio — mesmas cores usadas no resto do app
  const envio = (sep?.transportadora || '').trim();
  const envioBdg = (() => {
    if (!envio) return '';
    if (/DRIVE|RETIRADA/i.test(envio))
      return `<span style="background:rgba(201,82,79,.15);color:var(--red);border:1.5px solid rgba(201,82,79,.35);font-size:11px;font-weight:800;padding:2px 9px;border-radius:20px;white-space:nowrap">Drive Thru</span>`;
    if (/PRIME/i.test(envio))
      return `<span style="background:rgba(224,168,62,.15);color:var(--amber);border:1.5px solid rgba(224,168,62,.35);font-size:11px;font-weight:800;padding:2px 9px;border-radius:20px;white-space:nowrap"><i class="ti ti-star-filled" aria-hidden="true"></i> Prime</span>`;
    if (/SEDEX/i.test(envio))
      return `<span style="background:rgba(79,70,229,.15);color:#818CF8;border:1.5px solid rgba(79,70,229,.35);font-size:11px;font-weight:800;padding:2px 9px;border-radius:20px;white-space:nowrap">${pfEsc(envio)}</span>`;
    if (/^PAC/i.test(envio))
      return `<span style="background:rgba(87,185,129,.15);color:#4ADE80;border:1.5px solid rgba(87,185,129,.35);font-size:11px;font-weight:800;padding:2px 9px;border-radius:20px;white-space:nowrap">${pfEsc(envio)}</span>`;
    if (/MOTOBOY|MOTO/i.test(envio))
      return `<span style="background:rgba(139,92,246,.15);color:#C4B5FD;border:1.5px solid rgba(139,92,246,.35);font-size:11px;font-weight:800;padding:2px 9px;border-radius:20px;white-space:nowrap">${pfEsc(envio)}</span>`;
    return `<span style="background:var(--surface2);color:var(--text2);border:1px solid var(--border);font-size:11px;font-weight:700;padding:2px 9px;border-radius:20px;white-space:nowrap">${pfEsc(envio)}</span>`;
  })();

  return `
    <div style="border:1.5px solid var(--border);border-radius:14px;overflow:hidden;background:var(--surface)">
      <div style="background:var(--surface2);border-bottom:1px solid var(--border);padding:14px 18px;display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px">
        <div>
          <div style="display:flex;align-items:center;gap:12px">
            <span style="font-family:'Space Mono',monospace;font-size:20px;font-weight:900;color:var(--text)">#${pfEsc(d.numero_pedido)}</span>
            <span style="font-size:12px;color:var(--text2)">${sep?.total_itens ?? '—'} itens · ${sep?.skus ?? '—'} SKUs</span>
          </div>
          ${(sep?.cliente || envioBdg) ? `<div style="display:flex;align-items:center;gap:8px;margin-top:5px">
            ${sep?.cliente ? `<span style="font-size:12px;color:var(--text2)">${pfEsc(sep.cliente)}</span>` : ''}
            ${envioBdg}
          </div>` : ''}
        </div>
        ${totalMin != null ? `<div style="background:var(--surface);border:1px solid var(--border);border-radius:20px;padding:5px 18px;color:var(--text);font-size:13px;font-weight:700">Total: ${_horasStr(Math.round(totalMin))}</div>` : ''}
      </div>
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:12px;padding:14px">
        ${sepCard}${repCard}${ckCard}${embCard}
      </div>
      ${pfRenderItensProblemaCheckout(d.itens_com_problema)}
      <details style="border-top:1px solid var(--border)">
        <summary style="padding:12px 18px;cursor:pointer;font-size:12px;font-weight:800;color:var(--text);letter-spacing:.3px">Mapa do Caminho</summary>
        ${pfRenderMapaCaminho(itens)}
      </details>
      ${itensSecao}
    </div>`;
}

// Quebra do tempo do checkout em fila / espera do item / trabalho (calculada
// no servidor por lib/checkout-etapas.js). Sem sessões registradas não há como
// separar — nesse caso não mostra nada e o card fica só com o total.
function pfRenderEtapasCheckout(et) {
  if (!et || et.sem_detalhe || et.fila_min == null) return '';
  const total = Number(et.total_min) || 0;
  const fmt = m => (m > 0 ? pfFmtTempo(m) : '0 min');
  const partes = [
    { rot: 'Tempo de fila',     min: et.fila_min,        cor: 'var(--amber)', dica: 'esperando alguém pegar o pedido' },
    { rot: 'Espera do item',    min: et.espera_item_min, cor: 'var(--red)',   dica: 'parado aguardando item faltante' },
    { rot: 'Tempo de trabalho', min: et.trabalho_min,    cor: 'var(--green)', dica: 'conferindo/fechando o pedido', semRegistro: !et.trabalho_registrado },
  ];
  const barra = total > 0 ? partes.map(p => {
    const w = Math.max(0, Math.min(100, (Number(p.min) || 0) / total * 100));
    return w > 0 ? `<span style="width:${w.toFixed(1)}%;background:${p.cor};display:block;height:100%"></span>` : '';
  }).join('') : '';
  return `
    <div style="margin-top:10px">
      <div style="font-size:11px;font-weight:800;color:var(--text3);letter-spacing:.4px;margin-bottom:5px">ONDE O TEMPO FOI</div>
      ${barra ? `<div style="display:flex;height:6px;border-radius:3px;overflow:hidden;background:var(--surface2);margin-bottom:6px">${barra}</div>` : ''}
      ${partes.map(p => `
        <div style="display:flex;justify-content:space-between;align-items:baseline;gap:8px;padding:3px 0" title="${pfEsc(p.dica)}">
          <span style="font-size:11px;color:var(--text2)"><span style="display:inline-block;width:7px;height:7px;border-radius:50%;background:${p.cor};margin-right:6px"></span>${p.rot}</span>
          ${p.semRegistro
            ? '<span style="font-size:11px;color:var(--text3);font-style:italic">sem registro</span>'
            : `<span style="font-size:12px;font-weight:700;color:var(--text)">${fmt(Number(p.min) || 0)}</span>`}
        </div>`).join('')}
    </div>`;
}

// Avisos de reposição do pedido. O aviso ainda em aberto (pendente/verificando)
// fica em destaque — antes o card dizia "Sem reposições" mesmo com aviso parado.
function pfRenderAvisosReposicao(avisos) {
  if (!avisos || !avisos.length) return '';
  const rotulo = { pendente:'Pendente', verificando:'Verificando', encontrado:'Encontrado', abastecido:'Abastecido', nao_encontrado:'Não encontrado' };
  const dm = v => (v && String(v).length >= 10 ? `${String(v).slice(8, 10)}/${String(v).slice(5, 7)}` : '');
  const hm = v => (v ? String(v).slice(0, 5) : '');
  return avisos.map(a => {
    const aberto = a.status === 'pendente' || a.status === 'verificando';
    const ini = a.data_aviso && a.hora_aviso ? new Date(`${a.data_aviso}T${a.hora_aviso}`).getTime() : NaN;
    const idadeMin = aberto && !isNaN(ini) ? Math.max(0, Math.round((Date.now() - ini) / 60000)) : null;
    const cor = aberto ? 'var(--red)' : 'var(--green)';
    const bg  = aberto ? 'rgba(201,82,79,.10)' : 'var(--surface2)';
    const borda = aberto ? 'border:1px solid rgba(201,82,79,.35);' : '';
    return `
      <div style="padding:7px 8px;background:${bg};${borda}border-radius:8px;margin-bottom:6px">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;margin-bottom:3px">
          <span style="font-size:11px;font-weight:800;color:${cor}">${aberto ? '⚠ ' : ''}Aviso ${pfEsc(rotulo[a.status] || a.status || '')}</span>
          ${idadeMin != null ? `<span style="font-size:11px;color:var(--text3)">há ${pfFmtTempo(idadeMin)}</span>` : ''}
        </div>
        <div style="font-size:11px;font-weight:700;color:var(--text)">${pfEsc(a.codigo || '')} — ${pfEsc((a.descricao || '').slice(0, 30))}</div>
        <div style="font-size:11px;color:var(--text3);margin-top:2px">
          avisado ${hm(a.hora_aviso)} ${dm(a.data_aviso)}${a.separador_nome ? ' por ' + pfEsc(a.separador_nome) : ''}${a.repositor ? ' · repositor ' + pfEsc(a.repositor) : ''}${a.hora_reposto ? ' · resolvido ' + hm(a.hora_reposto) : ''}
        </div>
      </div>`;
  }).join('');
}

// Itens que o checkout marcou com X (errados) — histórico ligado ao
// separador, gravado em checkout_itens_conferencia. Só aparece quando tem
// algo pra mostrar; não é uma penalidade, é só um registro pra revisão.
function pfRenderItensProblemaCheckout(lista) {
  if (!lista || !lista.length) return '';
  const fmtHora = v => (v || '').slice(0, 5) || '—';
  return `
    <div style="margin:0 14px 14px;padding:12px 14px;background:rgba(201,82,79,.08);border:1px solid rgba(201,82,79,.3);border-radius:10px">
      <div style="font-size:11px;font-weight:800;color:var(--red);letter-spacing:.3px;margin-bottom:8px">
        ⚠ ${lista.length} item(ns) marcado(s) com problema no checkout
      </div>
      ${lista.map(it => `
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;padding:6px 0;border-top:1px solid rgba(201,82,79,.15)">
          <div style="min-width:0">
            <span style="font-family:'Space Mono',monospace;font-size:11px;font-weight:700;color:var(--text)">${pfEsc(it.codigo || '—')}</span>
            <span style="font-size:12px;color:var(--text2);margin-left:6px">${pfEsc(it.descricao || '—')}</span>
          </div>
          <div style="text-align:right;flex-shrink:0;font-size:11px;color:var(--text3)">
            separado por <b style="color:var(--text2)">${pfEsc(it.separador_nome || '—')}</b> ·
            visto por ${pfEsc(it.operador_nome || '—')} às ${fmtHora(it.hora)}
          </div>
        </div>`).join('')}
    </div>`;
}
