/**
 * GET /colmeias com banco real: o SQL de consumido / pendente / média por código.
 * Rodar com: npm run test:db -- previsao
 */
const request = require('supertest');
const { pool } = require('../lib/db');
const { runSchema } = require('../src/database/migrate');
const { hashSenha, dataHoraLocal } = require('../lib/helpers');
const { somarDiasUteis } = require('../lib/previsao-colmeias');
const app = require('../index');

const S = String(Date.now()).slice(-6);
const COD = `PREV-${S}`;
let agent;

function diaUtilAnterior() {
  const d = new Date(`${dataHoraLocal().data}T12:00:00Z`);
  do { d.setUTCDate(d.getUTCDate() - 1); } while (d.getUTCDay() === 0 || d.getUTCDay() === 6);
  return d.toISOString().slice(0, 10);
}

async function pedido(n, status, qtd, { concluidoEm = '', statusItem = 'encontrado', codigo = COD, chegou = '' } = {}) {
  const r = await pool.query(
    `INSERT INTO pedidos (numero_pedido, status, concluido_em, aguardando_desde, data_pedido) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
    [`P${S}${n}`, status, concluidoEm, chegou ? `${chegou.split('-').reverse().join('/')} 10:00` : '', dataHoraLocal().data]);
  await pool.query(
    `INSERT INTO itens_pedido (pedido_id, codigo, quantidade, status) VALUES ($1,$2,$3,$4)`, [r.rows[0].id, codigo, qtd, statusItem]);
}

beforeAll(async () => {
  await runSchema();
  await pool.query(
    `INSERT INTO usuarios (nome, login, senha_hash, perfil, perfis_acesso, status, turno)
     VALUES ('Teste Colmeia', 'colmeia_db', $1, 'gestor', 'supervisor', 'ativo', 'Manha')
     ON CONFLICT (login) DO NOTHING`, [hashSenha('teste123')]);
  agent = request.agent(app);
  const r = await agent.post('/auth/login').send({ login: 'colmeia_db', senha: 'teste123', perfil: 'gestor' });
  if (r.status !== 200) throw new Error('login de teste falhou: ' + r.status);

  await pool.query(
    `INSERT INTO colmeias (codigo, quantidade_total, estoque_minimo, criado_em) VALUES ($1, 720, 240, NOW() - INTERVAL '1 hour')`,
    [COD.toUpperCase()]);
  const ontem = `${diaUtilAnterior()}T10:00:00`;
  const agora = dataHoraLocal();
  await pedido(1, 'concluido', 100, { concluidoEm: ontem, chegou: diaUtilAnterior() }); // demanda do dia anterior; concluído antes da colmeia
  await pedido(2, 'concluido', 20, { concluidoEm: `${agora.data}T${agora.hora}` });     // abate o saldo
  await pedido(3, 'pendente', 50, { statusItem: 'pendente' });                          // pendente
  await pedido(4, 'separando', 30, { codigo: COD.toLowerCase() });                      // pendente, outra caixa
  await pedido(5, 'cancelado', 999, { statusItem: 'pendente' });                        // ignorado
});
afterAll(async () => { await pool.end(); });

test('saldo, pendente, média e datas por código', async () => {
  const r = await agent.get('/colmeias');
  expect(r.status).toBe(200);
  const c = r.body.find(x => x.codigo === COD.toUpperCase());
  expect(c).toMatchObject({ consumido: 20, saldo: 700, pendente: 80, cobre_pendente: true });
  expect(c.dias_historico).toBeGreaterThanOrEqual(1);
  expect(c.media_dia).toBeCloseTo(Math.round(100 / c.dias_historico * 10) / 10, 1);
  const media = 100 / c.dias_historico;
  expect(c.dura_ate).toBe(somarDiasUteis(dataHoraLocal().data, Math.ceil(620 / media)));
});

test('cadastro: o código traz descrição e endereço, sem as posições VERT', async () => {
  const cod = `AUTO-${S}`;
  await pool.query(`INSERT INTO produtos (codigo, nome, localizacao) VALUES ($1, 'Produto do catálogo', 'Z001')`, [cod]);
  await pedido(9, 'pendente', 1, { statusItem: 'pendente', codigo: cod });
  await pool.query(`UPDATE itens_pedido SET endereco='A036, A037, VERT-A01-CX01' WHERE codigo=$1`, [cod]);
  const r = await agent.get(`/colmeias/produto?codigo=${cod.toLowerCase()}`);
  expect(r.body).toEqual({ encontrado: true, descricao: 'Produto do catálogo', endereco: 'A036, A037' });
  const nada = await agent.get('/colmeias/produto?codigo=NAO-EXISTE');
  expect(nada.body).toEqual({ encontrado: false, descricao: '', endereco: '' });
});

test('lista de pendentes soma o mesmo que a coluna Pendente', async () => {
  const r = await agent.get(`/colmeias/pendentes?codigo=${COD.toLowerCase()}`);
  expect(r.status).toBe(200);
  expect(r.body.map(p => [p.numero_pedido, p.quantidade])).toEqual([[`P${S}3`, 50], [`P${S}4`, 30]]);
});
