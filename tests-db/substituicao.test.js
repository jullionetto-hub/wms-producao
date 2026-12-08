/**
 * Banco REAL: GET /substituicao/sugestoes cruzando o saldo (produtos) e as faltas (avisos_repositor).
 * O catalogo da loja e simulado: o teste nao acessa a internet.
 */
const request = require('supertest');

const P = `SUB${String(Date.now()).slice(-6)}`;   // prefixo unico desta execucao
const sku = (codigo) => ({
  codigo, produtoId: codigo, nome: 'Gel Excitante 15g', marca: 'X', categoria: '/1/', preco: 10,
  disponivelSite: true, variacoes: {}, link: '',
});
jest.mock('../lib/catalogo-loja', () => ({
  buscarSku: jest.fn(), variacoesDoProduto: jest.fn().mockResolvedValue([]),
  maisVendidosDaCategoria: jest.fn(), buscarPorTexto: jest.fn().mockResolvedValue([]),
}));

const loja = require('../lib/catalogo-loja');
const { pool } = require('../lib/db');
const { runSchema } = require('../src/database/migrate');
const { hashSenha, dataHoraLocal } = require('../lib/helpers');
const app = require('../index');

let supervisor;

beforeAll(async () => {
  await runSchema();
  await pool.query(
    `INSERT INTO usuarios (nome, login, senha_hash, perfil, status, senha_temporaria, turno)
     VALUES ($1, $1, $2, 'supervisor', 'ativo', false, 'Manha')`, [P, hashSenha('teste123')]);
  supervisor = request.agent(app);
  await supervisor.post('/auth/login').send({ login: P, senha: 'teste123', perfil: 'supervisor' }).expect(200);

  for (const [codigo, disponivel] of [['COM', 5], ['ZERADO', 0], ['FALTOU', 9], ['ANTIGA', 9]]) {
    await pool.query(`INSERT INTO produtos (codigo, disponivel, localizacao) VALUES ($1, $2, '1,1,1')`, [`${P}-${codigo}`, disponivel]);
  }
  const { rows: [pedido] } = await pool.query(`INSERT INTO pedidos (numero_pedido) VALUES ($1) RETURNING id`, [P]);
  const { rows: [item] } = await pool.query(`INSERT INTO itens_pedido (pedido_id, codigo) VALUES ($1, 'x') RETURNING id`, [pedido.id]);
  for (const [codigo, data] of [['FALTOU', dataHoraLocal().data], ['ANTIGA', '2020-01-01']]) {
    await pool.query(`INSERT INTO avisos_repositor (item_id, pedido_id, codigo, status, data_aviso) VALUES ($1, $2, $3, 'protocolado', $4)`,
      [item.id, pedido.id, `${P}-${codigo}`, data]);
  }
  // código do site em minúsculas, saldo do WMS em maiúsculas (a importação do barras.xlsx grava assim)
  loja.buscarSku.mockResolvedValue(sku(`${P}-original`));
  loja.maisVendidosDaCategoria.mockResolvedValue(['com', 'zerado', 'faltou', 'antiga'].map((c) => sku(`${P}-${c}`)));
});
afterAll(async () => { await pool.end(); });

test('sugere so o que tem saldo e nao faltou nos ultimos 7 dias', async () => {
  const r = await supervisor.get(`/substituicao/sugestoes?codigo=${P}-original&quantidade=2`).expect(200);
  expect(r.body.sugestoes.map((s) => s.codigo.slice(P.length + 1)).sort()).toEqual(['antiga', 'com']);
  expect(r.body.sugestoes.every((s) => s.disponivel > 0 && s.localizacao === '1,1,1')).toBe(true);
});

test('registra o contato, a resposta e mostra nas listas de protocolo', async () => {
  const { rows: [aviso] } = await pool.query(`SELECT id FROM avisos_repositor WHERE codigo = $1`, [`${P}-FALTOU`]);
  const url = `/substituicao/aviso/${aviso.id}`;

  const antes = await supervisor.get(url).expect(200);
  expect(antes.body).toMatchObject({ numero_pedido: P, registro: null });
  await supervisor.put(url).send({ status: 'aceitou' }).expect(400);     // sem produto escolhido
  await supervisor.put(url).send({ status: 'qualquer' }).expect(400);

  await supervisor.put(url).send({ status: 'contatado', codigo_substituto: 'NOVO1', nome_substituto: 'Novo', preco_substituto: 12.5 }).expect(200);
  const r = await supervisor.put(url).send({ status: 'aceitou' }).expect(200);   // mantem o oferecido
  expect(r.body.registro).toMatchObject({ status: 'aceitou', codigo_substituto: 'NOVO1', codigo_original: `${P}-FALTOU`, registrado_por: P });
  expect(Number(r.body.registro.preco_substituto)).toBe(12.5);

  const hist = await supervisor.get('/protocolo/historico').expect(200);
  expect(hist.body.find((x) => x.id === aviso.id)).toMatchObject({ troca_status: 'aceitou', troca_codigo: 'NOVO1', status: 'protocolado' });
  await supervisor.get('/protocolo').expect(200);
  await supervisor.get('/liberacao/pendentes').expect(200);
  await supervisor.get('/liberacao/historico').expect(200);
});
