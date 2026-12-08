/* ══ Sugestão de substituto — botão nas telas de Liberação e Protocolo ══
   Mostra os produtos que podem ser oferecidos no lugar do item em falta, monta a mensagem
   de WhatsApp (quem envia é a pessoa) e registra a resposta do cliente.
   Não altera pedido nem estoque. O telefone digitado não é guardado. */

const TROCA_ROTULO = {
  contatado:    { texto: 'Cliente contatado', cor: '--amber' },
  aceitou:      { texto: 'Troca aceita',      cor: '--green' },
  estorno:      { texto: 'Quer estorno',      cor: '--red' },
  sem_resposta: { texto: 'Sem resposta',      cor: '--text3' },
};

// HTML do botão (código e quantidade vão em data-*, nunca dentro do onclick)
function btnSubstituto(codigo, quantidade, avisoId) {
  if (!codigo) return '';
  return `<button type="button" class="btn btn-outline btn-sm" style="white-space:nowrap"
    data-codigo="${escHtml(codigo)}" data-qtd="${parseInt(quantidade) || 1}" data-aviso="${parseInt(avisoId) || ''}"
    onclick="abrirSubstitutos(this.dataset.codigo, this.dataset.qtd, this.dataset.aviso)">Substituto</button>`;
}

// Selo com a resposta do cliente, para as listas (linha vem com troca_status e troca_codigo)
function seloTroca(r) {
  const t = TROCA_ROTULO[r.troca_status];
  if (!t) return '';
  const codigo = r.troca_status === 'aceitou' && r.troca_codigo ? ' → ' + escHtml(r.troca_codigo) : '';
  return `<div style="font-size:11px;font-weight:800;color:var(${t.cor});white-space:nowrap">${t.texto}${codigo}</div>`;
}

// Número brasileiro com DDD → formato do wa.me (55 + DDD + número). Inválido → ''
function telefoneWhatsApp(valor) {
  const n = String(valor || '').replace(/\D/g, '').replace(/^0+/, '');
  if (n.length === 10 || n.length === 11) return '55' + n;
  if ((n.length === 12 || n.length === 13) && n.startsWith('55')) return n;
  return '';
}

const _substReais = v => 'R$ ' + Number(v || 0).toFixed(2).replace('.', ',');

function primeiroNome(cliente) {
  const n = String(cliente || '').trim().split(/\s+/)[0] || '';
  return n ? n[0].toUpperCase() + n.slice(1).toLowerCase() : '';
}

// A primeira mensagem não cita produto: outra pessoa pode ver a tela do cliente
function mensagemInicial({ cliente, numero_pedido }) {
  const nome = primeiroNome(cliente);
  return `Olá${nome ? ', ' + nome : ''}! Aqui é da Miess, sobre o seu pedido${numero_pedido ? ' nº ' + numero_pedido : ''}. `
    + 'Um dos itens ficou indisponível. Temos uma opção parecida para enviar no lugar, ou podemos fazer o estorno. '
    + 'Posso te mandar os detalhes?';
}

function mensagemDetalhes(original, s) {
  const variacoes = Object.values(s.variacoes || {}).join(', ');
  return `A opção para o lugar do item em falta é: ${s.nome}${variacoes ? ' (' + variacoes + ')' : ''}. `
    + `No site ela está ${_substReais(s.preco)} e o item original ${_substReais(original.preco)}.`
    + (s.link ? `\nFoto e descrição: ${s.link}` : '')
    + '\nPosso enviar essa opção, ou você prefere o estorno?';
}

let _subst = null;   // janela aberta: { avisoId, contato, original, sugestoes, escolhida }

async function abrirSubstitutos(codigo, quantidade, avisoId) {
  fecharSubstitutos();
  const janela = _subst = { avisoId: parseInt(avisoId) || 0, contato: null, original: null, sugestoes: [], escolhida: -1 };
  const fundo = document.createElement('div');
  fundo.id = 'modal-substitutos';
  fundo.className = 'modal-overlay';
  fundo.style.display = 'flex';
  fundo.onclick = e => { if (e.target === fundo) fecharSubstitutos(); };
  fundo.innerHTML = `
    <div class="modal-card" style="max-width:720px;max-height:86vh;overflow-y:auto;text-align:left;padding:20px">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;margin-bottom:12px">
        <div class="modal-hd" style="margin:0">Substitutos para ${escHtml(codigo)}</div>
        <button type="button" class="btn btn-outline btn-sm" onclick="fecharSubstitutos()">Fechar</button>
      </div>
      <div id="subst-contato" style="font-size:13px"></div>
      <div id="subst-corpo" style="font-size:13px;color:var(--text3);padding:12px 0">Procurando produtos parecidos...</div>
    </div>`;
  document.body.appendChild(fundo);
  document.addEventListener('keydown', _substEsc);

  // O contato carrega separado: dá para registrar a resposta mesmo com o catálogo fora do ar
  if (janela.avisoId) {
    _substBuscar(`/substituicao/aviso/${janela.avisoId}`).then(r => {
      if (_subst !== janela || !r.ok) return;
      janela.contato = r.dados;
      renderContato();
    });
  }
  const p = new URLSearchParams({ codigo, quantidade: quantidade || 1 });
  const r = await _substBuscar(`/substituicao/sugestoes?${p}`);
  const corpo = document.getElementById('subst-corpo');
  if (!corpo || _subst !== janela) return;
  if (r.ok) { janela.original = r.dados.original; janela.sugestoes = r.dados.sugestoes; }
  corpo.innerHTML = r.ok ? renderSubstitutos(r.dados, !!janela.avisoId)
    : `<div style="color:var(--red)">${escHtml(r.dados.erro || 'Erro ao buscar substitutos')}</div>`;
}

async function _substBuscar(caminho, opcoes = {}) {
  try {
    const res = await fetch(`${API}${caminho}`, { credentials: 'include', ...opcoes });
    return { ok: res.ok, dados: await res.json() };
  } catch (e) {
    return { ok: false, dados: { erro: 'Sem conexão com o servidor.' } };
  }
}

function _substEsc(e) { if (e.key === 'Escape') fecharSubstitutos(); }

function fecharSubstitutos() {
  _subst = null;
  document.getElementById('modal-substitutos')?.remove();
  document.removeEventListener('keydown', _substEsc);
}

// Quadro do topo: resposta já registrada e botões de resposta
function renderContato() {
  const el = document.getElementById('subst-contato');
  if (!el || !_subst?.contato) return;
  const { numero_pedido, cliente, registro } = _subst.contato;
  const t = registro && TROCA_ROTULO[registro.status];
  const botao = (status, texto) => `<button type="button" class="btn btn-outline btn-sm" onclick="registrarResposta('${status}')">${texto}</button>`;
  el.innerHTML = `
    <div style="border:1px solid var(--border);border-radius:10px;padding:10px 12px;margin-bottom:10px">
      <div style="color:var(--text2)">${numero_pedido ? 'Pedido #' + escHtml(numero_pedido) : 'Sem pedido'}${cliente ? ' · ' + escHtml(cliente) : ''}</div>
      ${t ? `<div style="margin-top:4px"><b style="color:var(${t.cor})">${t.texto}</b>${registro.codigo_substituto ? ' · oferecido: ' + escHtml(registro.codigo_substituto) + ' ' + escHtml(registro.nome_substituto) : ''}${registro.registrado_por ? ' · por ' + escHtml(registro.registrado_por) : ''}</div>` : ''}
      <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;margin-top:8px">
        <span style="color:var(--text3)">Resposta do cliente:</span>
        ${registro?.codigo_substituto ? botao('aceitou', 'Aceitou a troca') : ''}
        ${botao('estorno', 'Quer estorno')}
        ${botao('sem_resposta', 'Sem resposta')}
      </div>
      <div id="subst-mensagem"></div>
    </div>`;
}

// Abre o quadro da mensagem para a sugestão escolhida
function prepararWhatsApp(indice) {
  const el = document.getElementById('subst-mensagem');
  const s = _subst?.sugestoes[indice];
  if (!el || !s) return toast('Aguarde carregar os dados do pedido.', 'aviso');
  const telefone = document.getElementById('subst-telefone')?.value || '';
  _subst.escolhida = indice;
  el.innerHTML = `
    <div style="margin-top:10px;border-top:1px solid var(--border);padding-top:10px">
      <div style="font-weight:700;color:var(--text);margin-bottom:6px">WhatsApp · oferecendo ${escHtml(s.codigo)}</div>
      <input id="subst-telefone" type="tel" placeholder="Telefone com DDD (copie do Abacos)" value="${escHtml(telefone)}"
        style="width:100%;padding:8px 12px;border-radius:8px;border:1px solid var(--border);background:var(--surface);color:var(--text);margin-bottom:6px"/>
      <textarea id="subst-texto" rows="5" style="width:100%;padding:8px 12px;border-radius:8px;border:1px solid var(--border);background:var(--surface);color:var(--text);font-family:inherit;resize:vertical">${escHtml(mensagemInicial(_subst.contato))}</textarea>
      <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:6px">
        <button type="button" class="btn btn-primary btn-sm" onclick="enviarWhatsApp()">Abrir no WhatsApp</button>
        <button type="button" class="btn btn-outline btn-sm" onclick="usarMensagem('inicial')">1ª mensagem</button>
        <button type="button" class="btn btn-outline btn-sm" onclick="usarMensagem('detalhes')">Mensagem com detalhes</button>
      </div>
    </div>`;
  el.scrollIntoView?.({ block: 'nearest' });
  document.getElementById('subst-telefone')?.focus();
}

function usarMensagem(tipo) {
  const texto = document.getElementById('subst-texto');
  const s = _subst?.sugestoes[_subst.escolhida];
  if (!texto || !s) return;
  texto.value = tipo === 'detalhes' ? mensagemDetalhes(_subst.original, s) : mensagemInicial(_subst.contato);
}

function enviarWhatsApp() {
  const fone = telefoneWhatsApp(document.getElementById('subst-telefone')?.value);
  const texto = document.getElementById('subst-texto')?.value.trim();
  if (!fone) return toast('Informe o telefone com DDD.', 'aviso');
  if (!texto) return toast('A mensagem está vazia.', 'aviso');
  window.open(`https://wa.me/${fone}?text=${encodeURIComponent(texto)}`, '_blank', 'noopener');
  // quem já aceitou não volta para "contatado" só por receber outra mensagem
  if (_subst.contato.registro?.status !== 'aceitou') registrarResposta('contatado', _subst.escolhida);
}

async function registrarResposta(status, indice) {
  const janela = _subst;
  if (!janela?.avisoId) return;
  const s = janela.sugestoes[indice];
  const corpo = { status };
  if (s) Object.assign(corpo, {
    codigo_substituto: s.codigo, nome_substituto: s.nome,
    preco_original: janela.original.preco, preco_substituto: s.preco,
  });
  const r = await _substBuscar(`/substituicao/aviso/${janela.avisoId}`, {
    method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo),
  });
  if (!r.ok) return toast(r.dados.erro || 'Não consegui registrar.', 'erro');
  toast(TROCA_ROTULO[status].texto + ' registrado.', 'sucesso');
  if (status === 'aceitou') toast('Lembre de trocar o item no pedido do Abacos.', 'aviso');
  // atualiza as listas que estiverem na tela
  if (document.getElementById('pag-liberacao')?.classList.contains('ativa')) carregarLiberacao();
  if (document.getElementById('pag-protocolo')?.classList.contains('ativa')) carregarProtocolo();
  if (_subst !== janela || !janela.contato) return;
  janela.contato.registro = r.dados.registro;
  // preserva telefone e mensagem enquanto redesenha o quadro
  const aberta = document.getElementById('subst-mensagem')?.firstElementChild;
  renderContato();
  if (aberta) document.getElementById('subst-mensagem')?.appendChild(aberta);
}

// A nota é só para ordenar; na tela vira um rótulo (não é porcentagem de semelhança)
function rotuloSemelhanca(nota) {
  return nota >= 75 ? 'Muito parecido' : nota >= 50 ? 'Parecido' : 'Opção distante';
}

function renderSubstitutos({ original, quantidade, estoque_atualizado_em, estoque_dias, estoque_antigo, sugestoes }, comContato) {
  const variacoes = v => Object.entries(v || {}).map(([k, x]) => `${escHtml(k)}: ${escHtml(x)}`).join(' · ');
  const link = s => /^https:\/\//.test(s.link) ? `<a href="${escHtml(s.link)}" target="_blank" rel="noopener" style="color:var(--accent)">ver no site</a>` : '';
  const saldo = s => s.disponivel === null
    ? '<span style="color:var(--text3)">sem saldo no WMS — conferir</span>'
    : `<span style="color:var(${s.disponivel >= quantidade && !estoque_antigo ? '--green' : '--amber'});font-weight:700">${s.disponivel} disponível${s.disponivel >= quantidade ? '' : ` (precisa de ${quantidade})`}</span>`;

  const quando = estoque_atualizado_em ? new Date(estoque_atualizado_em).toLocaleString('pt-BR') : null;
  const alerta = estoque_antigo ? `
    <div role="alert" style="border:2px solid var(--red);border-radius:10px;padding:10px 12px;margin-bottom:10px;color:var(--red);font-weight:700">
      Saldo desatualizado: importado há ${parseInt(estoque_dias)} dias (${escHtml(quando)}). As quantidades abaixo podem não existir mais.
      Confira no estoque ou importe um barras.xlsx atual.
    </div>` : '';

  const cabecalho = alerta + `
    <div style="background:var(--surface2);border-radius:10px;padding:10px 12px;margin-bottom:10px">
      <div style="font-weight:700;color:var(--text)">${escHtml(original.nome)}</div>
      <div style="color:var(--text2)">${variacoes(original.variacoes)} ${_substReais(original.preco)} · ${quantidade} un em falta ${link(original)}</div>
      ${original.disponivel > 0 ? `<div style="color:var(--amber);font-weight:700;margin-top:4px">O estoque ainda indica ${original.disponivel} un deste produto${original.localizacao ? ' em ' + escHtml(original.localizacao) : ''}. Vale conferir antes de trocar.</div>` : ''}
    </div>`;

  const lista = sugestoes.length ? sugestoes.map((s, i) => `
    <div style="border:1px solid var(--border);border-radius:10px;padding:10px 12px;margin-bottom:8px">
      <div style="display:flex;justify-content:space-between;gap:10px">
        <div style="min-width:0">
          <div style="font-weight:700;color:var(--text)">${escHtml(s.codigo)}</div>
          <div style="color:var(--text2)">${escHtml(s.nome)}</div>
        </div>
        <div style="text-align:right;white-space:nowrap">
          <div style="font-weight:800;color:var(--text)">${_substReais(s.preco)}</div>
          <div style="font-size:11px">${rotuloSemelhanca(s.nota)}</div>
        </div>
      </div>
      <div style="font-size:12px;margin-top:6px">${s.motivos.map(escHtml).join(' · ')}</div>
      <div style="font-size:12px;margin-top:4px">${saldo(s)}${s.localizacao ? ' · ' + escHtml(s.localizacao) : ''} · ${link(s)}</div>
      ${comContato ? `<div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:8px">
        <button type="button" class="btn btn-sm" style="background:var(--green);color:#fff" onclick="prepararWhatsApp(${i})">Chamar no WhatsApp</button>
        <button type="button" class="btn btn-outline btn-sm" onclick="registrarResposta('aceitou', ${i})">Cliente aceitou este</button>
      </div>` : ''}
    </div>`).join('')
    : '<div style="padding:12px 0">Nenhum produto do mesmo tipo, com preço próximo e disponível. Neste caso, ofereça o estorno.</div>';

  return cabecalho + lista + `<div style="font-size:11px;margin-top:8px">Preço atual do site (pode ser diferente do que o cliente pagou). ${quando ? 'Saldo do WMS importado em ' + escHtml(quando) + '.' : 'O WMS não tem saldo destes códigos.'} Combine a troca com o cliente antes de separar.</div>`;
}
