// Quem está marcado como "Não recebe vale-transporte" fica fora do cálculo do VT, mesmo com valor cadastrado e na escala.
const fs = require('fs'), vm = require('vm');
const html = fs.readFileSync(__dirname + '/../escalas/index.html', 'utf8');
const ini = html.indexOf('(function (root) {'), fim = html.indexOf('})(this);', ini) + '})(this);'.length;
if (ini < 0 || fim < ini) { console.log('BLOCO_NAO_ENCONTRADO'); process.exit(1); }
const sb = { window: {}, console };
sb.self = sb.window; sb.globalThis = sb;
vm.createContext(sb); vm.runInContext(html.slice(ini, fim), sb);
const C = sb.window.Core || sb.Core || (sb.module && sb.module.exports);
if (!C) { console.log('SEM_CORE'); process.exit(1); }
const semana = { atribuicoes: { sandra: { folgas: {} }, outra: { folgas: {} } } };
const escalas = { '2026-11-01': semana, '2026-11-08': semana, '2026-11-15': semana, '2026-11-22': semana, '2026-11-29': semana };
const hist = [{ desde: '2020-01-01', valor: 10, qtd: 1 }];
const sandra = { id: 'sandra', nome: 'Sandra', ativo: false, vt: { nao: true, hist } };
const outra = { id: 'outra', nome: 'Outra', ativo: true, vt: { nao: false, hist } };
const m = C.calcularVT({ mes: '2026-11', funcionarios: [sandra, outra], escalas, doc: {}, ponto: null, hoje: '2026-12-15' });
const ids = m.linhas.map(l => l.id);
const ok = [], falhou = [];
const check = (c, msg) => (c ? ok : falhou).push(msg);
check(!ids.includes('sandra'), 'não recebe VT: fora da lista, mesmo na escala com valor cadastrado');
check(ids.includes('outra'), 'quem recebe continua na lista');
ok.forEach(x => console.log('  ok - ' + x));
falhou.forEach(x => console.log('  FALHA - ' + x));
console.log('OK:', ok.length, '\nFALHOU:', falhou.length);
process.exit(falhou.length ? 1 : 0);
