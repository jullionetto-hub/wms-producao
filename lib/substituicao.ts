/* ══ Sugestão de substituto para item em falta — cálculo puro (sem banco e sem rede) ══
   Recebe o produto que faltou e os candidatos do catálogo da loja, descarta o que não
   serve para trocar e dá uma nota de 0 a 100 para o resto. Quem decide a troca é a
   pessoa (combinando com o cliente) — aqui é só sugestão, com o motivo de cada uma. */

export interface SkuLoja {
  codigo: string;                       // referência do SKU na loja = código do item no WMS
  produtoId: string;                    // sabores/cores/tamanhos do mesmo produto têm o mesmo id
  nome: string;
  marca: string;
  categoria: string;                    // caminho de ids, ex.: "/2/9/22/"
  preco: number;
  disponivelSite: boolean;
  variacoes: Record<string, string>;    // ex.: { Sabor: 'Morango' } ou { Cor: 'Preto', Tamanho: 'P' }
  link: string;
}

export interface Sugestao extends SkuLoja {
  nota: number;
  mesmoProduto: boolean;
  diferencaPreco: number;               // preço do candidato menos o do original
  motivos: string[];
}

// Faixa de preço aceita (em relação ao original). Fora dela não é sugerido.
export const PRECO_MINIMO = 0.7;
export const PRECO_MAXIMO = 1.5;

const semAcento = (s: string): string => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

const IGNORAR = new Set(['de', 'da', 'do', 'das', 'dos', 'com', 'sem', 'para', 'por', 'em', 'e', 'o', 'a', 'os', 'as',
  'um', 'uma', 'no', 'na', 'ao', 'linha', 'kit']);

const MEDIDA = /(\d+(?:[.,]\d+)?)\s*(ml|g|mg|cm|un|unidades)\b/;

export function medida(nome: string): string {
  const m = semAcento(nome).match(MEDIDA);
  return m ? m[1].replace(',', '.') + m[2] : '';
}

// Palavras que descrevem O QUE o produto é (sem marca, medidas e preposições)
export function palavras(nome: string, marca = ''): Set<string> {
  const daMarca = new Set(semAcento(marca).split(/[^a-z0-9]+/));
  return new Set(semAcento(nome).split(/[^a-z0-9]+/)
    .filter(p => p.length > 2 && !/^\d/.test(p) && !IGNORAR.has(p) && !daMarca.has(p)));
}

function semelhanca(a: Set<string>, b: Set<string>): number {
  if (!a.size || !b.size) return 0;
  let comuns = 0;
  a.forEach(p => { if (b.has(p)) comuns++; });
  return comuns / (a.size + b.size - comuns);
}

const variacao = (sku: SkuLoja, nome: string): string => {
  const chave = Object.keys(sku.variacoes).find(k => semAcento(k).startsWith(nome));
  return chave ? semAcento(sku.variacoes[chave]).trim() : '';
};

// Nomes de fantasia também indicam uso anal ("Tesão na Raba", "Kuloko")
const ehAnal = (p: Set<string>): boolean => ['anal', 'raba', 'anus', 'kuloko'].some(x => p.has(x));

// Busca por texto para quando a categoria do produto traz poucas opções
export function termoDeBusca(original: SkuLoja): string {
  const p = [...palavras(original.nome, original.marca)];
  const funcao = ['dessensibilizante', 'lubrificante', 'excitante', 'vibrador', 'plug'].find(x => p.includes(x));
  if (ehAnal(new Set(p))) return funcao ? funcao + ' anal' : 'anal';
  return funcao || p.slice(0, 2).join(' ');
}

// Tamanho e voltagem diferentes não servem (calcinha M não substitui P; 220v não substitui 110v)
function incompativel(original: SkuLoja, c: SkuLoja): boolean {
  for (const nome of ['tamanho', 'voltagem']) {
    const a = variacao(original, nome), b = variacao(c, nome);
    if (a !== b && (a || b) && original.produtoId === c.produtoId) return true;
    if (a && a !== b) return true;
  }
  const po = palavras(original.nome), pc = palavras(c.nome);
  const so = (p: Set<string>, tem: string, naoTem: string) => p.has(tem) && !p.has(naoTem);
  if (so(po, 'feminino', 'masculino') && so(pc, 'masculino', 'feminino')) return true;
  if (so(po, 'masculino', 'feminino') && so(pc, 'feminino', 'masculino')) return true;
  return ehAnal(po) !== ehAnal(pc);
}

const reais = (v: number): string => 'R$ ' + Math.abs(v).toFixed(2).replace('.', ',');

export function avaliar(original: SkuLoja, c: SkuLoja): Sugestao | null {
  if (!c.codigo || c.codigo.toUpperCase() === original.codigo.toUpperCase()) return null;
  if (/brinde/i.test(c.codigo) || !c.disponivelSite || !(c.preco > 0)) return null;
  if (incompativel(original, c)) return null;

  const mesmoProduto = c.produtoId === original.produtoId;
  const razao = original.preco > 0 ? c.preco / original.preco : 1;
  if (!mesmoProduto && (razao < PRECO_MINIMO || razao > PRECO_MAXIMO)) return null;

  const diferencaPreco = Math.round((c.preco - original.preco) * 100) / 100;
  const nomes = semelhanca(palavras(original.nome, original.marca), palavras(c.nome, c.marca));
  const mesmaCategoria = !!c.categoria && c.categoria === original.categoria;
  const mesmaMarca = !!c.marca && semAcento(c.marca) === semAcento(original.marca);
  const med = medida(original.nome);
  const mesmaMedida = !!med && med === medida(c.nome);

  const motivos: string[] = [];
  let nota: number;
  if (mesmoProduto) {
    const outras = Object.entries(c.variacoes).filter(([k, v]) => original.variacoes[k] !== v).map(([k, v]) => `${k}: ${v}`);
    motivos.push('Mesmo produto' + (outras.length ? ` (${outras.join(', ')})` : ''));
    nota = 90 + (variacao(original, 'cor') && variacao(original, 'cor') === variacao(c, 'cor') ? 5 : 0)
      + Math.max(0, 5 - Math.abs(razao - 1) * 20);
  } else {
    // teto de 89: outro produto nunca passa na frente de uma variação do mesmo produto
    const preco = Math.max(0, 1 - Math.abs(razao - 1) / 0.5);
    nota = Math.min(89, nomes * 40 + (mesmaCategoria ? 25 : 8) + preco * 20 + (mesmaMarca ? 8 : 0) + (mesmaMedida ? 7 : 0));
    if (mesmaCategoria) motivos.push('Mesma categoria');
    if (nomes >= 0.35) motivos.push('Nome parecido');
    if (mesmaMarca) motivos.push('Mesma marca');
    if (mesmaMedida) motivos.push('Mesma medida (' + med + ')');
  }
  motivos.push(diferencaPreco === 0 ? 'Mesmo preço'
    : `${reais(diferencaPreco)} ${diferencaPreco > 0 ? 'mais caro' : 'mais barato'}`);

  return { ...c, nota: Math.round(nota), mesmoProduto, diferencaPreco, motivos };
}

export function sugerir(original: SkuLoja, candidatos: SkuLoja[]): Sugestao[] {
  const vistos = new Set<string>();
  const out: Sugestao[] = [];
  for (const c of candidatos) {
    const chave = c.codigo.toUpperCase();
    if (vistos.has(chave)) continue;
    vistos.add(chave);
    const s = avaliar(original, c);
    if (s) out.push(s);
  }
  return out.sort((a, b) => b.nota - a.nota || Math.abs(a.diferencaPreco) - Math.abs(b.diferencaPreco));
}
