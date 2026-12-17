const fs = require('fs');
const src = fs.readFileSync(require('path').join(__dirname, '..', 'escalas', 'ponto.js'), 'utf8');
const ini = src.indexOf('  function linhasEspelho(');
const fim = src.indexOf('  function totaisEspelho(');
if (ini < 0 || fim < 0) { console.log('TRECHO NAO ENCONTRADO'); process.exit(1); }
const corpo = src.slice(ini, fim);
const helpers = `
const DIAS_SEM = ['dom','seg','ter','qua','qui','sex','sáb'];
const pad2 = n => String(n).padStart(2, '0');
const hm = s => (+String(s).slice(0, 2)) * 60 + (+String(s).slice(3, 5));
const INICIO_APURACAO = '2027-01-01';
const nomeJustificativa = k => String(k);
const SIT_TIPO_LINHA = (src => src)(null);

`;
const constantes = [src.split('\n').find(l => l.startsWith('  const SIT_TIPO')), src.split('\n').find(l => l.startsWith('  const SEM_CARGA'))].map(l => l.trim()).join('\n');
const fn = new Function(helpers + constantes + '\n' + corpo + '; return linhasEspelho;')();
const dt = '2027-01-05';
const cal = { t: { [dt]: 'trab' }, f: {} };
const hoje = '2027-01-31';
function dia(jor, marcas) {
  const d = fn('2027-01', marcas, cal, hoje, jor, null).find(x => x.dt === dt);
  return { jorTxt: d.jorTxt, atraso: d.atraso, min: d.min, carga: d.carga, extra: d.extra, falta: d.falta };
}
const ok = (c, m) => { console.log((c ? 'ok:   ' : 'FALHA: ') + m); if (!c) process.exitCode = 1; };
// 1) flexível: entrou às 10h, almoço 12h-13h, saiu 19h24 -> 8h24 trabalhadas
const r1 = dia({ flexivel: true, carga: 504 }, [
  { dia: dt, hora: '10:00', tipo: 'entrada' }, { dia: dt, hora: '12:00', tipo: 'saida' },
  { dia: dt, hora: '13:00', tipo: 'entrada' }, { dia: dt, hora: '19:24', tipo: 'saida' }]);
ok(r1.min === 504 && r1.carga === 504 && r1.extra === 0 && r1.falta === 0, 'flexível: 8h24 trabalhadas contra carga 8h24 = saldo zero');
ok(r1.atraso === 0, 'flexível: entrar às 10h não gera atraso');
ok(r1.jorTxt === 'flexível', 'flexível: aparece como "flexível" no espelho');
// 2) flexível: entrou às 7h, saiu 15h24 sem almoço registrado -> 8h24 trabalhadas
const r2 = dia({ flexivel: true, carga: 504 }, [
  { dia: dt, hora: '07:00', tipo: 'entrada' }, { dia: dt, hora: '15:24', tipo: 'saida' }]);
ok(r2.min === 504 && r2.extra === 0 && r2.falta === 0 && r2.atraso === 0, 'flexível: turno das 7h, 8h24 seguidas, sem atraso nem saldo');
// 3) flexível: trabalhou 7h -> falta de 1h24
const r3 = dia({ flexivel: true, carga: 504 }, [
  { dia: dt, hora: '10:00', tipo: 'entrada' }, { dia: dt, hora: '17:00', tipo: 'saida' }]);
ok(r3.falta === 84 && r3.extra === 0, 'flexível: 7h trabalhadas geram falta de 1h24');
// 4) fixa: entrada 08:00 prevista, bateu 08:30 -> atraso de 30 min (regra antiga preservada)
const r4 = dia({ flexivel: false, entrada: '08:00', saida: '17:44', carga: 504 }, [
  { dia: dt, hora: '08:30', tipo: 'entrada' }, { dia: dt, hora: '17:14', tipo: 'saida' }]);
ok(r4.atraso === 30, 'fixa: entrar 30 min depois gera atraso de 30 min');
console.log('jorTxt fixa:', r4.jorTxt);
