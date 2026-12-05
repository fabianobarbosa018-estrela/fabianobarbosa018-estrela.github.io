/* =====================================================================
   RELATÓRIOS (só administrador). Só consulta: usa os mesmos cálculos e
   pagamentos das abas Serviços prestados, Diaristas e Vale-transporte.
   Não grava nada e não cria cálculo financeiro próprio.
   ===================================================================== */
(function (root) {
  'use strict';
  var MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
  var CATS = [
    { id: 'servicos', nome: 'Serviços prestados', sub: 'Mensais e combinados' },
    { id: 'diaria', nome: 'Diaristas', sub: 'Diárias' },
    { id: 'vt', nome: 'Vale-transporte', sub: 'Funcionários' }
  ];
  var PERIODOS = [['mes', 'Mês inteiro'], ['15', '1ª quinzena (dias 1 a 15)'], ['fim', 'Fim do mês (dias 16 a 30)']];
  var SITUACOES = [['todas', 'Todas'], ['pendente', 'Com saldo pendente'], ['pago', 'Pagos'], ['maior', 'Pago a maior']];
  var PETROLEO = [15, 76, 92], OURO = [212, 162, 55], CLARO = [234, 242, 244], OURO_CLARO = [248, 240, 222];

  function mdl() { return (UI.mdl = UI.mdl || {}); }
  function estado() {
    var m = mdl();
    m.rel = m.rel || { mes: C.hojeISO().slice(0, 7), cat: 'geral', pessoa: '', setor: '', periodo: 'mes', situacao: 'todas' };
    return m.rel;
  }
  function arred(v) { return Math.round((+v || 0) * 100) / 100; }
  function brl(v) { return 'R$ ' + servMoeda(v); }
  function nomeMes(ym) { return MESES[+ym.slice(5, 7) - 1] + ' de ' + ym.slice(0, 4); }
  function nomeCurtoPessoa(n) { return _capNome(n || ''); }

  /* Uma linha = um pagamento previsto (um lote ou uma quinzena), com pendente e pago a maior separados */
  function linha(cat, pid, nome, setor, motivo, prev, pago) {
    prev = arred(prev); pago = arred(pago);
    var pend = arred(Math.max(0, prev - pago)), maior = arred(Math.max(0, pago - prev));
    var sit = maior > 0.004 ? 'maior' : pend > 0.004 ? 'pendente' : 'pago';
    return { cat: cat, pid: pid, nome: nome, setor: setor || '—', motivo: motivo, previsto: prev, pago: pago, pendente: pend, maior: maior, situacao: sit };
  }

  /* Competência: o saldo que veio do mês anterior (ant) não entra no total deste mês.
     Pagamento feito neste mês abate primeiro o saldo antigo (como o próprio cálculo da aba);
     o que sobrar é da competência. O saldo antigo ainda em aberto vai para a consulta de pendências. */
  function competencia(c) {
    var ant = +c.ant || 0, pago = +c.pago || 0, antPago = ant > 0 ? Math.min(pago, ant) : 0;
    return { prev: arred((+c.liquido || 0) - ant), pago: arred(pago - antPago), antAberto: arred(Math.max(0, ant - antPago)) };
  }

  /* Coleta as linhas do mês, já no período escolhido. Cada linha vem do cálculo da própria aba. */
  function coleta(ym, periodo) {
    var rows = [];
    servPrestadores().forEach(function (p) {
      var diar = grupoDe(p) === 'diaria', cat = diar ? 'diaria' : 'servicos';
      if (diar && periodo !== 'mes') return; // diárias não têm quinzena: aparecem só no mês inteiro
      var c = servCalc(ym, p.id) || {}, nome = nomeCurtoPessoa(p.nome), setor = p.funcao || '—';
      var k = competencia(c);
      if (!(k.prev > 0.004 || k.pago > 0.004)) return;
      if (diar) {
        var n = Object.keys((c.l && c.l.dias) || {}).length;
        rows.push(linha(cat, 'p:' + p.id, nome, setor, 'Diárias do mês' + (n ? ' (' + n + ' dia' + (n > 1 ? 's' : '') + ')' : ''), k.prev, k.pago));
        return;
      }
      var modal = c.modal === 'combinado' ? 'Valor combinado' : 'Mensal 40/60%';
      if (periodo === 'mes') {
        rows.push(linha(cat, 'p:' + p.id, nome, setor, modal + (c.inicioDia ? ' · começou dia ' + c.inicioDia : ''), k.prev, k.pago));
      } else {
        var x = (c.pagos || []).find(function (y) { return y.id === periodo; });
        if (x) {
          // na 1ª quinzena o valor inclui o saldo antigo: tira a parte que é do mês anterior
          var antL = periodo === '15' ? (+c.ant || 0) : 0, lp = x.pago ? (x.valorPago != null ? x.valorPago : x.valor) : 0;
          var apg = antL > 0 ? Math.min(lp, antL) : 0, prevL = x.valor - antL, pagoL = lp - apg;
          if (prevL > 0.004 || pagoL > 0.004) rows.push(linha(cat, 'p:' + p.id, nome, setor, x.nome + ' (dias ' + x.de + ' a ' + x.ate + ')', prevL, pagoL));
        }
      }
    });
    var vt = vtModelo(ym);
    (vt.linhas || []).forEach(function (l) {
      var nome = nomeCurtoPessoa(l.nome), setor = nomeSetor(l.setorId);
      [['q1', '1ª quinzena', '15'], ['q2', '2ª quinzena', 'fim']].forEach(function (q) {
        if (periodo !== 'mes' && periodo !== q[2]) return;
        var prev = (l[q[0]] || {}).valor || 0, pago = (l.pago || {})[q[0]] || 0;
        if (!(prev > 0.004 || pago > 0.004)) return;
        var dias = (l[q[0]] || {}).dias || 0;
        rows.push(linha('vt', 'v:' + l.id, nome, setor, 'Vale-transporte · ' + q[1] + (dias ? ' (' + dias + ' dia' + (dias > 1 ? 's' : '') + ')' : ''), prev, pago));
      });
    });
    return rows;
  }

  /* Pendências de meses anteriores: saldo antigo ainda em aberto neste mês e pendências de VT de meses passados */
  function pendencias(ym) {
    var rows = [], antes = servMeses().filter(function (m) { return m < ym; });
    var origem = antes.length ? antes[antes.length - 1] : '';
    servPrestadores().forEach(function (p) {
      var c = servCalc(ym, p.id) || {}, aberto = competencia(c).antAberto;
      if (aberto > 0.004) rows.push({ cat: grupoDe(p) === 'diaria' ? 'diaria' : 'servicos', nome: nomeCurtoPessoa(p.nome), setor: p.funcao || '—', mes: origem, origem: 'Saldo em aberto de meses anteriores', valor: aberto });
    });
    Object.keys(S.vt || {}).filter(function (m) { return m < ym; }).sort().forEach(function (m) {
      (vtModelo(m).linhas || []).forEach(function (l) {
        ['q1', 'q2'].forEach(function (q) {
          var sd = arred((l[q].valor || 0) - ((l.pago || {})[q] || 0));
          if (sd > 0.004) rows.push({ cat: 'vt', nome: nomeCurtoPessoa(l.nome), setor: nomeSetor(l.setorId), mes: m, origem: (q === 'q1' ? '1ª' : '2ª') + ' quinzena · VT', valor: sd });
        });
      });
    });
    rows.sort(function (a, b) { return a.nome.localeCompare(b.nome, 'pt-BR') || a.mes.localeCompare(b.mes); });
    return { rows: rows, total: arred(rows.reduce(function (a, r) { return a + r.valor; }, 0)) };
  }

  /* Aplica os filtros de pessoa, setor e situação (categoria e período já foram aplicados) */
  function filtrar(rows, f) {
    return rows.filter(function (r) {
      return (!f.pessoa || r.pid === f.pessoa) && (!f.setor || r.setor === f.setor) && (f.situacao === 'todas' || r.situacao === f.situacao);
    });
  }
  function somar(rows) {
    var t = { previsto: 0, pago: 0, pendente: 0, maior: 0 };
    rows.forEach(function (r) { t.previsto += r.previsto; t.pago += r.pago; t.pendente += r.pendente; t.maior += r.maior; });
    Object.keys(t).forEach(function (k) { t[k] = arred(t[k]); });
    return t;
  }
  /* Agrupa por categoria e depois por pessoa (ordem alfabética), com subtotais */
  function agrupar(rows, cat) {
    var out = [];
    CATS.forEach(function (c) {
      if (cat !== 'geral' && cat !== c.id) return;
      var deCat = rows.filter(function (r) { return r.cat === c.id; });
      var pessoas = {};
      deCat.forEach(function (r) { (pessoas[r.pid] = pessoas[r.pid] || { pid: r.pid, nome: r.nome, setor: r.setor, linhas: [] }).linhas.push(r); });
      var lista = Object.keys(pessoas).map(function (k) { var p = pessoas[k]; p.total = somar(p.linhas); return p; });
      lista.sort(function (a, b) { return a.nome.localeCompare(b.nome, 'pt-BR'); });
      out.push({ cat: c.id, nome: c.nome, sub: c.sub, pessoas: lista, total: somar(deCat) });
    });
    return out;
  }
  /* Conferência: os subtotais de pessoas precisam bater com o total de cada categoria e com o total geral */
  function conferir(grupos, rows) {
    var erros = [], geral = somar(rows), somaCat = { previsto: 0, pago: 0, pendente: 0, maior: 0 };
    grupos.forEach(function (g) {
      var somaP = { previsto: 0, pago: 0, pendente: 0, maior: 0 };
      g.pessoas.forEach(function (p) { ['previsto', 'pago', 'pendente', 'maior'].forEach(function (k) { somaP[k] += p.total[k]; }); });
      ['previsto', 'pago', 'pendente', 'maior'].forEach(function (k) {
        if (Math.abs(arred(somaP[k]) - g.total[k]) > 0.01) erros.push(g.nome + ': subtotal de ' + k + ' não confere');
        somaCat[k] += g.total[k];
      });
    });
    ['previsto', 'pago', 'pendente', 'maior'].forEach(function (k) {
      if (Math.abs(arred(somaCat[k]) - geral[k]) > 0.01) erros.push('Total geral de ' + k + ' não confere com as categorias');
    });
    return erros;
  }
  function opcoes(rows) {
    var pessoas = {}, setores = {};
    rows.forEach(function (r) { pessoas[r.pid] = r.nome; setores[r.setor] = true; });
    return {
      pessoas: Object.keys(pessoas).map(function (k) { return [k, pessoas[k]]; }).sort(function (a, b) { return a[1].localeCompare(b[1], 'pt-BR'); }),
      setores: Object.keys(setores).sort(function (a, b) { return a.localeCompare(b, 'pt-BR'); })
    };
  }
  /* Dados completos para a tela e para a impressão */
  function dados(ym, f) {
    var todas = coleta(ym, f.periodo);
    var escopo = filtrar(todas, f);
    var catsSel = f.cat;
    var porCat = {}; CATS.forEach(function (c) { porCat[c.id] = somar(escopo.filter(function (r) { return r.cat === c.id; })); });
    return { todas: todas, escopo: escopo, porCat: porCat, geral: somar(escopo), grupos: agrupar(escopo, catsSel), opc: opcoes(todas), erros: conferir(agrupar(escopo, 'geral'), escopo) };
  }

  /* ---------- Tela ---------- */
  function vRelatorios() {
    var f = estado(), ym = f.mes;
    if (f.visao === 'pend') return vPendencias(f, ym);
    var d = dados(ym, f);
    var css = '.rl{max-width:760px;margin:0 auto}' +
      '.rl-top{display:flex;justify-content:space-between;align-items:flex-end;flex-wrap:wrap;gap:10px;margin-bottom:12px}' +
      '.rl-top input[type=month],.rl select{padding:9px 10px;border:1px solid var(--line);border-radius:10px;background:var(--card,#fff);color:inherit;font-size:15px;width:100%;min-width:0}' +
      '.rl-kpis{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:12px}' +
      '.rl-kpi{background:var(--card,#fff);border:1px solid var(--line);border-radius:12px;padding:12px;border-top:3px solid #0f4c5c;min-width:0}' +
      '.rl-kpi small{display:block;color:var(--muted,#64748b);font-size:12px;text-transform:uppercase;letter-spacing:.3px}' +
      '.rl-kpi b{display:block;font-size:20px;color:#0f4c5c;margin-top:4px;overflow-wrap:anywhere}' +
      '.rl-kpi.ouro{border-top-color:#d4a237}.rl-kpi.ouro b{color:#8a6414}' +
      '.rl-kpi.maior{border-top-color:#b91c1c}.rl-kpi.maior b{color:#b91c1c}' +
      '.rl-tabs{display:flex;gap:6px;overflow-x:auto;margin-bottom:12px;padding-bottom:2px}' +
      '.rl-tab{flex:0 0 auto;padding:9px 12px;border-radius:10px;border:1px solid var(--line);background:var(--card,#fff);font-weight:700;cursor:pointer;color:inherit;font-size:14px}' +
      '.rl-tab.on{background:#0f4c5c;color:#fff;border-color:#0f4c5c;box-shadow:inset 0 -3px 0 #d4a237}' +
      '.rl-filtros{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:12px}' +
      '.rl-filtros label{display:block;font-size:12px;color:var(--muted,#64748b);margin-bottom:3px}' +
      '.rl-card{background:var(--card,#fff);border:1px solid var(--line);border-radius:14px;padding:12px;margin-bottom:12px}' +
      '.rl-sec{display:flex;justify-content:space-between;align-items:baseline;gap:8px;border-bottom:2px solid #d4a237;padding-bottom:6px;margin-bottom:6px;flex-wrap:wrap}' +
      '.rl-sec b{color:#0f4c5c;font-size:16px}' +
      '.rl-pessoa{border-bottom:1px solid var(--line);padding:8px 0}' +
      '.rl-pessoa-h{display:flex;justify-content:space-between;gap:8px;font-weight:700}' +
      '.rl-linha{display:flex;justify-content:space-between;gap:8px;padding:3px 0 3px 10px;font-size:13px}' +
      '.rl-linha small{color:var(--muted,#64748b);display:block}' +
      '.rl-linha span{white-space:nowrap;text-align:right}' +
      '.rl-val{white-space:nowrap}' +
      '.rl-tot{display:flex;justify-content:space-between;gap:8px;padding:8px 0;font-weight:700;color:#0f4c5c;flex-wrap:wrap}' +
      '.rl-geral{background:#0f4c5c;color:#fff;border-radius:14px;padding:14px;border-bottom:4px solid #d4a237;margin-bottom:12px}' +
      '.rl-geral b{font-size:22px;color:#f5d68a}' +
      '.rl-ok{font-size:13px;margin-top:8px;color:#f5d68a}' +
      '.rl-erro{background:#fee2e2;color:#991b1b;border-radius:10px;padding:10px;margin-bottom:12px;font-size:14px}' +
      '.rl-tabela{width:100%;border-collapse:collapse;font-size:14px}' +
      '.rl-tabela td,.rl-tabela th{padding:8px 6px;border-bottom:1px solid var(--line);text-align:left}' +
      '.rl-tabela th{font-size:12px;color:var(--muted,#64748b);font-weight:700}' +
      '.rl-tabela .num{text-align:right;white-space:nowrap}' +
      '.rl-exp{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:10px}' +
      '.rl-exp .btn{width:100%}' +
      '@media (max-width:520px){.rl-filtros{grid-template-columns:1fr}.rl-kpi b{font-size:17px}}';

    var h = '<style>' + css + '</style><div class="rl">';
    h += '<div class="rl-top"><div><h1>Relatórios</h1><p class="sub" style="margin:0">' + esc(nomeMes(ym)) + ' · pagamentos registrados</p></div>' +
      '<input type="month" data-mdl="mes" value="' + esc(ym) + '" style="max-width:190px"></div>';

    h += '<div class="rl-tabs"><button class="rl-tab on" data-act="mdlVisao" data-v="mes">Relatório do mês</button><button class="rl-tab" data-act="mdlVisao" data-v="pend">Pendências anteriores</button></div>';
    // Painel
    var g = d.geral;
    h += '<div class="rl-kpis">' +
      '<div class="rl-kpi"><small>Total previsto</small><b>' + brl(g.previsto) + '</b></div>' +
      '<div class="rl-kpi ouro"><small>Total pago</small><b>' + brl(g.pago) + '</b></div>' +
      '<div class="rl-kpi"><small>Total pendente</small><b>' + brl(g.pendente) + '</b></div>' +
      '<div class="rl-kpi ' + (g.maior > 0.004 ? 'maior' : '') + '"><small>Pago a maior</small><b>' + brl(g.maior) + '</b></div>' +
      '</div>';

    // Vale-transporte: mesmos totais da aba Vale-transporte (mês e quinzenas)
    if (f.cat === 'geral' || f.cat === 'vt') {
      var vtm = vtModelo(ym).totais;
      h += '<div class="rl-card"><div class="rl-sec"><b>Vale-transporte no mês</b><span class="small muted">igual à aba Vale-transporte</span></div>' +
        '<div class="rl-kpis" style="margin:0">' +
        '<div class="rl-kpi"><small>1ª quinzena</small><b>' + brl(vtm.q1) + '</b></div>' +
        '<div class="rl-kpi"><small>2ª quinzena</small><b>' + brl(vtm.q2) + '</b></div>' +
        '<div class="rl-kpi ouro"><small>Total do mês</small><b>' + brl(vtm.mes) + '</b></div>' +
        '<div class="rl-kpi"><small>Já pago</small><b>' + brl(vtm.pago) + '</b></div>' +
        '</div>' +
        (S.somenteLeitura ? '' : '<div class="rl-exp"><button class="btn sm" data-act="mdlVtQ" data-q="q1">Marcar 1ª quinzena como paga</button><button class="btn sm" data-act="mdlVtQ" data-q="q2">Marcar 2ª quinzena como paga</button></div>') +
        '</div>';
    }

    // Totais por categoria
    h += '<div class="rl-card"><div class="rl-sec"><b>Total por categoria</b></div><div style="overflow-x:auto"><table class="rl-tabela"><thead><tr><th>Categoria</th><th class="num">Previsto</th><th class="num">Pago</th><th class="num">Pendente</th><th class="num">Maior</th></tr></thead><tbody>' +
      CATS.map(function (c) { var t = d.porCat[c.id]; return '<tr><td><b>' + esc(c.nome) + '</b></td><td class="num">' + brl(t.previsto) + '</td><td class="num">' + brl(t.pago) + '</td><td class="num">' + brl(t.pendente) + '</td><td class="num" style="' + (t.maior > 0.004 ? 'color:#b91c1c;font-weight:700' : '') + '">' + brl(t.maior) + '</td></tr>'; }).join('') +
      '</tbody></table></div></div>';

    // Categorias (abas)
    h += '<div class="rl-tabs">' + [{ id: 'geral', nome: 'Relatório geral' }].concat(CATS).map(function (c) {
      return '<button class="rl-tab' + (f.cat === c.id ? ' on' : '') + '" data-act="mdlCat" data-cat="' + c.id + '">' + esc(c.nome) + '</button>';
    }).join('') + '</div>';

    // Filtros
    h += '<div class="rl-filtros">' +
      '<div><label>Prestador ou funcionário</label><select data-mdl="pessoa"><option value="">Todos</option>' + d.opc.pessoas.map(function (p) { return '<option value="' + esc(p[0]) + '"' + (f.pessoa === p[0] ? ' selected' : '') + '>' + esc(p[1]) + '</option>'; }).join('') + '</select></div>' +
      '<div><label>Setor ou função</label><select data-mdl="setor"><option value="">Todos</option>' + d.opc.setores.map(function (s) { return '<option' + (f.setor === s ? ' selected' : '') + '>' + esc(s) + '</option>'; }).join('') + '</select></div>' +
      '<div><label>Período</label><select data-mdl="periodo">' + PERIODOS.map(function (p) { return '<option value="' + p[0] + '"' + (f.periodo === p[0] ? ' selected' : '') + '>' + esc(p[1]) + '</option>'; }).join('') + '</select></div>' +
      '<div><label>Situação do pagamento</label><select data-mdl="situacao">' + SITUACOES.map(function (s) { return '<option value="' + s[0] + '"' + (f.situacao === s[0] ? ' selected' : '') + '>' + esc(s[1]) + '</option>'; }).join('') + '</select></div>' +
      '</div>';
    h += '<p class="small muted" style="margin:-4px 0 10px">Competência: só o que é de ' + esc(nomeMes(ym)) + '. Pagamento feito em outra data continua neste mês. Pendências de meses anteriores ficam na aba ao lado.</p>';
    if (f.periodo !== 'mes') h += '<p class="small muted" style="margin:-4px 0 10px">Na visão por quinzena, cada lote aparece isolado. As diárias ficam só no mês inteiro.</p>';

    // Conferência antes da emissão
    if (d.erros.length) h += '<div class="rl-erro"><b>Atenção:</b> ' + d.erros.map(esc).join('<br>') + '</div>';

    // Resultado
    var ativo = CATS.filter(function (c) { return f.cat === 'geral' || f.cat === c.id; });
    var tituloCat = f.cat === 'geral' ? 'Relatório geral consolidado' : CATS.filter(function (c) { return c.id === f.cat; })[0].nome;
    if (!d.grupos.length || !d.escopo.length) {
      h += '<div class="rl-card"><p class="small muted" style="margin:0">Nenhum pagamento encontrado com esses filtros neste mês.</p></div>';
    }
    d.grupos.forEach(function (gr) {
      if (!gr.pessoas.length) return;
      h += '<div class="rl-card"><div class="rl-sec"><b>' + esc(gr.nome) + '</b><span class="small muted">' + gr.pessoas.length + ' pessoa(s)</span></div>';
      gr.pessoas.forEach(function (p) {
        h += '<div class="rl-pessoa"><div class="rl-pessoa-h"><span>' + esc(p.nome) + ' <span class="small muted" style="font-weight:400">· ' + esc(p.setor) + '</span></span><span class="rl-val">' + brl(p.total.pago) + ' de ' + brl(p.total.previsto) + '</span></div>' +
          p.linhas.map(function (l) {
            var sit = l.situacao === 'maior' ? '<span style="color:#b91c1c;font-weight:700">Pago a maior ' + brl(l.maior) + '</span>' : l.situacao === 'pendente' ? '<span style="color:#8a6414;font-weight:700">Pendente ' + brl(l.pendente) + '</span>' : '<span style="color:#0f4c5c">Pago</span>';
            var btn = (gr.cat === 'vt' && !S.somenteLeitura) ? ' <button class="btn sm" data-act="mdlVtPag" data-fid="' + esc(String(l.pid).slice(2)) + '">Lançar pagamento</button>' : '';
            return '<div class="rl-linha"><div><small>' + esc(l.motivo) + '</small>' + btn + '</div><span>' + sit + '<small>previsto ' + brl(l.previsto) + ' · pago ' + brl(l.pago) + '</small></span></div>';
          }).join('') + '</div>';
      });
      h += '<div class="rl-tot"><span>Subtotal ' + esc(gr.nome) + '</span><span>previsto ' + brl(gr.total.previsto) + ' · pago ' + brl(gr.total.pago) + ' · pendente ' + brl(gr.total.pendente) + (gr.total.maior > 0.004 ? ' · <span style="color:#b91c1c">maior ' + brl(gr.total.maior) + '</span>' : '') + '</span></div></div>';
    });
    // Total geral
    h += '<div class="rl-geral"><div class="small" style="text-transform:uppercase;letter-spacing:.4px;opacity:.85">Total geral · ' + esc(tituloCat) + '</div>' +
      '<b>' + brl(d.geral.pago) + ' pagos</b><div class="small">de ' + brl(d.geral.previsto) + ' previstos · pendente ' + brl(d.geral.pendente) + (d.geral.maior > 0.004 ? ' · pago a maior ' + brl(d.geral.maior) : '') + '</div>' +
      '<div class="rl-ok">' + (d.erros.length ? 'Divergência encontrada: não emita antes de corrigir.' : '✓ Subtotais conferidos com o total geral') + '</div></div>';

    h += '<div class="rl-card"><div class="rl-sec"><b>Emitir</b></div><p class="small muted" style="margin:0 0 6px">Resumido: totais por categoria e resumo financeiro. Detalhado: cada pessoa, motivo, período, previsto, pago e saldo.</p>' +
      '<div class="rl-exp"><button class="btn pri" data-act="mdlPDF" data-modo="resumido">PDF resumido</button><button class="btn pri" data-act="mdlPDF" data-modo="detalhado">PDF detalhado</button><button class="btn" data-act="mdlXLS" style="grid-column:1 / -1">Excel</button></div></div>';
    h += '</div>';
    return h;
  }

  function vPendencias(f, ym) {
    var pend = pendencias(ym), css = '.pd{max-width:760px;margin:0 auto}.pd-l{display:flex;justify-content:space-between;gap:8px;padding:8px 0;border-bottom:1px solid var(--line);font-size:14px}.pd-l small{color:var(--muted,#64748b);display:block}';
    var h = '<style>' + css + '</style><div class="pd"><div class="rl-top"><div><h1>Relatórios</h1><p class="sub" style="margin:0">Pendências de meses anteriores · consulta separada</p></div>' +
      '<input type="month" data-mdl="mes" value="' + esc(ym) + '" style="max-width:190px"></div>' +
      '<div class="rl-tabs"><button class="rl-tab" data-act="mdlVisao" data-v="mes">Relatório do mês</button><button class="rl-tab on" data-act="mdlVisao" data-v="pend">Pendências anteriores</button></div>';
    h += '<div class="rl-geral"><div class="small" style="text-transform:uppercase;opacity:.85">Em aberto de meses anteriores</div><b>' + brl(pend.total) + '</b><div class="small">Não entra no total de ' + esc(nomeMes(ym)) + '.</div></div>';
    if (!pend.rows.length) h += '<div class="rl-card"><p class="small muted" style="margin:0">Nenhuma pendência de meses anteriores.</p></div>';
    else h += '<div class="rl-card">' + pend.rows.map(function (r) {
      return '<div class="pd-l"><div><b>' + esc(r.nome) + '</b><small>' + esc(r.origem) + ' · competência ' + esc(r.mes ? nomeMes(r.mes) : '—') + '</small></div><b style="color:#b91c1c;white-space:nowrap">' + brl(r.valor) + '</b></div>';
    }).join('') + '</div>';
    return h + '</div>';
  }

  /* ---------- Impressão (A4) ---------- */
  function ptNum(n) { return servMoeda(n); }
  async function cabecalho(doc, titulo, periodo) {
    var img = await logoPdfData();
    if (img) { try { doc.addImage(img, 'PNG', 10, 7, 40, 14); } catch (e) { } }
    doc.setFont('helvetica', 'bold'); doc.setFontSize(14); doc.setTextColor(PETROLEO[0], PETROLEO[1], PETROLEO[2]);
    doc.text(titulo, 200, 12, { align: 'right' });
    doc.setFont('helvetica', 'normal'); doc.setFontSize(9); doc.setTextColor(90, 90, 90);
    doc.text(periodo, 200, 18, { align: 'right' });
    doc.text('Hotel Fazenda Oásis · CNPJ 52.756.106/0001-13', 200, 23, { align: 'right' });
    doc.setDrawColor(OURO[0], OURO[1], OURO[2]); doc.setLineWidth(0.9); doc.line(10, 28, 200, 28);
    doc.setDrawColor(PETROLEO[0], PETROLEO[1], PETROLEO[2]); doc.setLineWidth(0.3); doc.line(10, 29.2, 200, 29.2);
    return 34;
  }
  function rodape(doc, emitidoPor) {
    var n = doc.internal.getNumberOfPages(), agora = new Date();
    var quando = agora.toLocaleDateString('pt-BR') + ' às ' + agora.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
    for (var i = 1; i <= n; i++) {
      doc.setPage(i);
      doc.setDrawColor(200, 200, 200); doc.setLineWidth(0.2); doc.line(10, 285, 200, 285);
      doc.setFont('helvetica', 'normal'); doc.setFontSize(8); doc.setTextColor(110, 110, 110);
      doc.text('Emitido em ' + quando + ' por ' + emitidoPor, 10, 290);
      doc.text('Página ' + i + ' de ' + n, 200, 290, { align: 'right' });
    }
  }
  function celula(txt, extra) { return Object.assign({ content: txt }, extra ? { styles: extra } : {}); }
  function estiloTotal(tipo) {
    if (tipo === 'geral') return { fontStyle: 'bold', fillColor: PETROLEO, textColor: [255, 255, 255] };
    if (tipo === 'cat') return { fontStyle: 'bold', fillColor: OURO_CLARO, textColor: PETROLEO };
    return { fontStyle: 'bold', fillColor: CLARO, textColor: PETROLEO };
  }
  function tabelaOpts(startY, head, body, colunas) {
    return { startY: startY, margin: { left: 10, right: 10 }, head: [head], body: body, theme: 'grid', tableWidth: 190,
      headStyles: { fillColor: PETROLEO, textColor: [255, 255, 255], fontSize: 8.5, cellPadding: 1.8 },
      styles: { font: 'helvetica', fontSize: 8.5, cellPadding: 1.8, lineColor: [215, 225, 228], lineWidth: 0.1, textColor: [30, 30, 30] },
      columnStyles: colunas };
  }

  async function montarPDF(modo, f, d) {
    var doc = new window.jspdf.jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
    var periodoTxt = nomeMes(f.mes) + ' · ' + (PERIODOS.filter(function (p) { return p[0] === f.periodo; })[0][1]);
    var titulo = modo === 'resumido' ? 'Relatório resumido' : 'Relatório detalhado';
    var y = await cabecalho(doc, titulo, periodoTxt);
    var pagar = S.usuarioNome || (S.papel === 'admin' ? 'Administrador' : '');
    var filtros = [];
    if (f.pessoa) filtros.push('Pessoa: ' + ((d.opc.pessoas.filter(function (p) { return p[0] === f.pessoa; })[0] || [])[1] || ''));
    if (f.setor) filtros.push('Setor: ' + f.setor);
    if (f.situacao !== 'todas') filtros.push('Situação: ' + (SITUACOES.filter(function (s) { return s[0] === f.situacao; })[0][1]));
    doc.setFont('helvetica', 'normal'); doc.setFontSize(8.5); doc.setTextColor(80, 80, 80);
    doc.text('Emitido por: ' + (pagar || '—') + (filtros.length ? '    Filtros: ' + filtros.join(' · ') : ''), 10, y);
    y += 4;
    var g = d.geral;
    if (modo === 'resumido') {
      var grupos = agrupar(d.escopo, 'geral');
      var body = grupos.map(function (gr) { return [gr.nome + ' (' + gr.pessoas.length + ')', ptNum(gr.total.previsto), ptNum(gr.total.pago), ptNum(gr.total.pendente), ptNum(gr.total.maior)]; });
      body.push([celula('TOTAL GERAL', estiloTotal('geral')), celula(ptNum(g.previsto), estiloTotal('geral')), celula(ptNum(g.pago), estiloTotal('geral')), celula(ptNum(g.pendente), estiloTotal('geral')), celula(ptNum(g.maior), estiloTotal('geral'))]);
      doc.autoTable(tabelaOpts(y + 2, ['Categoria', 'Previsto', 'Pago', 'Pendente', 'Pago a maior'], body, { 1: { halign: 'right' }, 2: { halign: 'right' }, 3: { halign: 'right' }, 4: { halign: 'right' } }));
      var yr = doc.lastAutoTable.finalY + 8;
      doc.setFont('helvetica', 'bold'); doc.setFontSize(11); doc.setTextColor(PETROLEO[0], PETROLEO[1], PETROLEO[2]);
      doc.text('Resumo financeiro', 10, yr);
      doc.autoTable(tabelaOpts(yr + 2, ['Indicador', 'Valor'], [
        ['Total previsto', brl(g.previsto)], ['Total pago', brl(g.pago)], ['Total pendente', brl(g.pendente)], ['Total pago a maior', brl(g.maior)]
      ], { 1: { halign: 'right' } }));
    } else {
      var rows = [];
      d.grupos.forEach(function (gr) {
        if (!gr.pessoas.length) return;
        rows.push([celula(gr.nome.toUpperCase() + ' · ' + gr.sub, estiloTotal('cat')), celula('', estiloTotal('cat')), celula('', estiloTotal('cat')), celula('', estiloTotal('cat')), celula('', estiloTotal('cat')), celula('', estiloTotal('cat'))]);
        gr.pessoas.forEach(function (p) {
          p.linhas.forEach(function (l, i) {
            rows.push([i === 0 ? celula(p.nome, { fontStyle: 'bold' }) : '', l.motivo, ptNum(l.previsto), ptNum(l.pago), ptNum(l.pendente), ptNum(l.maior)]);
          });
          rows.push([celula('Subtotal ' + p.nome, estiloTotal('pessoa')), celula('', estiloTotal('pessoa')), celula(ptNum(p.total.previsto), estiloTotal('pessoa')), celula(ptNum(p.total.pago), estiloTotal('pessoa')), celula(ptNum(p.total.pendente), estiloTotal('pessoa')), celula(ptNum(p.total.maior), estiloTotal('pessoa'))]);
        });
        rows.push([celula('Subtotal ' + gr.nome, estiloTotal('cat')), celula('', estiloTotal('cat')), celula(ptNum(gr.total.previsto), estiloTotal('cat')), celula(ptNum(gr.total.pago), estiloTotal('cat')), celula(ptNum(gr.total.pendente), estiloTotal('cat')), celula(ptNum(gr.total.maior), estiloTotal('cat'))]);
      });
      rows.push([celula('TOTAL GERAL', estiloTotal('geral')), celula('', estiloTotal('geral')), celula(ptNum(g.previsto), estiloTotal('geral')), celula(ptNum(g.pago), estiloTotal('geral')), celula(ptNum(g.pendente), estiloTotal('geral')), celula(ptNum(g.maior), estiloTotal('geral'))]);
      doc.autoTable(tabelaOpts(y + 2, ['Nome', 'Motivo e período', 'Previsto', 'Pago', 'Pendente', 'Pago a maior'], rows,
        { 0: { cellWidth: 40 }, 1: { cellWidth: 60 }, 2: { halign: 'right', cellWidth: 22 }, 3: { halign: 'right', cellWidth: 22 }, 4: { halign: 'right', cellWidth: 23 }, 5: { halign: 'right', cellWidth: 23 } }));
    }
    rodape(doc, pagar || '—');
    return doc;
  }

  async function gerarPDF(modo) {
    try { await carregarScript('libs/jspdf.umd.min.js'); await carregarScript('libs/jspdf.plugin.autotable.min.js'); }
    catch (e) { return modalMsg('Erro', '<p>Não foi possível carregar o gerador de PDF.</p>'); }
    var f = estado(), d = dados(f.mes, f);
    var conf = conferir(agrupar(d.escopo, 'geral'), d.escopo);
    if (conf.length) return modalMsg('Não emitido', '<div class="alert e"><span class="ic">!</span><div>Os subtotais não batem com o total geral. Corrija antes de emitir:<br>' + conf.map(esc).join('<br>') + '</div></div>');
    var doc = await montarPDF(modo, f, d);
    await salvarArquivo('Relatorio-' + modo + '-' + f.mes + '.pdf', doc.output('blob'));
  }

  async function exportarXLS() {
    try { await carregarScript('libs/exceljs.min.js'); }
    catch (e) { return modalMsg('Erro', '<p>Não foi possível carregar o gerador de Excel.</p>'); }
    var f = estado(), d = dados(f.mes, f);
    var conf = conferir(agrupar(d.escopo, 'geral'), d.escopo);
    if (conf.length) return modalMsg('Não emitido', '<div class="alert e"><span class="ic">!</span><div>Os subtotais não batem com o total geral. Corrija antes de emitir.</div></div>');
    var wb = new ExcelJS.Workbook(); wb.creator = (S.config && S.config.nomeHotel) || 'Escalas';
    var ws = wb.addWorksheet('Detalhado');
    ws.columns = [{ header: 'Categoria', key: 'cat', width: 22 }, { header: 'Nome', key: 'nome', width: 28 }, { header: 'Setor', key: 'setor', width: 18 }, { header: 'Motivo e período', key: 'motivo', width: 44 }, { header: 'Previsto', key: 'previsto', width: 14 }, { header: 'Pago', key: 'pago', width: 14 }, { header: 'Pendente', key: 'pendente', width: 14 }, { header: 'Pago a maior', key: 'maior', width: 14 }];
    ws.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
    ws.getRow(1).eachCell(function (c) { c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F4C5C' } }; });
    d.grupos.forEach(function (gr) {
      gr.pessoas.forEach(function (p) {
        p.linhas.forEach(function (l) { ws.addRow({ cat: gr.nome, nome: p.nome, setor: p.setor, motivo: l.motivo, previsto: l.previsto, pago: l.pago, pendente: l.pendente, maior: l.maior }); });
      });
      ws.addRow({ cat: 'Subtotal ' + gr.nome, previsto: gr.total.previsto, pago: gr.total.pago, pendente: gr.total.pendente, maior: gr.total.maior }).font = { bold: true };
    });
    ws.addRow({ cat: 'TOTAL GERAL', previsto: d.geral.previsto, pago: d.geral.pago, pendente: d.geral.pendente, maior: d.geral.maior }).font = { bold: true, color: { argb: 'FF0F4C5C' } };
    ['previsto', 'pago', 'pendente', 'maior'].forEach(function (k) { ws.getColumn(k).numFmt = '"R$ "#,##0.00'; });
    var buf = await wb.xlsx.writeBuffer();
    await salvarArquivo('Relatorio-' + f.mes + '.xlsx', new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
  }

  root.vRelatorios = vRelatorios;
  /* Testes automáticos: lê os mesmos dados da tela, sem gravar nada */
  root.relTeste = { pendencias: function (ym) { return pendencias(ym); }, dados: function (ym, f) { return dados(ym, Object.assign({ cat: 'geral', pessoa: '', setor: '', periodo: 'mes', situacao: 'todas' }, f || {})); }, gerarPDF: function (ym, modo) { return montarPDF(modo, { mes: ym, cat: 'geral', pessoa: '', setor: '', periodo: 'mes', situacao: 'todas' }, dados(ym, { cat: 'geral', pessoa: '', setor: '', periodo: 'mes', situacao: 'todas' })); } };
  root.mdlAcao = function (el) {
    var a = el.dataset.act, f = estado();
    if (a === 'mdlCat') { f.cat = el.dataset.cat; return render(); }
    if (a === 'mdlPDF') return gerarPDF(el.dataset.modo || 'resumido');
    if (a === 'mdlXLS') return exportarXLS();
    if (a === 'mdlVisao') { f.visao = el.dataset.v; return render(); }
    if (a === 'mdlVtQ') { if (S.somenteLeitura) return; UI.vtMes = f.mes; return vtPagarTodos(el.dataset.q); }
    if (a === 'mdlVtPag') { if (S.somenteLeitura) return; UI.vtMes = f.mes; return vtPagamento(el.dataset.fid); }
  };
  document.addEventListener('change', function (ev) {
    var t = ev.target, campo = t && t.dataset && t.dataset.mdl;
    if (!campo) return;
    var f = estado();
    if (campo === 'mes') { f.mes = t.value || C.hojeISO().slice(0, 7); }
    else if (campo === 'pessoa') f.pessoa = t.value;
    else if (campo === 'setor') f.setor = t.value;
    else if (campo === 'periodo') f.periodo = t.value;
    else if (campo === 'situacao') f.situacao = t.value;
    render();
  });
})(window);
