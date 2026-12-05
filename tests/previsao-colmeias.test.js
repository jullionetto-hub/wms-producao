/**
 * Previsão de cobertura das colmeias (lib/previsao-colmeias.js — lógica pura).
 */
const { calcularPrevisoes, demandaPorDia, somarDiasUteis, inicioDaJanela } = require('../lib/previsao-colmeias');

const HOJE = '2026-12-04'; // sexta-feira
const colmeia = (extra = {}) => ({ id: 1, codigo: 'PKC208-50', quantidade_total: 720, estoque_minimo: 240, criado_em: '2026-12-01T12:00:00Z', ...extra });
const mov = (extra = {}) => ({ codigo: 'PKC208-50', consumido: 0, pendente: 0, demanda_periodo: 1170, ...extra });

describe('datas', () => {
  test('conta só dias úteis, pulando o fim de semana', () => {
    expect(somarDiasUteis(HOJE, 0)).toBe('2026-12-04');
    expect(somarDiasUteis(HOJE, 1)).toBe('2026-12-07');
    expect(somarDiasUteis(HOJE, 6)).toBe('2026-12-14');
    expect(somarDiasUteis('2026-12-05', 0)).toBe('2026-12-07'); // sábado → segunda
  });
  test('janela de 30 dias corridos', () => {
    expect(inicioDaJanela(HOJE)).toBe('2026-11-04');
  });
});

describe('demandaPorDia', () => {
  const pedidos = [
    { dia: '2026-11-10', pedidos: 3 },     // sobra antiga: não conta como dia de operação
    { dia: '2026-12-02', pedidos: 400 },
    { dia: '2026-12-03', pedidos: 500 },
    { dia: '2026-11-28', pedidos: 100 },   // sábado: conta na segunda 30/11
    { dia: '2026-11-30', pedidos: 350 },
    { dia: HOJE, pedidos: 450 },           // hoje: dia incompleto
  ];
  const itens = [
    { codigo: 'l053', dia: '2026-11-10', unidades: 999 },
    { codigo: 'L053', dia: '2026-11-28', unidades: 30 },
    { codigo: 'L053', dia: '2026-12-03', unidades: 90 },
    { codigo: 'L053', dia: HOJE, unidades: 500 },
  ];
  test('conta chegadas por dia útil, sem sobras antigas nem o dia de hoje', () => {
    const r = demandaPorDia(pedidos, itens, inicioDaJanela(HOJE), HOJE);
    expect(r.dias).toBe(3);                // 30/11, 02/12, 03/12
    expect(r.porCodigo.get('L053')).toBe(120);
  });
  test('sem pedidos: zero dias', () => {
    expect(demandaPorDia([], [], inicioDaJanela(HOJE), HOJE).dias).toBe(0);
  });
});

describe('calcularPrevisoes', () => {
  test('saldo, média, dura até e repor em', () => {
    const [c] = calcularPrevisoes([colmeia()], [mov()], 10, HOJE); // 117/dia
    expect(c).toMatchObject({ saldo: 720, consumido: 0, media_dia: 117, dias_cobertura: 6, estimativa: false, cobre_pendente: true });
    expect(c.dura_ate).toBe(somarDiasUteis(HOJE, 7));
    expect(c.repor_em).toBe(somarDiasUteis(HOJE, 5));
  });

  test('o pendente é descontado antes de projetar', () => {
    const [c] = calcularPrevisoes([colmeia()], [mov({ pendente: 234 })], 10, HOJE);
    expect(c.dura_ate).toBe(somarDiasUteis(HOJE, 5));
    expect(c.repor_em).toBe(somarDiasUteis(HOJE, 3));
  });

  test('pendente maior que o saldo: não cobre, acaba hoje, mesmo sem histórico', () => {
    const [c] = calcularPrevisoes([colmeia()], [mov({ pendente: 800, demanda_periodo: 0 })], 0, HOJE);
    expect(c).toMatchObject({ cobre_pendente: false, media_dia: null, dura_ate: HOJE, repor_em: HOJE });
  });

  test('sem saídas: não inventa data', () => {
    const [c] = calcularPrevisoes([colmeia()], [], 0, HOJE);
    expect(c).toMatchObject({ saldo: 720, pendente: 0, media_dia: null, dura_ate: null, repor_em: null, estimativa: true });
  });

  test('duas linhas do mesmo código: o consumo é descontado uma vez, começando pela mais antiga', () => {
    const linhas = [
      colmeia({ id: 2, quantidade_total: 240, criado_em: '2026-12-02T12:00:00Z' }),
      colmeia({ id: 1, quantidade_total: 240, criado_em: '2026-12-01T12:00:00Z' }),
    ];
    const r = calcularPrevisoes(linhas, [mov({ consumido: 300 })], 10, HOJE);
    expect(r.map(c => [c.id, c.consumido, c.saldo])).toEqual([[2, 60, 180], [1, 240, 0]]);
    expect(r[0]).toMatchObject({ saldo_codigo: 180, minimo_codigo: 480 });
  });

  test('código em caixa diferente do pedido é o mesmo produto', () => {
    const [c] = calcularPrevisoes([colmeia({ codigo: 'YUM-MORANGO' })], [mov({ codigo: 'Yum-Morango', consumido: 20 })], 10, HOJE);
    expect(c.saldo).toBe(700);
  });
});
