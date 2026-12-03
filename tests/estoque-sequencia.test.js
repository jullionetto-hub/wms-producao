/**
 * "Sequência por venda" da aba Curva ABC do Estoque 3D (views/modelo-estoque.html):
 * os mais vendidos em endereços seguidos, da rua A até a E.
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const html = fs.readFileSync(path.join(__dirname, '..', 'views', 'modelo-estoque.html'), 'utf8');
const pega = (re) => { const m = html.match(re); if (!m) throw new Error('trecho não encontrado: ' + re); return m[0]; };

const ctx = {};
vm.createContext(ctx);
[/const normCod = [^\n]*\n/, /const RE_BRINDE = [^\n]*\n/, /const codeKey = [^\n]*\n/, /function abcSequencia\([\s\S]*?\n}\n/]
  .forEach(re => vm.runInContext(pega(re), ctx));

const cesto = (corr, num, extra = {}) => ({ addr: corr + String(num).padStart(3, '0'), corr, num, tipo: 'C', ...extra });
const cestos = [cesto('B', 1), cesto('A', 2), cesto('A', 1), cesto('A', 3), cesto('F', 1)];
const byAddr = Object.fromEntries(cestos.map(c => [c.addr, c]));
byAddr['VERT-A01-CX01'] = { addr: 'VERT-A01-CX01', crate: true };
byAddr['ARARA 1'] = { addr: 'ARARA 1', ar: true };
const prod = (cod, ...locs) => ({ cod, nome: 'Produto ' + cod, locs });
const seq = (ranking, produtos) => ctx.abcSequencia(ranking, produtos, cestos, byAddr);

test('segue a ordem de venda e mantém a quantidade de colmeias, sem contar VERT', () => {
  const r = seq([['X', 100], ['Y', 50]], [prod('X', 'F001', 'B001', 'VERT-A01-CX01'), prod('Y', 'A001')]);
  expect(r.rows.map(s => [s.cod, s.para.join(), s.tipo])).toEqual([['X', 'A001,A002', 'mover'], ['Y', 'A003', 'mover']]);
  expect(r.rows[0].sai).toEqual(['Y']);
  expect(r.total).toBe(4);   // a rua F não entra
});

test('diz para onde vai quem está no destino: curva A para a posição dela, o resto para colmeia que esvazia ou já vazia', () => {
  const r = seq([['X', 100], ['Y', 50]], [prod('X', 'F001'), prod('Y', 'A001'), prod('FRACO', 'A001'), prod('OUTRO', 'A002')]);
  // F001 esvazia (X sai); A001 não conta como livre porque é destino
  expect(r.rows[0].vaiPara).toBe('Y -> A002 | FRACO (de A001) -> F001');
  expect(r.rows[1].vaiPara).toBe('OUTRO (de A002) -> A003');
  expect(r).toMatchObject({ saem: 2, semLugar: 0 });   // A003 já estava vazia
  const cheio = seq([['X', 100]], [prod('X', 'F001'), prod('FRACO', 'A001', 'F001')]);
  expect(cheio.rows[0].vaiPara).toBe('FRACO (de A001) -> A002');   // F001 não esvazia: FRACO continua lá
});

test('-BRINDESITE é o mesmo produto: não ocupa colmeia a mais nem aparece como quem sai', () => {
  const r = seq([['X', 100]], [prod('X-BRINDESITE', 'A001'), prod('X', 'A001')]);
  expect(r.rows[0]).toMatchObject({ nome: 'Produto X', tipo: 'ok', sai: [] });
  expect(r.usadas).toBe(1);
});

test('arara fica de fora, sem cadastro ganha 1 colmeia e a fila não pula ninguém', () => {
  const r = seq([['ROUPA', 9], ['NOVO', 8], ['GRANDE', 7], ['PEQ', 6]],
    [prod('ROUPA', 'ARARA 1'), prod('GRANDE', 'A001', 'A002', 'A003', 'B001'), prod('PEQ', 'F001')]);
  expect(r.rows.map(s => [s.cod, s.tipo])).toEqual([['NOVO', 'novo'], ['GRANDE', 'sem'], ['PEQ', 'sem']]);
});
