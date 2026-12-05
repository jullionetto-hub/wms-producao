/**
 * Previsão de cobertura das colmeias (lógica pura, sem banco).
 * Tudo é calculado por CÓDIGO: um mesmo produto pode ter mais de uma linha de colmeia, e o consumo
 * dele só pode ser descontado uma vez. A previsão considera consumo de segunda a sexta (sem feriados).
 */

export const JANELA_DIAS = 30;          // dias corridos de histórico usados na média
export const MIN_DIAS_CONFIAVEL = 10;   // com menos dias úteis de histórico, a data é só uma estimativa

export interface ColmeiaBase { codigo: string; quantidade_total: number; estoque_minimo: number; criado_em: Date | string }
export interface MovimentoCodigo { codigo: string; consumido: number; pendente: number; demanda_periodo: number }

export interface Previsao {
  consumido: number;
  saldo: number;
  saldo_codigo: number;
  minimo_codigo: number;
  pendente: number;
  media_dia: number | null;
  dias_historico: number;
  estimativa: boolean;
  cobre_pendente: boolean;
  dias_cobertura: number | null;
  dura_ate: string | null;
  repor_em: string | null;
}

const chave = (codigo: string) => String(codigo || '').trim().toUpperCase();

function ehFimDeSemana(d: Date) { return d.getUTCDay() === 0 || d.getUTCDay() === 6; }

/** Data (AAAA-MM-DD) do n-ésimo dia útil depois de `hoje`. Com n = 0, o próprio dia (ou o próximo útil). */
export function somarDiasUteis(hoje: string, n: number): string {
  const d = new Date(`${hoje}T12:00:00Z`);
  if (n <= 0) {
    while (ehFimDeSemana(d)) d.setUTCDate(d.getUTCDate() + 1);
  } else {
    for (let faltam = n; faltam > 0;) {
      d.setUTCDate(d.getUTCDate() + 1);
      if (!ehFimDeSemana(d)) faltam--;
    }
  }
  return d.toISOString().slice(0, 10);
}

/** Início da janela de histórico: `JANELA_DIAS` dias corridos antes de hoje. */
export function inicioDaJanela(hoje: string): string {
  const d = new Date(`${hoje}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - JANELA_DIAS);
  return d.toISOString().slice(0, 10);
}

export const FRACAO_DIA_VALIDO = 0.2; // dia com menos que isso da mediana de pedidos é sobra, não um dia de operação

export interface PedidosNoDia { dia: string; pedidos: number }
export interface UnidadesNoDia { codigo: string; dia: string; unidades: number }

/**
 * Demanda pela data em que os pedidos chegaram (concluídos ou não). Fim de semana conta na segunda seguinte.
 * Dias com pouquíssimos pedidos (restos antigos que ficaram no sistema) não entram, senão puxam a média
 * para baixo. O dia de hoje, ainda incompleto, também não entra.
 */
export function demandaPorDia(pedidos: PedidosNoDia[], itens: UnidadesNoDia[], inicio: string, hoje: string) {
  const operacional = (dia: string) => somarDiasUteis(dia, 0);
  const porDia = new Map<string, number>();
  for (const p of pedidos) {
    if (!p.dia || p.dia < inicio) continue;
    const d = operacional(p.dia);
    if (d < hoje) porDia.set(d, (porDia.get(d) || 0) + p.pedidos);
  }
  const ordenado = [...porDia.values()].sort((a, b) => a - b);
  const meio = Math.floor(ordenado.length / 2);
  const mediana = !ordenado.length ? 0 : ordenado.length % 2 ? ordenado[meio] : (ordenado[meio - 1] + ordenado[meio]) / 2;
  const validos = new Set([...porDia].filter(([, n]) => n >= mediana * FRACAO_DIA_VALIDO).map(([d]) => d));

  const porCodigo = new Map<string, number>();
  for (const i of itens) {
    if (!i.dia || i.dia < inicio || !validos.has(operacional(i.dia))) continue;
    porCodigo.set(chave(i.codigo), (porCodigo.get(chave(i.codigo)) || 0) + i.unidades);
  }
  return { dias: validos.size, porCodigo };
}

export function calcularPrevisoes<T extends ColmeiaBase>(
  colmeias: T[], movimentos: MovimentoCodigo[], diasHistorico: number, hoje: string
): (T & Previsao)[] {
  const porCodigo = new Map<string, T[]>();
  for (const c of colmeias) {
    const k = chave(c.codigo);
    porCodigo.set(k, [...(porCodigo.get(k) || []), c]);
  }
  const movimento = new Map(movimentos.map(m => [chave(m.codigo), m]));
  const calculado = new Map<T, Previsao>();

  for (const [k, linhas] of porCodigo) {
    const m = movimento.get(k);
    const consumido = m?.consumido || 0;
    const pendente = m?.pendente || 0;
    const total = linhas.reduce((s, c) => s + c.quantidade_total, 0);
    const minimo = linhas.reduce((s, c) => s + (c.estoque_minimo || 0), 0);
    const saldo = total - consumido;

    const media = diasHistorico > 0 && m && m.demanda_periodo > 0 ? m.demanda_periodo / diasHistorico : null;
    const livre = saldo - pendente;   // o que sobra depois de atender os pedidos já importados
    const dataEm = (sobra: number) => sobra <= 0 ? somarDiasUteis(hoje, 0)
      : media ? somarDiasUteis(hoje, Math.ceil(sobra / media)) : null;

    const doCodigo = {
      saldo_codigo: saldo,
      minimo_codigo: minimo,
      pendente,
      media_dia: media === null ? null : Math.round(media * 10) / 10,
      dias_historico: diasHistorico,
      estimativa: diasHistorico < MIN_DIAS_CONFIAVEL,
      cobre_pendente: saldo >= pendente,
      dias_cobertura: media ? Math.max(0, Math.floor(livre / media)) : null,
      dura_ate: dataEm(livre),
      repor_em: dataEm(livre - minimo),
    };

    // O consumo sai primeiro da linha mais antiga; o que passar do total fica na mais nova (saldo negativo).
    const antigasPrimeiro = [...linhas].sort((a, b) => new Date(a.criado_em).getTime() - new Date(b.criado_em).getTime());
    let resta = consumido;
    antigasPrimeiro.forEach((c, i) => {
      const daLinha = i === antigasPrimeiro.length - 1 ? resta : Math.min(resta, c.quantidade_total);
      resta -= daLinha;
      calculado.set(c, { ...doCodigo, consumido: daLinha, saldo: c.quantidade_total - daLinha });
    });
  }

  return colmeias.map(c => ({ ...c, ...(calculado.get(c) as Previsao) }));
}
