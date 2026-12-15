// Teste da regra do ponto no vale-transporte (core.js). Escala de 02/11/2026 em diante, todos com folga zero.
const fs = require('fs'), vm = require('vm');
// Usa o módulo de cálculo que a página realmente executa (bloco inline em escalas/index.html).
const html = fs.readFileSync(__dirname + '/../escalas/index.html', 'utf8');
const ini = html.indexOf('(function (root) {'), fim = html.indexOf('})(this);', ini) + '})(this);'.length;
if (ini < 0 || fim < ini) { console.log('BLOCO_NAO_ENCONTRADO'); process.exit(1); }
const src = html.slice(ini, fim);
const sb = { window: {}, console };
sb.self = sb.window; sb.globalThis = sb;
vm.createContext(sb); vm.runInContext(src, sb);
const C = sb.window.Core || sb.Core || (sb.module && sb.module.exports);
if (!C) { console.log('SEM_CORE'); process.exit(1); }
const f = { id: 'f1', nome: 'Teste', ativo: true, funcao: 'Cozinheiro', vt: { hist: [{ desde: '2020-01-01', valor: 10, qtd: 2 }] } };
const escalas = { '2026-11-01': { atribuicoes: { f1: { folgas: {} } } }, '2026-11-08': { atribuicoes: { f1: { folgas: {} } } }, '2026-11-15': { atribuicoes: { f1: { folgas: {} } } }, '2026-11-22': { atribuicoes: { f1: { folgas: {} } } }, '2026-11-29': { atribuicoes: { f1: { folgas: {} } } } };
function run(ponto) {
  const m = C.calcularVT({ mes: '2026-11', funcionarios: [f], escalas, doc: {}, ponto, hoje: '2026-12-15' });
  const L = m.linhas.find(x => x.id === 'f1'); if (!L) return null;
  const t = {}; L.cel.forEach(c => { t[c.d] = c; }); return t;
}
const ok = [], falhou = [];
const check = (c, msg) => (c ? ok : falhou).push(msg);
const sem = run(null);
check(sem && sem['2026-11-03'].tipo === 'trab', 'sem ponto: dia previsto continua trabalhado (comportamento antigo)');
const P = {
  inicio: '2026-11-02',
  marc: { f1: { '2026-11-04': 2, '2026-11-05': 1 } },
  just: { f1: { '2026-11-06': 'atestado', '2026-11-09': 'falta' } },
};
const t = run(P);
check(t && t['2026-11-03'].tipo === 'falta' && t['2026-11-03'].cod === 'FI' && t['2026-11-03'].valor === 0, 'previsto sem batida vira falta (FI), sem VT');
check(t && t['2026-11-04'].tipo === 'trab' && !t['2026-11-04'].alerta, 'duas batidas: trabalhou, sem alerta');
check(t && t['2026-11-05'].tipo === 'trab' && t['2026-11-05'].alerta === 'incompleto', 'batida incompleta: continua pagando, com alerta');
check(t && t['2026-11-06'].tipo === 'atestado' && t['2026-11-06'].valor === 0, 'atestado aprovado: não paga o VT do dia');
check(t && t['2026-11-09'].tipo === 'faltaJ' && t['2026-11-09'].cod === 'FJ', 'falta justificada aprovada: não paga');
check(t && t['2026-11-01'] === undefined || (t && t['2026-11-01'] && t['2026-11-01'].tipo !== 'falta'), 'antes do início do ponto não vira falta');
const Q = { inicio: '2026-11-02', marc: {}, just: {} };
const tq = run(Q);
check(tq && tq['2026-11-02'].tipo === 'falta' && tq['2026-11-02'].tipo !== 'trab', 'sem nenhuma batida no mês: previsto vira falta');
check(tq && tq['2026-11-01'] && tq['2026-11-01'].tipo !== 'falta', 'dia 01 (antes do início) fica como estava');
const H = { inicio: '2026-11-02', marc: {}, just: {} };
const th = C.calcularVT({ mes: '2026-12', funcionarios: [f], escalas: { '2026-12-13': { atribuicoes: { f1: { folgas: {} } } } }, doc: {}, ponto: H, hoje: '2026-12-15' });
const Lh = th.linhas.find(x => x.id === 'f1');
check(!Lh || Lh.cel.every(c => c.d < '2026-12-15' || c.tipo !== 'falta'), 'hoje e dias futuros nunca viram falta');
const fora = run({ inicio: '2026-11-02', marc: {}, just: {}, piloto: ['outro'] });
check(fora && fora['2026-11-03'].tipo === 'trab', 'funcionário fora da conferência continua recebendo pela escala');
const dentro = run({ inicio: '2026-11-02', marc: {}, just: {}, piloto: ['f1'] });
check(dentro && dentro['2026-11-03'].tipo === 'falta', 'funcionário escolhido entra na conferência');
console.log('OK:', ok.length); ok.forEach(x => console.log('  ok -', x));
console.log('FALHOU:', falhou.length); falhou.forEach(x => console.log('  FALHA -', x));
process.exit(falhou.length ? 1 : 0);
