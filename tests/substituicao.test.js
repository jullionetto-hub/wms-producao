/**
 * WMS Miess — Sugestão de substituto (lib/substituicao e GET /substituicao/sugestoes)
 * Roda com: npx jest tests/substituicao.test.js
 */

const request = require('supertest');
const bcrypt  = require('bcrypt');

const mockDb = {
  run: jest.fn().mockResolvedValue({ rows: [] }),
  get: jest.fn().mockResolvedValue(null),
  all: jest.fn().mockResolvedValue([]),
};
const mockPool = {
  query: jest.fn().mockResolvedValue({ rows: [] }),
  connect: jest.fn().mockResolvedValue({ query: jest.fn().mockResolvedValue({ rows: [] }), release: jest.fn() }),
  on: jest.fn(),
};
const mockLoja = {
  buscarSku: jest.fn(),
  variacoesDoProduto: jest.fn().mockResolvedValue([]),
  maisVendidosDaCategoria: jest.fn().mockResolvedValue([]),
  buscarPorTexto: jest.fn().mockResolvedValue([]),
};

jest.mock('../lib/db', () => ({ db: mockDb, pool: mockPool }));
jest.mock('../lib/catalogo-loja', () => mockLoja);

const { avaliar, sugerir } = require('../lib/substituicao');

const sku = (codigo, extra = {}) => ({
  codigo, produtoId: codigo, nome: 'Gel Excitante Feminino 15g', marca: 'HOT FLOWERS', categoria: '/2/9/21/',
  preco: 10, disponivelSite: true, variacoes: {}, link: '', ...extra,
});

describe('regras de substituição', () => {
  const original = sku('A');

  test('descarta o próprio item, brinde, indisponível no site e preço fora da faixa', () => {
    expect(avaliar(original, sku('a'))).toBeNull();
    expect(avaliar(original, sku('B-BRINDESITE'))).toBeNull();
    expect(avaliar(original, sku('B', { disponivelSite: false }))).toBeNull();
    expect(avaliar(original, sku('B', { preco: 6.9 }))).toBeNull();
    expect(avaliar(original, sku('B', { preco: 15.1 }))).toBeNull();
    expect(avaliar(original, sku('B', { preco: 15 }))).not.toBeNull();
  });

  test('tamanho diferente não serve; cor diferente do mesmo produto fica no topo', () => {
    const lingerie = sku('L-P-Preto', { produtoId: '1', variacoes: { Cor: 'Preto', Tamanho: 'P' } });
    const outraCor = sku('L-P-Branco', { produtoId: '1', variacoes: { Cor: 'Branco', Tamanho: 'P' } });
    const outroTam = sku('L-M-Preto', { produtoId: '1', variacoes: { Cor: 'Preto', Tamanho: 'M' } });
    const outro = sku('X-P', { variacoes: { Tamanho: 'P' } });
    const r = sugerir(lingerie, [outroTam, outro, outraCor]);
    expect(r.map(s => s.codigo)).toEqual(['L-P-Branco', 'X-P']);
    expect(r[0].motivos[0]).toBe('Mesmo produto (Cor: Branco)');
  });

  test('não troca produto anal por não anal (inclusive nome de fantasia)', () => {
    const anal = sku('N', { nome: 'Tesão na Raba Gel 15g' });
    expect(avaliar(original, anal)).toBeNull();
    expect(avaliar(anal, original)).toBeNull();
    expect(avaliar(anal, sku('M', { nome: 'Gel Dessensibilizante Anal 15g' }))).not.toBeNull();
  });

  test('não troca feminino por masculino', () => {
    expect(avaliar(original, sku('B', { nome: 'Gel Excitante Masculino 15g' }))).toBeNull();
  });

  test('mesma categoria não basta: tem que ser o mesmo tipo de produto', () => {
    const brinco = sku('BR', { nome: 'Brinco Pênis 3D Meu Clitóris' });
    expect(avaliar(brinco, sku('BZ', { nome: 'Buzina a Gás 175ml' }))).toBeNull();
    expect(avaliar(brinco, sku('SQ', { nome: 'Squeeze Formato de Pênis Despedida de Solteiro' }))).toBeNull();
    expect(avaliar(brinco, sku('B2', { nome: 'Brincos em Formato de Pênis' }))).not.toBeNull();
    expect(avaliar(sku('V', { nome: 'Vibrador Ponto G' }), sku('L', { nome: 'Vibrador Líquido 15ml' }))).toBeNull();
  });

  test('ordena pelo mais parecido e informa a diferença de preço', () => {
    const r = sugerir(original, [
      sku('longe', { nome: 'Creme Excitante', marca: 'OUTRA', preco: 14 }),
      sku('perto', { preco: 10.5 }),
    ]);
    expect(r.map(s => s.codigo)).toEqual(['perto', 'longe']);
    expect(r[0].diferencaPreco).toBe(0.5);
    expect(r[0].motivos).toContain('R$ 0,50 mais caro');
  });
});

describe('GET /substituicao/sugestoes', () => {
  let app, supervisor, separador;
  const login = async (perfil) => {
    mockDb.get.mockResolvedValueOnce({
      id: 1, nome: perfil, login: perfil, perfil, status: 'ativo', turno: 'Manha',
      senha_hash: bcrypt.hashSync('teste123', 4),
    });
    const agente = request.agent(app);
    await agente.post('/auth/login').send({ login: perfil, senha: 'teste123', perfil }).expect(200);
    return agente;
  };

  beforeAll(async () => {
    process.env.SESSION_SECRET = 'test_secret';
    process.env.NODE_ENV       = 'test';
    process.env.DATABASE_URL   = 'postgres://test';
    app = require('../index');
    supervisor = await login('supervisor');
    separador = await login('separador');
  });

  beforeEach(() => {
    mockDb.all.mockReset().mockResolvedValue([]);
    mockLoja.buscarSku.mockReset().mockResolvedValue(sku('A'));
    mockLoja.maisVendidosDaCategoria.mockResolvedValue([sku('COM'), sku('SEM'), sku('FALTOU'), sku('POUCO'), sku('NOVO')]);
  });

  const prod = (codigo, disponivel) => ({ codigo, saldo: disponivel, disponivel, localizacao: '1,2,3', atualizado_em: new Date('2026-12-01') });

  test('tira o sem saldo e o que faltou há pouco; ordena por saldo suficiente', async () => {
    mockDb.all.mockImplementation(async (sql) => sql.includes('FROM produtos')
      ? [prod('COM', '9'), prod('SEM', '0'), prod('POUCO', '1'), prod('FALTOU', '50')]
      : sql.includes('avisos_repositor') ? [{ codigo: 'FALTOU' }] : []);
    const r = await supervisor.get('/substituicao/sugestoes?codigo=A&quantidade=3').expect(200);
    expect(r.body.sugestoes.map(s => [s.codigo, s.disponivel])).toEqual([['COM', 9], ['POUCO', 1], ['NOVO', null]]);
    expect(r.body.quantidade).toBe(3);
  });

  test('código desconhecido, catálogo fora do ar e perfil sem acesso', async () => {
    mockLoja.buscarSku.mockResolvedValueOnce(null);
    await supervisor.get('/substituicao/sugestoes?codigo=ZZZ').expect(404);
    mockLoja.buscarSku.mockRejectedValueOnce(new Error('timeout'));
    await supervisor.get('/substituicao/sugestoes?codigo=A').expect(502);
    await supervisor.get('/substituicao/sugestoes').expect(400);
    await separador.get('/substituicao/sugestoes?codigo=A').expect(403);
  });
});

describe('mensagem de WhatsApp (public/js/substituicao.js)', () => {
  const vm = require('vm');
  const fs = require('fs');
  const ctx = vm.createContext({});
  vm.runInContext(fs.readFileSync(require('path').join(__dirname, '..', 'public', 'js', 'substituicao.js'), 'utf8'), ctx);

  test('aceita telefone com DDD e recusa o incompleto', () => {
    expect(ctx.telefoneWhatsApp('(11) 98888-7777')).toBe('5511988887777');
    expect(ctx.telefoneWhatsApp('+55 11 98888-7777')).toBe('5511988887777');
    expect(ctx.telefoneWhatsApp('55 9999-8888')).toBe('555599998888');   // DDD 55
    expect(ctx.telefoneWhatsApp('98888-7777')).toBe('');
  });

  test('a primeira mensagem não cita o produto', () => {
    const m = ctx.mensagemInicial({ cliente: 'MARIA DA SILVA', numero_pedido: '123' });
    expect(m).toContain('Olá, Maria!');
    expect(m).toContain('pedido nº 123');
    expect(m).not.toMatch(/gel|vibrador|lingerie/i);
  });
});

describe('ajustes da janela', () => {
  const { sugerir: s } = require('../lib/substituicao');

  test('nome da linha não conta: bruma só é trocada por bruma', () => {
    const base = { marca: 'INTT', nome: 'Bruma Pélvica Aromática 120ml Linha Deborah Secco Intt' };
    const r = s(sku('BR', base), [
      sku('SAB', { marca: 'INTT', nome: 'Sabonete Íntimo 200ml Linha Deborah Secco Intt' }),
      sku('DES', { marca: 'INTT', nome: 'Desodorante Íntimo 90g Linha Deborah Secco Intt' }),
      sku('OUTRA', { nome: 'Bruma Íntima 100ml' }),
    ]);
    expect(r.map(x => x.codigo)).toEqual(['OUTRA']);
  });

  test('mostra rótulo em vez de porcentagem e avisa quando o saldo é antigo', () => {
    const vm = require('vm');
    const ctx = vm.createContext({ escHtml: (x) => String(x ?? '') });
    vm.runInContext(require('fs').readFileSync(require('path').join(__dirname, '..', 'public', 'js', 'substituicao.js'), 'utf8'), ctx);
    const item = { ...sku('X'), nota: 38, motivos: [], disponivel: 5 };
    const dados = { original: sku('A'), quantidade: 1, sugestoes: [item], estoque_atualizado_em: '2026-07-24T22:00:00Z' };
    const velho = ctx.renderSubstitutos({ ...dados, estoque_dias: 136, estoque_antigo: true }, false);
    expect(velho).toContain('Opção distante');
    expect(velho).not.toContain('% parecido');
    expect(velho).toContain('Saldo desatualizado: importado há 136 dias');
    expect(ctx.renderSubstitutos({ ...dados, estoque_dias: 1, estoque_antigo: false }, false)).not.toContain('desatualizado');
  });
});

describe('grupos de acessórios e linha', () => {
  const lib = require('../lib/substituicao');
  const p = (codigo, nome) => sku(codigo, { nome, marca: 'SEXY FANTASY', categoria: '/1/' });

  test('amarra aceita algema ou corda, mas não outro item só por ser da mesma linha', () => {
    const r = lib.sugerir(p('AM', 'Amarras para Cama Linha Sado Sexy Fantasy'), [
      p('CINTO', 'Cinto para Almofada Linha Sado Sexy Fantasy'),
      p('CHIC', 'Chicote Linha Sado Sexy Fantasy'),
      p('CORDA', 'Corda 10 M'),
      p('ALG', 'Algema de Mãos e Pés Linha Sado Sexy Fantasy'),
    ]);
    expect(r.map(x => x.codigo)).toEqual(['ALG', 'CORDA']);   // a mesma linha vem primeiro
    expect(r[0].motivos).toContain('Mesma linha');
    expect(lib.termoDeBusca(p('AM', 'Amarras para Cama'))).toBe('amarras');
  });

  test('chicote troca com palmatória; máscara de cílios não troca com venda', () => {
    expect(lib.avaliar(p('C', 'Chicote de Couro'), p('P', 'Palmatória Coração'))).not.toBeNull();
    expect(lib.avaliar(p('V', 'Venda para Olhos'), p('M', 'Máscara Tiazinha'))).not.toBeNull();
    expect(lib.avaliar(p('R', 'Máscara de Cílios'), p('V', 'Venda para Olhos'))).toBeNull();
  });
});

describe('produto infantil', () => {
  const lib = require('../lib/substituicao');

  test('nunca é oferecido no lugar de um adulto, nem o contrário', () => {
    const adulto = sku('A', { nome: 'Tanga Heloísa com Regulagem' });
    const crianca = sku('C', { nome: 'Tanga Infantil Estampada' });
    const peloCadastro = sku('D', { nome: 'Tanga Estampada', infantil: true });
    expect(lib.sugerir(adulto, [crianca, peloCadastro])).toEqual([]);
    expect(lib.avaliar(crianca, adulto)).toBeNull();
    expect(lib.avaliar(crianca, peloCadastro)).not.toBeNull();
  });
});
