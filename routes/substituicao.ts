/* ══ GET /substituicao/sugestoes?codigo=X&quantidade=N ══
   Item em falta → até 8 produtos para oferecer no lugar. Só consulta, não altera nada.
   Cruza o catálogo da loja (categoria, marca, preço) com o que o WMS sabe:
     - produtos.disponivel (importação do barras.xlsx): sem saldo não é sugerido
     - avisos_repositor: código que faltou nos últimos 7 dias não é sugerido */

import express from 'express';
const router = express.Router();
import { db } from '../lib/db';
import { requerPerfil } from '../lib/auth';
import { dataHoraLocal, validarId } from '../lib/helpers';
import log from '../lib/logger';
import { buscarSku, variacoesDoProduto, maisVendidosDaCategoria, buscarPorTexto } from '../lib/catalogo-loja';
import { sugerir, termoDeBusca } from '../lib/substituicao';
import type { Linha } from '../types/db';

const LIMITE = 8;
const DIAS_FALTA_RECENTE = 7;
const DIAS_SALDO_VALIDO = 3;   // saldo importado há mais que isso é sinalizado na tela

type Produto = Pick<Linha<'produtos'>, 'codigo' | 'saldo' | 'disponivel' | 'localizacao' | 'atualizado_em'>;

router.get('/substituicao/sugestoes', requerPerfil('supervisor'), async (req, res) => {
  const codigo = String(req.query.codigo || '').trim();
  const quantidade = Math.max(1, parseInt(String(req.query.quantidade || '1'), 10) || 1);
  if (!codigo || codigo.length > 80) return res.status(400).json({ erro: 'Informe o código do produto.' });

  let original, candidatos;
  try {
    original = await buscarSku(codigo);
    if (!original) return res.status(404).json({ erro: `Código ${codigo} não encontrado no catálogo da loja.` });

    candidatos = [
      ...await variacoesDoProduto(original.produtoId),
      ...await maisVendidosDaCategoria(original.categoria),
    ];
    // Poucas opções: abre para a categoria de cima e depois procura pelo nome
    if (sugerir(original, candidatos).length < LIMITE) {
      const acima = original.categoria.replace(/\d+\/$/, '');
      candidatos.push(...await maisVendidosDaCategoria(acima).catch(() => []));
    }
    if (sugerir(original, candidatos).length < LIMITE) {
      candidatos.push(...await buscarPorTexto(termoDeBusca(original)).catch(() => []));
    }
  } catch (e) {
    log.warn({ err: e, codigo }, 'catálogo da loja indisponível');
    return res.status(502).json({ erro: 'Não consegui consultar o catálogo da loja agora. Tente de novo em instantes.' });
  }

  const todas = sugerir(original, candidatos);
  const codigos = [original.codigo, codigo, ...todas.map(s => s.codigo)].map(c => c.toUpperCase());

  const limite = new Date(dataHoraLocal().data + 'T12:00:00Z');
  limite.setUTCDate(limite.getUTCDate() - DIAS_FALTA_RECENTE);

  const [produtos, faltas] = await Promise.all([
    db.all<Produto>(`SELECT codigo, saldo, disponivel, localizacao, atualizado_em FROM produtos WHERE UPPER(codigo) = ANY($1)`, [codigos]),
    db.all<{ codigo: string }>(
      `SELECT DISTINCT UPPER(TRIM(codigo)) AS codigo FROM avisos_repositor
        WHERE UPPER(TRIM(codigo)) = ANY($1)
          AND (status IN ('nao_encontrado','busca_final','protocolo')
               OR (status = 'protocolado' AND data_aviso >= $2))`,
      [codigos, limite.toISOString().slice(0, 10)]),
  ]);
  const estoque = new Map(produtos.map(p => [p.codigo.toUpperCase(), p]));
  const emFalta = new Set(faltas.map(f => f.codigo));

  const sugestoes = todas
    .filter(s => !emFalta.has(s.codigo.toUpperCase()))
    .map(s => {
      const p = estoque.get(s.codigo.toUpperCase());
      return { ...s, disponivel: p ? Number(p.disponivel) || 0 : null, localizacao: p?.localizacao || '' };
    })
    .filter(s => s.disponivel === null || s.disponivel > 0)
    // quem tem saldo para a quantidade toda vem antes; saldo desconhecido vai para o fim
    .sort((a, b) => faixa(a.disponivel, quantidade) - faixa(b.disponivel, quantidade) || b.nota - a.nota)
    .slice(0, LIMITE);

  const doOriginal = estoque.get(original.codigo.toUpperCase()) || estoque.get(codigo.toUpperCase());
  // O saldo mais ANTIGO entre os que aparecem na tela: é ele que diz o quanto dá para confiar
  const datas = [doOriginal, ...sugestoes.map(s => estoque.get(s.codigo.toUpperCase()))]
    .map(p => p ? new Date(p.atualizado_em).getTime() : 0).filter(t => t > 0);
  const atualizado = datas.length ? Math.min(...datas) : 0;

  res.json({
    original: {
      ...original,
      disponivel: doOriginal ? Number(doOriginal.disponivel) || 0 : null,
      localizacao: doOriginal?.localizacao || '',
    },
    quantidade,
    estoque_atualizado_em: atualizado ? new Date(atualizado).toISOString() : null,
    estoque_dias: atualizado ? Math.floor((Date.now() - atualizado) / 86_400_000) : null,
    estoque_antigo: !!atualizado && Date.now() - atualizado > DIAS_SALDO_VALIDO * 86_400_000,
    sugestoes,
  });
});

/* ── Contato com o cliente ─────────────────────────────────────────────────── */
const STATUS = ['contatado', 'aceitou', 'estorno', 'sem_resposta'];

type Aviso = { numero_pedido: string; codigo: string; quantidade: number; cliente: string | null };

const buscarAviso = (id: number) => db.get<Aviso>(
  `SELECT COALESCE(p.numero_pedido, a.numero_pedido) AS numero_pedido, a.codigo, a.quantidade, p.cliente
     FROM avisos_repositor a LEFT JOIN pedidos p ON p.id = a.pedido_id WHERE a.id = $1`, [id]);

router.get('/substituicao/aviso/:id', requerPerfil('supervisor'), async (req, res) => {
  const id = validarId(req.params.id);
  if (!id) return res.status(400).json({ erro: 'ID invalido' });
  const aviso = await buscarAviso(id);
  if (!aviso) return res.status(404).json({ erro: 'Aviso não encontrado' });
  const registro = await db.get<Linha<'substituicoes'>>('SELECT * FROM substituicoes WHERE aviso_id = $1', [id]);
  res.json({ numero_pedido: aviso.numero_pedido || '', cliente: aviso.cliente || '', registro: registro || null });
});

router.put('/substituicao/aviso/:id', requerPerfil('supervisor'), async (req, res) => {
  const id = validarId(req.params.id);
  if (!id) return res.status(400).json({ erro: 'ID invalido' });
  const corpo = req.body || {};
  const status = String(corpo.status || '');
  if (!STATUS.includes(status)) return res.status(400).json({ erro: 'Resposta inválida' });
  const texto = (v: unknown, max: number) => String(v ?? '').trim().slice(0, max);
  const preco = (v: unknown) => Math.max(0, Number(v) || 0);
  const codigo = texto(corpo.codigo_substituto, 80);

  const aviso = await buscarAviso(id);
  if (!aviso) return res.status(404).json({ erro: 'Aviso não encontrado' });
  const atual = await db.get<Pick<Linha<'substituicoes'>, 'codigo_substituto'>>(
    'SELECT codigo_substituto FROM substituicoes WHERE aviso_id = $1', [id]);
  if (status === 'aceitou' && !codigo && !atual?.codigo_substituto) {
    return res.status(400).json({ erro: 'Escolha qual produto o cliente aceitou.' });
  }

  // Sem produto no pedido (estorno, sem resposta): mantém o que já tinha sido oferecido
  const registro = await db.get<Linha<'substituicoes'>>(
    `INSERT INTO substituicoes (aviso_id, numero_pedido, codigo_original, quantidade,
        codigo_substituto, nome_substituto, preco_original, preco_substituto, status, registrado_por)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
     ON CONFLICT (aviso_id) DO UPDATE SET
       codigo_substituto = CASE WHEN EXCLUDED.codigo_substituto = '' THEN substituicoes.codigo_substituto ELSE EXCLUDED.codigo_substituto END,
       nome_substituto   = CASE WHEN EXCLUDED.codigo_substituto = '' THEN substituicoes.nome_substituto   ELSE EXCLUDED.nome_substituto   END,
       preco_original    = CASE WHEN EXCLUDED.codigo_substituto = '' THEN substituicoes.preco_original    ELSE EXCLUDED.preco_original    END,
       preco_substituto  = CASE WHEN EXCLUDED.codigo_substituto = '' THEN substituicoes.preco_substituto  ELSE EXCLUDED.preco_substituto  END,
       status = EXCLUDED.status, registrado_por = EXCLUDED.registrado_por, atualizado_em = NOW()
     RETURNING *`,
    [id, aviso.numero_pedido || '', aviso.codigo || '', aviso.quantidade || 1,
      codigo, texto(corpo.nome_substituto, 200), preco(corpo.preco_original), preco(corpo.preco_substituto),
      status, req.session?.usuario?.nome || '']);
  res.json({ registro });
});

function faixa(disponivel: number | null, quantidade: number): number {
  if (disponivel === null) return 2;
  return disponivel >= quantidade ? 0 : 1;
}

module.exports = router;
