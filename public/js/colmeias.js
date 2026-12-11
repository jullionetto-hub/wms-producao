/* ══ WMS — Colmeias ══
   Responde uma pergunta: o que está na colmeia atende os pedidos? Para cada código:
   Abastecido (o que foi colocado) − Pedidos (a sair + já saídos desde o cadastro) = Sobra.
   Os números vêm calculados ao vivo de routes/colmeias.js. Quando a sobra chega ao
   estoque mínimo a situação vira "Repor"; abaixo de zero, "Falta".
══════════════════════════════════════════════════════════════════════ */

'use strict';

let _colmeias = [];
let _colmeiaAbastecerId = null;
let _colmeiaMinimoId = null;
let _colmeiaEnderecoId = null;

function renderizarPagColmeias() {
  const pag = document.getElementById('pag-colmeias');
  if (!pag) return;

  pag.innerHTML = `
  <div style="padding:0 0 32px">
    <div class="pg-title" style="margin-bottom:16px">
      Colmeias
      <button onclick="abrirModalNovaColmeia()" class="btn btn-primary btn-sm" style="float:right"><i class="ti ti-plus" aria-hidden="true"></i> Nova Colmeia</button>
    </div>

    <div id="colmeias-alerta"></div>

    <div id="colmeias-resumo" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px;margin-bottom:16px"></div>

    <div class="card" style="padding:0;overflow:hidden">
      <div class="tabela-wrap">
        <table>
          <thead>
            <tr>
              <th>CÓDIGO</th>
              <th>ENDEREÇO</th>
              <th>DESCRIÇÃO</th>
              <th>ABASTECIDO</th>
              <th title="Unidades pedidas: a sair + já saídas desde o cadastro">PEDIDOS</th>
              <th title="Abastecido menos pedidos">SOBRA</th>
              <th>MÍNIMO</th>
              <th>SITUAÇÃO</th>
              <th></th>
            </tr>
          </thead>
          <tbody id="colmeias-tbody">
            <tr><td colspan="9" style="padding:32px;text-align:center;color:var(--text3)">Carregando...</td></tr>
          </tbody>
        </table>
      </div>
    </div>
  </div>

  <!-- MODAL: Nova Colmeia -->
  <div id="modal-colmeia" class="modal-overlay">
    <div class="modal-card" style="max-width:400px;text-align:left">
      <div class="modal-hd">Nova Colmeia</div>
      <div style="display:flex;flex-direction:column;gap:12px;margin-bottom:22px">
        <div>
          <div style="font-size:11px;font-weight:700;color:var(--text3);letter-spacing:.3px;margin-bottom:4px">CÓDIGO DO PRODUTO</div>
          <input id="colmeia-codigo" placeholder="ex: MVELS8008" class="input" oninput="agendarBuscaProduto()" autocomplete="off"
            style="width:100%;padding:9px 12px;background:var(--surface2);border:1px solid var(--border);border-radius:8px;color:var(--text);font-size:13px">
          <div id="colmeia-codigo-info" style="font-size:11px;color:var(--text3);margin-top:4px"></div>
        </div>
        <div>
          <div style="font-size:11px;font-weight:700;color:var(--text3);letter-spacing:.3px;margin-bottom:4px">ENDEREÇO DA COLMEIA</div>
          <input id="colmeia-endereco" placeholder="ex: Bancada 3 / Colmeia B12" class="input"
            style="width:100%;padding:9px 12px;background:var(--surface2);border:1px solid var(--border);border-radius:8px;color:var(--text);font-size:13px">
          <div style="font-size:11px;color:var(--text3);margin-top:4px">Onde essa colmeia fica fisicamente — pra identificar qual é qual.</div>
        </div>
        <div>
          <div style="font-size:11px;font-weight:700;color:var(--text3);letter-spacing:.3px;margin-bottom:4px">DESCRIÇÃO (OPCIONAL)</div>
          <input id="colmeia-descricao" placeholder="ex: MyHoney Mel Estimulante 8ml" class="input"
            style="width:100%;padding:9px 12px;background:var(--surface2);border:1px solid var(--border);border-radius:8px;color:var(--text);font-size:13px">
        </div>
        <div>
          <div style="font-size:11px;font-weight:700;color:var(--text3);letter-spacing:.3px;margin-bottom:4px">QUANTIDADE ABASTECIDA</div>
          <input id="colmeia-quantidade" type="number" min="1" placeholder="ex: 485" class="input"
            style="width:100%;padding:9px 12px;background:var(--surface2);border:1px solid var(--border);border-radius:8px;color:var(--text);font-size:13px">
        </div>
        <div>
          <div style="font-size:11px;font-weight:700;color:var(--text3);letter-spacing:.3px;margin-bottom:4px">ESTOQUE MÍNIMO (ALERTA)</div>
          <input id="colmeia-minimo" type="number" min="0" placeholder="ex: 50" class="input"
            style="width:100%;padding:9px 12px;background:var(--surface2);border:1px solid var(--border);border-radius:8px;color:var(--text);font-size:13px">
          <div style="font-size:11px;color:var(--text3);margin-top:4px">Quando a sobra (abastecido menos pedidos) chegar a esse valor, a situação vira "Repor".</div>
        </div>
      </div>
      <div class="modal-actions">
        <button class="btn btn-outline" onclick="fecharModalColmeia()">Cancelar</button>
        <button class="btn btn-primary" onclick="salvarNovaColmeia()">Salvar</button>
      </div>
    </div>
  </div>

  <!-- MODAL: Pedidos pendentes -->
  <div id="modal-colmeia-pendentes" class="modal-overlay">
    <div class="modal-card" style="max-width:520px;text-align:left">
      <div class="modal-hd">Pedidos a sair</div>
      <div id="colmeia-pendentes-sub" class="modal-body" style="text-align:left;margin-bottom:12px"></div>
      <div class="tabela-wrap" style="max-height:50vh;overflow:auto;margin-bottom:22px">
        <table>
          <thead><tr><th>PEDIDO</th><th>SITUAÇÃO</th><th>AGUARDANDO DESDE</th><th style="text-align:right">QTD.</th></tr></thead>
          <tbody id="colmeia-pendentes-tbody"></tbody>
        </table>
      </div>
      <div class="modal-actions">
        <button class="btn btn-outline" onclick="fecharModalPendentes()">Fechar</button>
      </div>
    </div>
  </div>

  <!-- MODAL: Abastecer -->
  <div id="modal-colmeia-abastecer" class="modal-overlay">
    <div class="modal-card" style="max-width:360px;text-align:left">
      <div class="modal-hd">Abastecer colmeia</div>
      <div id="colmeia-abastecer-sub" class="modal-body" style="text-align:left;margin-bottom:12px"></div>
      <div style="margin-bottom:22px">
        <div style="font-size:11px;font-weight:700;color:var(--text3);letter-spacing:.3px;margin-bottom:4px">QUANTIDADE A ADICIONAR</div>
        <input id="colmeia-qtd-abastecer" type="number" min="1" placeholder="ex: 200" class="input"
          style="width:100%;padding:9px 12px;background:var(--surface2);border:1px solid var(--border);border-radius:8px;color:var(--text);font-size:13px">
      </div>
      <div class="modal-actions">
        <button class="btn btn-outline" onclick="fecharModalAbastecer()">Cancelar</button>
        <button class="btn btn-primary" onclick="salvarAbastecimento()">Adicionar</button>
      </div>
    </div>
  </div>

  <!-- MODAL: Editar estoque mínimo -->
  <div id="modal-colmeia-minimo" class="modal-overlay">
    <div class="modal-card" style="max-width:340px;text-align:left">
      <div class="modal-hd">Estoque mínimo</div>
      <div id="colmeia-minimo-sub" class="modal-body" style="text-align:left;margin-bottom:12px"></div>
      <div style="margin-bottom:22px">
        <div style="font-size:11px;font-weight:700;color:var(--text3);letter-spacing:.3px;margin-bottom:4px">NOVO ESTOQUE MÍNIMO</div>
        <input id="colmeia-novo-minimo" type="number" min="0" placeholder="ex: 50" class="input"
          style="width:100%;padding:9px 12px;background:var(--surface2);border:1px solid var(--border);border-radius:8px;color:var(--text);font-size:13px">
      </div>
      <div class="modal-actions">
        <button class="btn btn-outline" onclick="fecharModalMinimo()">Cancelar</button>
        <button class="btn btn-primary" onclick="salvarMinimo()">Salvar</button>
      </div>
    </div>
  </div>

  <!-- MODAL: Editar endereço -->
  <div id="modal-colmeia-endereco" class="modal-overlay">
    <div class="modal-card" style="max-width:360px;text-align:left">
      <div class="modal-hd">Endereço da colmeia</div>
      <div id="colmeia-endereco-sub" class="modal-body" style="text-align:left;margin-bottom:12px"></div>
      <div style="margin-bottom:22px">
        <div style="font-size:11px;font-weight:700;color:var(--text3);letter-spacing:.3px;margin-bottom:4px">NOVO ENDEREÇO</div>
        <input id="colmeia-novo-endereco" placeholder="ex: Bancada 3 / Colmeia B12" class="input"
          style="width:100%;padding:9px 12px;background:var(--surface2);border:1px solid var(--border);border-radius:8px;color:var(--text);font-size:13px">
      </div>
      <div class="modal-actions">
        <button class="btn btn-outline" onclick="fecharModalEndereco()">Cancelar</button>
        <button class="btn btn-primary" onclick="salvarEndereco()">Salvar</button>
      </div>
    </div>
  </div>
  `;

  carregarColmeias();
}

async function carregarColmeias() {
  const tbody = document.getElementById('colmeias-tbody');
  const dados = await apiFetch('/colmeias');
  if (!dados || dados.erro) {
    if (tbody) tbody.innerHTML = `<tr><td colspan="9" style="padding:32px;text-align:center;color:var(--red)">Erro ao carregar colmeias.</td></tr>`;
    return;
  }
  _colmeias = dados;
  renderAlertaColmeias();
  renderResumoColmeias();
  renderTabelaColmeias();
}

// Os totais são por código: o mesmo produto pode ter mais de uma linha de colmeia.
function _sobra(c) { return c.saldo_codigo - c.pendente; }

function _situacaoColmeia(c) {
  const sobra = _sobra(c);
  if (sobra < 0) return { label: `Falta ${(-sobra).toLocaleString('pt-BR')}`, cls: 'badge-danger', cor: 'var(--red)' };
  if (sobra === 0 || (c.minimo_codigo > 0 && sobra <= c.minimo_codigo)) return { label: 'Repor', cls: 'badge-warning', cor: 'var(--amber)' };
  return { label: 'Atende', cls: 'badge-success', cor: 'var(--green)' };
}

function _umaPorCodigo() {
  return [...new Map(_colmeias.map(c => [String(c.codigo).toUpperCase(), c])).values()];
}

function renderAlertaColmeias() {
  const wrap = document.getElementById('colmeias-alerta');
  if (!wrap) return;
  const repor = _umaPorCodigo().filter(c => _situacaoColmeia(c).label !== 'Atende');
  if (!repor.length) { wrap.innerHTML = ''; return; }

  wrap.innerHTML = `
    <div style="background:rgba(201,82,79,.1);border:1px solid rgba(201,82,79,.35);border-radius:var(--r-sm);padding:12px 16px;margin-bottom:16px;display:flex;gap:10px;align-items:flex-start">
      <i class="ti ti-alert-triangle" aria-hidden="true" style="color:var(--red);font-size:18px;margin-top:1px"></i>
      <div>
        <div style="font-size:13px;font-weight:700;color:var(--red);margin-bottom:4px">${repor.length} código${repor.length > 1 ? 's' : ''} para repor</div>
        <div style="font-size:12px;color:var(--text2)">${repor.map(c => `${escHtml(c.codigo)} (${_sobra(c) < 0 ? _situacaoColmeia(c).label.toLowerCase() : `sobra ${_sobra(c).toLocaleString('pt-BR')}`})`).join(' · ')}</div>
      </div>
    </div>`;
}

function renderResumoColmeias() {
  const wrap = document.getElementById('colmeias-resumo');
  if (!wrap) return;
  const codigos = _umaPorCodigo();
  const abastecido = _colmeias.reduce((s, c) => s + c.quantidade_total, 0);
  const pedidos    = _colmeias.reduce((s, c) => s + c.consumido, 0) + codigos.reduce((s, c) => s + c.pendente, 0);
  const faltando   = codigos.reduce((s, c) => s + Math.max(0, -_sobra(c)), 0);
  const repor      = codigos.filter(c => _situacaoColmeia(c).label !== 'Atende').length;

  const cards = [
    ['Colmeias ativas', _colmeias.length, 'var(--text)'],
    ['Total abastecido', abastecido.toLocaleString('pt-BR'), 'var(--text)'],
    ['Total pedido', pedidos.toLocaleString('pt-BR'), 'var(--amber)'],
    ['Unidades faltando', faltando.toLocaleString('pt-BR'), faltando > 0 ? 'var(--red)' : 'var(--text3)'],
    ['Códigos para repor', repor, repor > 0 ? 'var(--red)' : 'var(--text3)'],
  ];
  wrap.innerHTML = cards.map(([label, value, color]) => `
    <div class="stat-card">
      <div class="stat-card-label">${label}</div>
      <div class="stat-card-value" style="color:${color};font-size:22px">${value}</div>
    </div>`).join('');
}

function renderTabelaColmeias() {
  const tbody = document.getElementById('colmeias-tbody');
  if (!tbody) return;
  if (!_colmeias.length) {
    tbody.innerHTML = `<tr><td colspan="9" style="padding:40px;text-align:center;color:var(--text3)">Nenhuma colmeia cadastrada ainda.</td></tr>`;
    return;
  }
  tbody.innerHTML = _colmeias.map(c => {
    const sit = _situacaoColmeia(c);
    const pedidos = c.consumido + c.pendente;
    return `
    <tr>
      <td style="font-weight:700;font-family:'Space Mono',monospace;white-space:nowrap">${c.codigo}</td>
      <td>
        <span style="color:var(--text2)">${c.endereco || '—'}</span>
        <button onclick='abrirModalEndereco(${c.id},${JSON.stringify(c.codigo)},${JSON.stringify(c.endereco||"")})' class="btn btn-outline btn-sm" title="Editar endereço" style="padding:3px 6px;margin-left:4px"><i class="ti ti-pencil" aria-hidden="true"></i></button>
      </td>
      <td style="color:var(--text2);max-width:200px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${c.descricao ? escHtml(c.descricao) : '—'}</td>
      <td>${c.quantidade_total.toLocaleString('pt-BR')}</td>
      <td>${c.pendente > 0
        ? `<button onclick="abrirModalPendentes(${c.id})" class="btn btn-outline btn-sm" title="Ver os pedidos a sair" style="padding:3px 8px">${pedidos.toLocaleString('pt-BR')}</button>`
        : pedidos.toLocaleString('pt-BR')}${c.consumido > 0 ? `<div style="font-size:11px;color:var(--text3)">${c.consumido.toLocaleString('pt-BR')} já saíram</div>` : ''}</td>
      <td style="font-weight:700;font-size:15px;color:${sit.cor}">${_sobra(c).toLocaleString('pt-BR')}</td>
      <td>
        <span style="color:var(--text3)">${c.estoque_minimo > 0 ? c.estoque_minimo.toLocaleString('pt-BR') : '—'}</span>
        <button onclick="abrirModalMinimo(${c.id},'${c.codigo}',${c.estoque_minimo})" class="btn btn-outline btn-sm" title="Editar estoque mínimo" style="padding:3px 6px;margin-left:4px"><i class="ti ti-pencil" aria-hidden="true"></i></button>
      </td>
      <td><span class="badge ${sit.cls}" style="white-space:nowrap">${sit.label}</span></td>
      <td style="text-align:right;white-space:nowrap">
        <button onclick="abrirModalAbastecer(${c.id},'${c.codigo}')" class="btn btn-outline btn-sm" title="Abastecer"><i class="ti ti-plus" aria-hidden="true"></i></button>
        <button onclick="excluirColmeia(${c.id},'${c.codigo}')" class="btn btn-outline btn-sm" title="Remover" style="color:var(--red)"><i class="ti ti-trash" aria-hidden="true"></i></button>
      </td>
    </tr>`;
  }).join('');
}

// Ao digitar o código, preenche endereço e descrição. Nunca apaga o que a pessoa escreveu: só troca
// campo vazio ou que ainda está com o valor preenchido automaticamente.
let _buscaProdutoTimer = null;
const _autoPreenchido = {};

function _preencherAuto(id, valor) {
  const campo = document.getElementById(id);
  if (!campo || (campo.value && campo.value !== _autoPreenchido[id])) return;
  campo.value = valor;
  _autoPreenchido[id] = valor;
}

function agendarBuscaProduto() {
  clearTimeout(_buscaProdutoTimer);
  // código mudou: o que veio do código anterior não vale mais
  _preencherAuto('colmeia-endereco', '');
  _preencherAuto('colmeia-descricao', '');
  document.getElementById('colmeia-codigo-info').textContent = '';
  _buscaProdutoTimer = setTimeout(buscarProdutoColmeia, 400);
}

async function buscarProdutoColmeia() {
  const campo = document.getElementById('colmeia-codigo');
  const codigo = campo.value.trim();
  if (!codigo) return;
  const r = await apiFetch(`/colmeias/produto?codigo=${encodeURIComponent(codigo)}`);
  if (!r || r.erro || campo.value.trim() !== codigo) return;   // resposta atrasada de outro código
  if (!r.encontrado) {
    document.getElementById('colmeia-codigo-info').textContent = 'Código não encontrado no catálogo nem nos pedidos — preencha manualmente.';
    return;
  }
  _preencherAuto('colmeia-endereco', r.endereco);
  _preencherAuto('colmeia-descricao', r.descricao);
}

// Lista os pedidos ainda a sair que entram na coluna Pedidos.
let _pendentesCodigo = null;

async function abrirModalPendentes(id) {
  const c = _colmeias.find(x => x.id === id);
  if (!c) return;
  _pendentesCodigo = c.codigo;
  const sub = document.getElementById('colmeia-pendentes-sub');
  const tbody = document.getElementById('colmeia-pendentes-tbody');
  sub.textContent = `${c.codigo} — carregando...`;
  tbody.innerHTML = '';
  document.getElementById('modal-colmeia-pendentes').style.display = 'flex';

  const lista = await apiFetch(`/colmeias/pendentes?codigo=${encodeURIComponent(c.codigo)}`);
  if (_pendentesCodigo !== c.codigo) return;   // abriu outro código enquanto carregava
  if (!lista || lista.erro) { sub.textContent = 'Erro ao carregar os pedidos.'; return; }
  const total = lista.reduce((s, p) => s + p.quantidade, 0);
  sub.textContent = `${c.codigo} — ${total.toLocaleString('pt-BR')} unidade(s) em ${lista.length} pedido(s)`;
  tbody.innerHTML = lista.map(p => `
    <tr>
      <td style="font-family:'Space Mono',monospace">${escHtml(p.numero_pedido)}</td>
      <td>${escHtml(p.status)}</td>
      <td>${escHtml(p.aguardando_desde || '—')}</td>
      <td style="text-align:right;font-weight:700">${p.quantidade.toLocaleString('pt-BR')}</td>
    </tr>`).join('');
}

function fecharModalPendentes() {
  _pendentesCodigo = null;
  document.getElementById('modal-colmeia-pendentes').style.display = 'none';
}

function abrirModalNovaColmeia() {
  clearTimeout(_buscaProdutoTimer);
  document.getElementById('colmeia-codigo-info').textContent = '';
  document.getElementById('colmeia-codigo').value = '';
  document.getElementById('colmeia-endereco').value = '';
  document.getElementById('colmeia-descricao').value = '';
  document.getElementById('colmeia-quantidade').value = '';
  document.getElementById('colmeia-minimo').value = '';
  document.getElementById('modal-colmeia').style.display = 'flex';
}
function fecharModalColmeia() {
  document.getElementById('modal-colmeia').style.display = 'none';
}

async function salvarNovaColmeia() {
  const codigo = document.getElementById('colmeia-codigo').value.trim();
  const endereco = document.getElementById('colmeia-endereco').value.trim();
  const descricao = document.getElementById('colmeia-descricao').value.trim();
  const quantidade = parseInt(document.getElementById('colmeia-quantidade').value);
  const estoque_minimo = parseInt(document.getElementById('colmeia-minimo').value) || 0;
  if (!codigo) { toast('Informe o código do produto', 'erro'); return; }
  if (!quantidade || quantidade <= 0) { toast('Informe uma quantidade válida', 'erro'); return; }
  if (estoque_minimo < 0) { toast('Estoque mínimo inválido', 'erro'); return; }

  const r = await apiFetch('/colmeias', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ codigo, endereco, descricao, quantidade, estoque_minimo }),
  });
  if (!r || r.erro) return;
  toast('Colmeia cadastrada!', 'sucesso');
  fecharModalColmeia();
  carregarColmeias();
}

function abrirModalAbastecer(id, codigo) {
  _colmeiaAbastecerId = id;
  document.getElementById('colmeia-abastecer-sub').textContent = `Código ${codigo}`;
  document.getElementById('colmeia-qtd-abastecer').value = '';
  document.getElementById('modal-colmeia-abastecer').style.display = 'flex';
}
function fecharModalAbastecer() {
  document.getElementById('modal-colmeia-abastecer').style.display = 'none';
  _colmeiaAbastecerId = null;
}

async function salvarAbastecimento() {
  const quantidade = parseInt(document.getElementById('colmeia-qtd-abastecer').value);
  if (!quantidade || quantidade <= 0) { toast('Informe uma quantidade válida', 'erro'); return; }
  const r = await apiFetch(`/colmeias/${_colmeiaAbastecerId}/abastecer`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ quantidade }),
  });
  if (!r || r.erro) return;
  toast('Abastecimento registrado!', 'sucesso');
  fecharModalAbastecer();
  carregarColmeias();
}

function abrirModalMinimo(id, codigo, minimoAtual) {
  _colmeiaMinimoId = id;
  document.getElementById('colmeia-minimo-sub').textContent = `Código ${codigo}`;
  document.getElementById('colmeia-novo-minimo').value = minimoAtual || '';
  document.getElementById('modal-colmeia-minimo').style.display = 'flex';
}
function fecharModalMinimo() {
  document.getElementById('modal-colmeia-minimo').style.display = 'none';
  _colmeiaMinimoId = null;
}

async function salvarMinimo() {
  const estoque_minimo = parseInt(document.getElementById('colmeia-novo-minimo').value);
  if (isNaN(estoque_minimo) || estoque_minimo < 0) { toast('Informe um valor válido', 'erro'); return; }
  const r = await apiFetch(`/colmeias/${_colmeiaMinimoId}/minimo`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ estoque_minimo }),
  });
  if (!r || r.erro) return;
  toast('Estoque mínimo atualizado!', 'sucesso');
  fecharModalMinimo();
  carregarColmeias();
}

function abrirModalEndereco(id, codigo, enderecoAtual) {
  _colmeiaEnderecoId = id;
  document.getElementById('colmeia-endereco-sub').textContent = `Código ${codigo}`;
  document.getElementById('colmeia-novo-endereco').value = enderecoAtual || '';
  document.getElementById('modal-colmeia-endereco').style.display = 'flex';
}
function fecharModalEndereco() {
  document.getElementById('modal-colmeia-endereco').style.display = 'none';
  _colmeiaEnderecoId = null;
}

async function salvarEndereco() {
  const endereco = document.getElementById('colmeia-novo-endereco').value.trim();
  const r = await apiFetch(`/colmeias/${_colmeiaEnderecoId}/endereco`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ endereco }),
  });
  if (!r || r.erro) return;
  toast('Endereço atualizado!', 'sucesso');
  fecharModalEndereco();
  carregarColmeias();
}

function excluirColmeia(id, codigo) {
  wmsConfirm(
    { titulo: 'Remover colmeia?', sub: `A colmeia do código ${codigo} será removida da lista.`, btnOk: 'Remover' },
    async () => {
      const r = await apiFetch(`/colmeias/${id}`, { method: 'DELETE' });
      if (!r || r.erro) return;
      toast('Colmeia removida!', 'sucesso');
      carregarColmeias();
    }
  );
}
