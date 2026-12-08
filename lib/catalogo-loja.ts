/* ══ Catálogo público da loja (VTEX) — categoria, marca, preço e variações ══
   O WMS só guarda código, nome, saldo e endereço. O que falta para comparar produtos
   vem da busca pública da própria loja, sem chave de acesso. Só o código do produto e
   a categoria são enviados — nada de pedido ou cliente. */

import type { SkuLoja } from './substituicao';

const BASE = process.env.CATALOGO_LOJA_URL || 'https://miess.vtexcommercestable.com.br';
const SITE = process.env.SITE_LOJA_URL || 'https://www.miess.com.br';
const VALIDADE_MS = 10 * 60 * 1000;
const MAX_CACHE = 200;

const cache = new Map<string, { em: number; dados: any[] }>();

async function buscar(consulta: string): Promise<any[]> {
  const guardado = cache.get(consulta);
  if (guardado && Date.now() - guardado.em < VALIDADE_MS) return guardado.dados;
  const pedir = () => fetch(`${BASE}/api/catalog_system/pub/products/search?${consulta}`, {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(12_000),
  });
  // a loja às vezes engasga (demora ou erro 500): tenta mais uma vez
  const res = await pedir().then(r => r.status >= 500 ? pedir() : r, pedir);
  if (!res.ok) throw new Error(`Catálogo da loja respondeu ${res.status}`);
  const dados: any = await res.json();
  if (!Array.isArray(dados)) throw new Error('Resposta inesperada do catálogo da loja');
  if (cache.size >= MAX_CACHE) cache.clear();
  cache.set(consulta, { em: Date.now(), dados });
  return dados;
}

// Um produto da loja vira uma linha por SKU (cada sabor/cor/tamanho)
export function skusDoProduto(p: any): SkuLoja[] {
  return (p?.items || []).map((item: any): SkuLoja => {
    const oferta = item.sellers?.[0]?.commertialOffer || {};
    const variacoes: Record<string, string> = {};
    for (const nome of item.variations || []) {
      const valor = item[nome]?.[0];
      if (valor) variacoes[nome] = String(valor);
    }
    return {
      codigo: String(item.referenceId?.[0]?.Value || ''),
      produtoId: String(p.productId || ''),
      nome: String(p.productName || ''),
      marca: String(p.brand || ''),
      categoria: String(p.categoriesIds?.[0] || ''),
      preco: Number(oferta.Price) || 0,
      disponivelSite: Number(oferta.AvailableQuantity) > 0,
      variacoes,
      infantil: /infantil|kids|juvenil/i.test((p.categories || []).join(' ')),
      link: p.linkText ? `${SITE}/${p.linkText}/p?skuId=${encodeURIComponent(item.itemId || '')}` : '',
    };
  });
}

// Brindes usam o código do produto com um sufixo (HC683-BRINDESITE)
const semSufixoBrinde = (codigo: string): string => codigo.trim().replace(/-BRINDE\w*$/i, '');

export async function buscarSku(codigo: string): Promise<SkuLoja | null> {
  const alvo = semSufixoBrinde(codigo);
  const igual = (s: SkuLoja) => s.codigo.toUpperCase() === alvo.toUpperCase();
  const direto = (await buscar(`fq=alternateIds_RefId:${encodeURIComponent(alvo)}`)).flatMap(skusDoProduto).find(igual);
  if (direto) return direto;
  // A busca por referência diferencia maiúsculas; a busca por texto não
  const porTexto = await buscar(`ft=${encodeURIComponent(alvo.split('-')[0])}`);
  return porTexto.flatMap(skusDoProduto).find(igual) || null;
}

export async function variacoesDoProduto(produtoId: string): Promise<SkuLoja[]> {
  return (await buscar(`fq=productId:${encodeURIComponent(produtoId)}`)).flatMap(skusDoProduto);
}

export async function buscarPorTexto(termo: string): Promise<SkuLoja[]> {
  if (!termo) return [];
  return (await buscar(`ft=${encodeURIComponent(termo)}&O=OrderByTopSaleDESC&_from=0&_to=49`)).flatMap(skusDoProduto);
}

// Mais vendidos de uma categoria (caminho de ids, ex.: "/2/9/22/")
export async function maisVendidosDaCategoria(categoria: string): Promise<SkuLoja[]> {
  if (!/^\/(\d+\/)+$/.test(categoria)) return [];
  return (await buscar(`fq=C:${categoria}&O=OrderByTopSaleDESC&_from=0&_to=49`)).flatMap(skusDoProduto);
}
