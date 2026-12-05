import express from 'express';
const router = express.Router();
import { db, pool } from '../lib/db';
import { requerPerfil } from '../lib/auth';
import { dataHoraLocal } from '../lib/helpers';
import { calcularPrevisoes, demandaPorDia, inicioDaJanela, type MovimentoCodigo, type PedidosNoDia, type UnidadesNoDia } from '../lib/previsao-colmeias';
import type { Linha } from '../types/db';

// Lista colmeias ativas com saldo e previsão calculados ao vivo: quantidade cadastrada menos o que já
// saiu em pedidos concluídos desse código desde que a primeira colmeia dele foi criada. Calculado na
// consulta (não gravado numa coluna) pra nunca ficar desincronizado se um pedido for cancelado/editado
// depois. As contas por código (e a previsão) estão em lib/previsao-colmeias.ts.
router.get('/colmeias', requerPerfil('supervisor', 'gestor'), async (req, res) => {
  try {
    const { data: hoje } = dataHoraLocal();
    const desde = inicioDaJanela(hoje);
    const colmeias = await db.all<Linha<'colmeias'>>(`SELECT * FROM colmeias WHERE status = 'ativo' ORDER BY criado_em DESC`);
    if (!colmeias.length) return res.json([]);

    // consumido: concluído desde a colmeia · pendente: pedidos importados ainda não concluídos
    const saldos = await db.all<Omit<MovimentoCodigo, 'demanda_periodo'>>(`
      WITH ativas AS (
        SELECT UPPER(TRIM(codigo)) AS codigo, MIN(criado_em) AS desde
        FROM colmeias WHERE status = 'ativo' GROUP BY 1
      ), mov AS (
        SELECT a.codigo, a.desde, p.status AS status_pedido, i.status AS status_item,
          i.quantidade - COALESCE(i.qtd_falta, 0) AS qtd,
          NULLIF(p.concluido_em, '')::timestamp AS concluido
        FROM ativas a
        JOIN itens_pedido i ON UPPER(TRIM(i.codigo)) = a.codigo
        JOIN pedidos p ON p.id = i.pedido_id
      )
      SELECT codigo,
        COALESCE(SUM(qtd) FILTER (WHERE status_pedido = 'concluido' AND status_item IN ('encontrado', 'parcial')
          AND concluido AT TIME ZONE 'America/Sao_Paulo' >= desde), 0)::int AS consumido,
        COALESCE(SUM(qtd) FILTER (WHERE status_pedido NOT IN ('concluido', 'cancelado')
          AND status_item IN ('pendente', 'encontrado', 'parcial')), 0)::int AS pendente
      FROM mov
      GROUP BY codigo
    `);

    // Média pela chegada dos pedidos (aguardando_desde: texto DD/MM/AAAA ou número de data do Excel; sem
    // isso, a data da importação). data_pedido >= início limita a busca: nunca é anterior à chegada.
    const chegada = `
      SELECT p.id, (CASE
          WHEN p.aguardando_desde ~ '^[0-9]{2}/[0-9]{2}/[0-9]{4}' THEN TO_DATE(LEFT(p.aguardando_desde, 10), 'DD/MM/YYYY')
          WHEN p.aguardando_desde ~ '^[0-9]{5}([.][0-9]+)?$' THEN DATE '1899-12-30' + FLOOR(p.aguardando_desde::numeric)::int
          ELSE NULLIF(p.data_pedido, '')::date
        END)::text AS dia
      FROM pedidos p
      WHERE p.status <> 'cancelado' AND p.data_pedido >= $1`;
    const pedidosDia = await db.all<PedidosNoDia>(
      `SELECT dia, COUNT(*)::int AS pedidos FROM (${chegada}) c GROUP BY dia`, [desde]);
    const itensDia = await db.all<UnidadesNoDia>(`
      SELECT UPPER(TRIM(i.codigo)) AS codigo, c.dia, SUM(i.quantidade)::int AS unidades
      FROM (${chegada}) c
      JOIN itens_pedido i ON i.pedido_id = c.id
      WHERE UPPER(TRIM(i.codigo)) IN (SELECT UPPER(TRIM(codigo)) FROM colmeias WHERE status = 'ativo')
      GROUP BY 1, 2`, [desde]);

    const demanda = demandaPorDia(pedidosDia, itensDia, desde, hoje);
    const porCodigo = new Map(saldos.map(s => [s.codigo, s]));
    const codigos = new Set([...porCodigo.keys(), ...demanda.porCodigo.keys()]);
    const movimentos: MovimentoCodigo[] = [...codigos].map(codigo => ({
      codigo,
      consumido: porCodigo.get(codigo)?.consumido || 0,
      pendente: porCodigo.get(codigo)?.pendente || 0,
      demanda_periodo: demanda.porCodigo.get(codigo) || 0,
    }));

    res.json(calcularPrevisoes(colmeias, movimentos, demanda.dias, hoje));
  } catch (e) { res.status(500).json({ erro: e.message }); }
});

router.get('/colmeias/:id/historico', requerPerfil('supervisor', 'gestor'), async (req, res) => {
  try {
    const rows = await db.all<Linha<'colmeias_abastecimentos'>>(
      `SELECT * FROM colmeias_abastecimentos WHERE colmeia_id=$1 ORDER BY criado_em DESC LIMIT 50`,
      [req.params.id]
    );
    res.json(rows);
  } catch (e) { res.status(500).json({ erro: e.message }); }
});

// Preenchimento do cadastro: dado o código, devolve a descrição (catálogo; senão o último pedido) e o
// endereço (último pedido importado, que é o mais atual; senão o catálogo). Posições VERT não são colmeia,
// então só aparecem quando o produto não tem outra.
router.get('/colmeias/produto', requerPerfil('supervisor', 'gestor'), async (req, res) => {
  const codigo = String(req.query.codigo || '').trim().toUpperCase();
  if (!codigo) return res.status(400).json({ erro: 'Informe o código do produto' });
  try {
    const produto = await db.get<{ nome: string; localizacao: string }>(
      `SELECT nome, localizacao FROM produtos WHERE UPPER(TRIM(codigo))=$1 ORDER BY atualizado_em DESC LIMIT 1`, [codigo]);
    const item = await db.get<{ descricao: string; endereco: string }>(
      `SELECT descricao, endereco FROM itens_pedido WHERE UPPER(TRIM(codigo))=$1 ORDER BY id DESC LIMIT 1`, [codigo]);

    const descricao = (produto?.nome || '').trim() || (item?.descricao || '').trim();
    const posicoes = ((item?.endereco || '').trim() || (produto?.localizacao || '').trim())
      .split(',').map(p => p.trim()).filter(Boolean);
    const colmeias = posicoes.filter(p => !/VERT/i.test(p));
    res.json({ encontrado: !!(produto || item), descricao, endereco: (colmeias.length ? colmeias : posicoes).join(', ') });
  } catch (e) { res.status(500).json({ erro: e.message }); }
});

// Pedidos que formam a coluna Pendente de um código (mesmo filtro da soma em GET /colmeias).
router.get('/colmeias/pendentes', requerPerfil('supervisor', 'gestor'), async (req, res) => {
  const codigo = String(req.query.codigo || '').trim().toUpperCase();
  if (!codigo) return res.status(400).json({ erro: 'Informe o código do produto' });
  try {
    res.json(await db.all(`
      SELECT p.numero_pedido, p.status, p.aguardando_desde,
        SUM(i.quantidade - COALESCE(i.qtd_falta, 0))::int AS quantidade
      FROM itens_pedido i
      JOIN pedidos p ON p.id = i.pedido_id
      WHERE UPPER(TRIM(i.codigo)) = $1
        AND p.status NOT IN ('concluido', 'cancelado')
        AND i.status IN ('pendente', 'encontrado', 'parcial')
      GROUP BY p.id, p.numero_pedido, p.status, p.aguardando_desde
      ORDER BY p.numero_pedido`, [codigo]));
  } catch (e) { res.status(500).json({ erro: e.message }); }
});

router.post('/colmeias', requerPerfil('supervisor', 'gestor'), async (req, res) => {
  const { codigo, descricao, endereco, quantidade, estoque_minimo } = req.body;
  const qtd = parseInt(quantidade);
  const minimo = parseInt(estoque_minimo) || 0;
  if (!codigo || !codigo.trim()) return res.status(400).json({ erro: 'Informe o código do produto' });
  if (!qtd || qtd <= 0) return res.status(400).json({ erro: 'Quantidade inválida' });
  if (minimo < 0) return res.status(400).json({ erro: 'Estoque mínimo inválido' });
  const criado_por = req.session?.usuario?.nome || '';
  try {
    const r = await pool.query(
      `INSERT INTO colmeias (codigo, descricao, endereco, quantidade_total, estoque_minimo, criado_por) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
      [codigo.trim().toUpperCase(), (descricao || '').trim(), (endereco || '').trim(), qtd, minimo, criado_por]
    );
    await pool.query(
      `INSERT INTO colmeias_abastecimentos (colmeia_id, quantidade, criado_por) VALUES ($1,$2,$3)`,
      [r.rows[0].id, qtd, criado_por]
    );
    res.json({ mensagem: 'Colmeia cadastrada!', id: r.rows[0].id });
  } catch (e) { res.status(500).json({ erro: e.message }); }
});

router.put('/colmeias/:id/abastecer', requerPerfil('supervisor', 'gestor'), async (req, res) => {
  const qtd = parseInt(req.body.quantidade);
  if (!qtd || qtd <= 0) return res.status(400).json({ erro: 'Quantidade inválida' });
  const criado_por = req.session?.usuario?.nome || '';
  try {
    const r = await pool.query(
      `UPDATE colmeias SET quantidade_total = quantidade_total + $1 WHERE id=$2 AND status='ativo' RETURNING id`,
      [qtd, req.params.id]
    );
    if (!r.rowCount) return res.status(404).json({ erro: 'Colmeia não encontrada' });
    await pool.query(
      `INSERT INTO colmeias_abastecimentos (colmeia_id, quantidade, criado_por) VALUES ($1,$2,$3)`,
      [req.params.id, qtd, criado_por]
    );
    res.json({ mensagem: 'Abastecimento registrado!' });
  } catch (e) { res.status(500).json({ erro: e.message }); }
});

router.put('/colmeias/:id/minimo', requerPerfil('supervisor', 'gestor'), async (req, res) => {
  const minimo = parseInt(req.body.estoque_minimo);
  if (isNaN(minimo) || minimo < 0) return res.status(400).json({ erro: 'Estoque mínimo inválido' });
  try {
    const r = await pool.query(
      `UPDATE colmeias SET estoque_minimo=$1 WHERE id=$2 AND status='ativo' RETURNING id`,
      [minimo, req.params.id]
    );
    if (!r.rowCount) return res.status(404).json({ erro: 'Colmeia não encontrada' });
    res.json({ mensagem: 'Estoque mínimo atualizado!' });
  } catch (e) { res.status(500).json({ erro: e.message }); }
});

router.put('/colmeias/:id/endereco', requerPerfil('supervisor', 'gestor'), async (req, res) => {
  const endereco = (req.body.endereco || '').trim();
  try {
    const r = await pool.query(
      `UPDATE colmeias SET endereco=$1 WHERE id=$2 AND status='ativo' RETURNING id`,
      [endereco, req.params.id]
    );
    if (!r.rowCount) return res.status(404).json({ erro: 'Colmeia não encontrada' });
    res.json({ mensagem: 'Endereço atualizado!' });
  } catch (e) { res.status(500).json({ erro: e.message }); }
});

router.delete('/colmeias/:id', requerPerfil('supervisor', 'gestor'), async (req, res) => {
  try {
    await pool.query(`UPDATE colmeias SET status='inativo' WHERE id=$1`, [req.params.id]);
    res.json({ mensagem: 'Colmeia removida!' });
  } catch (e) { res.status(500).json({ erro: e.message }); }
});

module.exports = router;
