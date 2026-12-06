/* =====================================================================
   RELATÓRIO DE PAGAMENTOS (só administrador). Somente consulta, impressão e exportação.
   Lista apenas o que foi EFETIVAMENTE pago, na competência em que o pagamento foi lançado.
   Não grava nada. Previsões e pendências ficam nas abas de origem.
   ===================================================================== */
(function (root) {
  'use strict';
  var MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
  var CATS = [
    { id: 'servicos', nome: 'Serviços prestados' },
    { id: 'diaria', nome: 'Diárias' },
    { id: 'diariaAvulsa', nome: 'Diárias avulsas' },
    { id: 'vt', nome: 'Vale-transporte' }
  ];
  var INICIO = '2026-11'; // o sistema começou em novembro/2026: meses anteriores não entram em nenhum relatório
  var PETROLEO = [15, 76, 92], OURO = [212, 162, 55], CLARO = [234, 242, 244], OURO_CLARO = [248, 240, 222];

  function mdl() { return (UI.mdl = UI.mdl || {}); }
  function estado() {
    var m = mdl();
    m.rel = m.rel || { mes: C.hojeISO().slice(0, 7), cat: 'todas' };
    return m.rel;
  }
  function arred(v) { return Math.round((+v || 0) * 100) / 100; }
  function brl(v) { return 'R$ ' + servMoeda(v); }
  function nomeMes(ym) { return MESES[+ym.slice(5, 7) - 1] + ' de ' + ym.slice(0, 4); }
  function dataBR(iso) {
    if (!iso) return '—';
    var p = String(iso).slice(0, 10).split('-');
    return p.length === 3 ? p[2] + '/' + p[1] + '/' + p[0] : String(iso);
  }
  function competenciaDoc(ym) { return (S.competencias || []).find(function (c) { return c.id === ym; }) || null; }
  function encerrado(ym) { var c = competenciaDoc(ym); return !!(c && c.status === 'encerrado'); }
  function anteriorDe(ym) { var a = servMeses().filter(function (m) { return m < ym && m >= INICIO; }); return a.length ? a[a.length - 1] : ''; }

  /* Saldo antigo (de meses anteriores) que foi pago dentro deste mês. Pago primeiro no 1º lote. */
  function antPagoDoMes(c) {
    var ant = +c.ant || 0, pago = +c.pago || 0;
    return ant > 0 ? Math.min(pago, ant) : 0;
  }

  function ev(cat, pid, nome, setor, motivo, valor, data, comp, carry) {
    return { cat: cat, pid: pid, nome: nome, setor: setor || '—', motivo: motivo, valor: arred(valor), data: data || '', comp: comp, carry: !!carry };
  }

  /* Pagamentos de serviços e diárias: cada lote pago vira um lançamento datado */
  function evServicos(ym) {
    var out = [];
    servPrestadores().forEach(function (p) {
      var c = servCalc(ym, p.id) || {};
      if (!c.pagos || !c.pagos.length) return;
      var cat = grupoDe(p) === 'diaria' ? 'diaria' : 'servicos', nome = _capNome(p.nome || ''), setor = p.funcao || '';
      var antPago = antPagoDoMes(c), anterior = anteriorDe(ym);
      c.pagos.forEach(function (x, i) {
        if (!x.pago) return;
        var valor = arred(x.valorPago != null ? x.valorPago : x.valor), data = x.pagoEm || x.data || '';
        var motivo = (cat === 'diaria' ? 'Diária · ' : '') + (x.nome || '') + (x.de ? ' (dias ' + x.de + ' a ' + x.ate + ')' : '');
        if (i === 0 && antPago > 0.004 && anterior) {
          var parte = arred(Math.min(valor, antPago));
          if (parte > 0.004) out.push(ev(cat, 'p:' + p.id, nome, setor, 'Saldo de ' + nomeMes(anterior) + ' pago em ' + nomeMes(ym), parte, data, anterior, true));
          valor = arred(valor - parte);
        }
        if (valor > 0.004) out.push(ev(cat, 'p:' + p.id, nome, setor, motivo, valor, data, ym, false));
      });
    });
    return out;
  }

  /* Pagamentos de vale-transporte: cada quinzena paga (e o complemento, se houver) */
  function evVT(ym) {
    var out = [], pg = (vtDoc(ym).pagamentos) || {};
    Object.keys(pg).forEach(function (fid) {
      var f = funcPorId(fid) || {}, nome = _capNome(f.nome || ''), setor = f.setorId ? nomeSetor(f.setorId) : '';
      ['q1', 'q2'].forEach(function (q) {
        var x = pg[fid][q]; if (!x || !(+x.valor > 0)) return;
        var qn = q === 'q1' ? '1ª quinzena' : '2ª quinzena', comp = x.complemento && +x.complemento.valor > 0 ? arred(x.valor - x.complemento.valor) : arred(x.valor);
        if (comp > 0.004) out.push(ev('vt', 'v:' + fid, nome, setor, 'Vale-transporte · ' + qn, comp, x.data || '', ym, false));
        if (x.complemento && +x.complemento.valor > 0) out.push(ev('vt', 'v:' + fid, nome, setor, 'Vale-transporte · ' + qn + ' (complemento)', x.complemento.valor, x.complemento.data || x.data || '', ym, false));
      });
    });
    return out;
  }

  /* Diárias avulsas: pagamento conta na competência do dia trabalhado, na data do pagamento */
  function evAvulsas() {
    var out = [];
    (S.avulsos || []).forEach(function (a) {
      if (a.situacao !== 'pago' || !a.dataPag || !(+a.valor > 0)) return;
      /* uma pessoa = uma linha de agrupamento (pid pela pessoa, não pelo lançamento) */
      var chave = a.pessoaId || String(a.nome || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
      out.push(ev('diariaAvulsa', 'avp:' + chave, _capNome(a.nome || ''), '', (a.servico || '') + ' · trabalhado em ' + dataBR(a.dataTrab), a.valor, a.dataPag, String(a.comp || (a.dataTrab || '').slice(0, 7)), false));
    });
    return out;
  }

  /* Todos os pagamentos lançados, de todas as competências (ao vivo) */
  function eventosVivos() {
    var meses = {};
    servMeses().forEach(function (m) { if (m >= INICIO) meses[m] = true; });
    Object.keys(S.vt || {}).forEach(function (m) { if (m >= INICIO) meses[m] = true; });
    (S.avulsos || []).forEach(function (a) { var m = String(a.comp || ''); if (m >= INICIO) meses[m] = true; });
    var out = evAvulsas();
    Object.keys(meses).sort().forEach(function (m) { out = out.concat(evServicos(m), evVT(m)); });
    return out;
  }

  /* Pagamentos da competência: mês encerrado mantém os próprios lançamentos gravados no encerramento;
     saldo de mês anterior pago depois continua vinculado à competência de origem (pagamento do dia 05) */
  function eventosDoMes(ym, vivo) {
    var c = competenciaDoc(ym), todos = eventosVivos();
    if (!vivo && c && c.status === 'encerrado' && c.snapshot) {
      var proprios = (c.snapshot || []).map(function (r) { return Object.assign({}, r); });
      var carregados = todos.filter(function (r) { return r.comp === ym && r.carry; });
      return proprios.concat(carregados);
    }
    return todos.filter(function (r) { return r.comp === ym; });
  }

  function somar(rows) { return arred(rows.reduce(function (a, r) { return a + r.valor; }, 0)); }

  /* Agrupa por categoria e, dentro dela, por pessoa (ordem alfabética) */
  function agrupar(rows) {
    var out = [];
    CATS.forEach(function (c) {
      var deCat = rows.filter(function (r) { return r.cat === c.id; });
      if (!deCat.length) return;
      var pessoas = {};
      deCat.forEach(function (r) { (pessoas[r.pid] = pessoas[r.pid] || { nome: r.nome, setor: r.setor, linhas: [] }).linhas.push(r); });
      var lista = Object.keys(pessoas).map(function (k) {
        var p = pessoas[k];
        p.linhas.sort(function (a, b) { return (a.data || '').localeCompare(b.data || '') || a.motivo.localeCompare(b.motivo, 'pt-BR'); });
        p.total = somar(p.linhas); return p;
      });
      lista.sort(function (a, b) { return a.nome.localeCompare(b.nome, 'pt-BR'); });
      out.push({ cat: c.id, nome: c.nome, pessoas: lista, total: somar(deCat) });
    });
    return out;
  }

  /* Conferência: o total geral precisa ser a soma das categorias, e cada categoria a soma das pessoas */
  function conferir(todos, grupos) {
    var erros = [], geral = somar(todos);
    var soma = 0;
    grupos.forEach(function (g) {
      var sp = arred(g.pessoas.reduce(function (a, p) { return a + p.total; }, 0));
      if (Math.abs(sp - g.total) > 0.01) erros.push(g.nome + ': subtotal das pessoas não confere');
      soma += g.total;
    });
    if (Math.abs(arred(soma) - geral) > 0.01) erros.push('Total geral não confere com as categorias');
    return erros;
  }

  function dados(ym, f) {
    var todos = eventosDoMes(ym, false);
    var escopo = f.cat && f.cat !== 'todas' ? todos.filter(function (r) { return r.cat === f.cat; }) : todos;
    var porCat = {};
    CATS.forEach(function (c) { porCat[c.id] = somar(todos.filter(function (r) { return r.cat === c.id; })); });
    var grupos = agrupar(escopo);
    return { todos: todos, escopo: escopo, porCat: porCat, total: somar(todos), grupos: grupos, erros: conferir(escopo, grupos) };
  }

  /* ---------- Encerramento (somente administrador) ---------- */
  function fotografia(ym) {
    return eventosVivos().filter(function (r) { return r.comp === ym && !r.carry; }).map(function (r) { return Object.assign({}, r); });
  }
  async function encerrarMes(ym) {
    var d = dados(ym, { cat: 'todas' });
    if (d.erros.length) return modalMsg('Não é possível encerrar', '<div class="alert e"><span class="ic">!</span><div>Corrija antes:<br>' + d.erros.map(esc).join('<br>') + '</div></div>');
    var corpo = '<p>Ao encerrar <b>' + esc(nomeMes(ym)) + '</b>, nenhum serviço, diária, VT ou escala desse mês poderá mais ser alterado. Só o administrador pode reabrir.</p>' +
      '<p><b>Total pago no mês:</b> ' + brl(d.total) + ' (serviços ' + brl(d.porCat.servicos) + ' · diárias ' + brl(d.porCat.diaria) + ' · VT ' + brl(d.porCat.vt) + ')</p>';
    var ok = await modalMsg('Encerrar ' + esc(nomeMes(ym)), corpo, [{ t: 'Cancelar', v: false }, { t: 'Encerrar mês', c: 'pri', v: true }]);
    if (!ok) return;
    var atual = competenciaDoc(ym) || {}, agora = new Date().toISOString(), por = S.usuarioNome || 'Administrador';
    try {
      await Store.set('competencias', ym, Object.assign({}, atual, {
        status: 'encerrado', em: agora, por: por, snapshot: fotografia(ym),
        historico: (atual.historico || []).concat([{ em: agora, por: por, total: d.total }])
      }));
      toast(nomeMes(ym) + ' encerrado.');
    } catch (e) { if (e && e.message !== 'perm' && e.message !== 'ro') toast('Não foi possível encerrar. Tente de novo.'); }
  }
  async function reabrirMes(ym) {
    var ok = await modalMsg('Reabrir ' + esc(nomeMes(ym)), '<p>Os lançamentos desse mês voltam a poder ser alterados. O histórico do encerramento fica guardado.</p>', [{ t: 'Cancelar', v: false }, { t: 'Reabrir', c: 'danger', v: true }]);
    if (!ok) return;
    var atual = competenciaDoc(ym) || {};
    try {
      await Store.set('competencias', ym, Object.assign({}, atual, { status: 'aberto', snapshot: null, reabertoEm: new Date().toISOString(), reabertoPor: S.usuarioNome || 'Administrador' }));
      toast(nomeMes(ym) + ' reaberto.');
    } catch (e) { if (e && e.message !== 'perm' && e.message !== 'ro') toast('Não foi possível reabrir. Tente de novo.'); }
  }

  /* ---------- Tela ---------- */
  function vRelatorios() {
    var f = estado(), ym = f.mes, d = dados(ym, f), fechado = encerrado(ym), c = competenciaDoc(ym);
    var css = '.rl{max-width:760px;margin:0 auto}' +
      '.rl-top{display:flex;justify-content:space-between;align-items:flex-end;flex-wrap:wrap;gap:10px;margin-bottom:12px}' +
      '.rl-kpis{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:12px}' +
      '.rl-kpi{background:var(--card,#fff);border:1px solid var(--line);border-radius:12px;padding:12px;border-top:3px solid #0f4c5c;min-width:0}' +
      '.rl-kpi small{display:block;color:var(--muted,#64748b);font-size:12px;text-transform:uppercase;letter-spacing:.3px}' +
      '.rl-kpi b{display:block;font-size:20px;color:#0f4c5c;margin-top:4px;overflow-wrap:anywhere}' +
      '.rl-kpi.total{grid-column:1 / -1;background:#0f4c5c;border-top-color:#d4a237}.rl-kpi.total small{color:#e6eef0}.rl-kpi.total b{color:#f5d68a;font-size:26px}' +
      '.rl-tabs{display:flex;gap:6px;overflow-x:auto;margin-bottom:12px;padding-bottom:2px}' +
      '.rl-tab{flex:0 0 auto;padding:9px 12px;border-radius:10px;border:1px solid var(--line);background:var(--card,#fff);font-weight:700;cursor:pointer;color:inherit;font-size:14px}' +
      '.rl-tab.on{background:#0f4c5c;color:#fff;border-color:#0f4c5c;box-shadow:inset 0 -3px 0 #d4a237}' +
      '.rl-card{background:var(--card,#fff);border:1px solid var(--line);border-radius:14px;padding:12px;margin-bottom:12px;min-width:0}' +
      '.rl-sec{display:flex;justify-content:space-between;align-items:baseline;gap:8px;border-bottom:2px solid #d4a237;padding-bottom:6px;margin-bottom:6px;flex-wrap:wrap}' +
      '.rl-sec b{color:#0f4c5c;font-size:16px}' +
      '.rl-pessoa{border-bottom:1px solid var(--line);padding:8px 0}' +
      '.rl-pessoa-h{display:flex;justify-content:space-between;gap:8px;font-weight:700}' +
      '.rl-linha{display:grid;grid-template-columns:78px 1fr auto;gap:8px;padding:4px 0 4px 8px;font-size:13px;align-items:baseline}' +
      '.rl-linha small{color:var(--muted,#64748b)}' +
      '.rl-linha span{white-space:nowrap;text-align:right}' +
      '.rl-tot{display:flex;justify-content:space-between;gap:8px;padding:8px 0;font-weight:700;color:#0f4c5c;flex-wrap:wrap}' +
      '.rl-geral{display:flex;justify-content:space-between;gap:8px;background:#0f4c5c;color:#fff;border-radius:14px;padding:12px 14px;border-bottom:4px solid #d4a237;margin-bottom:12px;flex-wrap:wrap}' +
      '.rl-geral b{color:#f5d68a;font-size:18px}' +
      '.rl-exp{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:10px}' +
      '.rl-exp .btn{width:100%}' +
      '.rl select,.rl input[type=month]{padding:9px 10px;border:1px solid var(--line);border-radius:10px;background:var(--card,#fff);color:inherit;font-size:15px;min-width:0}' +
      '@media (max-width:520px){.rl-kpi b{font-size:17px}.rl-linha{grid-template-columns:70px 1fr auto}}';

    var h = '<style>' + css + '</style><div class="rl">';
    h += '<div class="rl-top"><div><h1>Relatórios</h1><p class="sub" style="margin:0">Pagamentos efetivamente realizados em ' + esc(nomeMes(ym)) + '</p></div>' +
      '<input type="month" data-mdl="mes" value="' + esc(ym) + '" style="max-width:190px"></div>';

    h += '<div class="rl-card"><div class="rl-sec"><b>Fechamento do mês</b></div><p class="small" style="margin:0 0 8px">' +
      (fechado ? '<b>Encerrado</b> em ' + esc(c && c.em ? dataBR(c.em) : '—') + ' por ' + esc((c && c.por) || '—') + '. Lançamentos bloqueados.' : '<b>Aberto</b>. Os lançamentos podem ser alterados.') + '</p>' +
      (!ehAdmin() ? '' : '<div class="rl-exp" style="grid-template-columns:1fr">' + (fechado ? '<button class="btn" data-act="mdlReabrir" data-m="' + esc(ym) + '">Reabrir mês</button>' : '<button class="btn pri" data-act="mdlEncerrar" data-m="' + esc(ym) + '">Encerrar mês</button>') + '</div>') + '</div>';

    // Principais totais: apenas o que foi pago
    var t = d.todos.length ? d.porCat : { servicos: 0, diaria: 0, diariaAvulsa: 0, vt: 0 };
    h += '<div class="rl-kpis">' +
      '<div class="rl-kpi total"><small>Total pago no mês</small><b>' + brl(d.total) + '</b></div>' +
      '<div class="rl-kpi"><small>Serviços prestados</small><b>' + brl(t.servicos) + '</b></div>' +
      '<div class="rl-kpi"><small>Diárias</small><b>' + brl(t.diaria) + '</b></div>' +
      '<div class="rl-kpi"><small>Diárias avulsas</small><b>' + brl(t.diariaAvulsa) + '</b></div>' +
      '<div class="rl-kpi"><small>Vale-transporte</small><b>' + brl(t.vt) + '</b></div>' +
      '</div>';

    h += '<div class="rl-tabs"><button class="rl-tab' + (f.cat === 'todas' ? ' on' : '') + '" data-act="mdlCat" data-cat="todas">Todos</button>' +
      CATS.map(function (c) { return '<button class="rl-tab' + (f.cat === c.id ? ' on' : '') + '" data-act="mdlCat" data-cat="' + c.id + '">' + esc(c.nome) + '</button>'; }).join('') + '</div>';

    if (!d.grupos.length) {
      h += '<div class="rl-card"><p class="small muted" style="margin:0">Nenhum pagamento registrado neste mês' + (f.cat === 'todas' ? '' : ' nesta categoria') + '.</p></div>';
    }
    d.grupos.forEach(function (gr) {
      h += '<div class="rl-card"><div class="rl-sec"><b>' + esc(gr.nome) + '</b><span class="small muted">' + gr.pessoas.length + ' pessoa(s)</span></div>';
      gr.pessoas.forEach(function (p) {
        h += '<div class="rl-pessoa"><div class="rl-pessoa-h"><span>' + esc(p.nome) + (p.setor && p.setor !== '—' ? ' <span class="small muted" style="font-weight:400">· ' + esc(p.setor) + '</span>' : '') + '</span><span>' + brl(p.total) + '</span></div>' +
          p.linhas.map(function (l) {
            return '<div class="rl-linha"><small>' + esc(dataBR(l.data)) + '</small><div>' + esc(l.motivo) + '</div><span>' + brl(l.valor) + '</span></div>';
          }).join('') + '</div>';
      });
      h += '<div class="rl-tot"><span>Subtotal ' + esc(gr.nome) + '</span><span>' + brl(gr.total) + '</span></div></div>';
    });
    if (d.todos.length) {
      h += '<div class="rl-geral"><span>Total pago · ' + esc(f.cat === 'todas' ? 'todas as categorias' : CATS.filter(function (c) { return c.id === f.cat; })[0].nome) + '</span><b>' + brl(f.cat === 'todas' ? d.total : somar(d.escopo)) + '</b></div>';
    }
    if (d.erros.length) h += '<div class="rl-card" style="background:#fee2e2;color:#991b1b"><b>Atenção:</b> ' + d.erros.map(esc).join('<br>') + '</div>';

    h += '<div class="rl-card"><div class="rl-sec"><b>Emitir</b></div><p class="small muted" style="margin:0 0 6px">Somente pagamentos efetivamente realizados nesta competência.</p>' +
      '<div class="rl-exp"><button class="btn pri" data-act="mdlPDF" data-modo="resumido">PDF resumido</button><button class="btn pri" data-act="mdlPDF" data-modo="detalhado">PDF detalhado</button><button class="btn" data-act="mdlXLS" style="grid-column:1 / -1">Excel</button></div></div>';
    return h + '</div>';
  }

  /* ---------- Impressão (A4) ---------- */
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
  function celula(txt, estilo) { return { content: txt, styles: estilo || {} }; }
  function tabelaOpts(startY, head, body, colunas) {
    return { startY: startY, margin: { left: 10, right: 10 }, head: [head], body: body, theme: 'grid', tableWidth: 190,
      headStyles: { fillColor: PETROLEO, textColor: [255, 255, 255], fontSize: 8.5, cellPadding: 1.8 },
      styles: { font: 'helvetica', fontSize: 8.5, cellPadding: 1.8, lineColor: [215, 225, 228], lineWidth: 0.1, textColor: [30, 30, 30] },
      columnStyles: colunas };
  }

  async function montarPDF(modo, f, d) {
    var doc = new window.jspdf.jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
    var titulo = modo === 'resumido' ? 'Relatório de pagamentos · resumo' : 'Relatório de pagamentos · detalhado';
    var y = await cabecalho(doc, titulo, nomeMes(f.mes));
    var emitidoPor = S.usuarioNome || (S.papel === 'admin' ? 'Administrador' : '—');
    doc.setFont('helvetica', 'normal'); doc.setFontSize(8.5); doc.setTextColor(80, 80, 80);
    doc.text('Emitido por: ' + emitidoPor + '   ·   Somente pagamentos efetivamente realizados nesta competência', 10, y);
    y += 4;
    var resumo = CATS.map(function (c) { return [c.nome, brl(d.porCat[c.id] || 0)]; }).concat([['TOTAL PAGO NO MÊS', brl(d.total)]]);
    doc.autoTable(tabelaOpts(y + 2, ['Categoria', 'Pago no mês'], resumo.map(function (r, i) {
      return i === resumo.length - 1 ? [celula(r[0], { fontStyle: 'bold', fillColor: PETROLEO, textColor: [255, 255, 255] }), celula(r[1], { fontStyle: 'bold', fillColor: PETROLEO, textColor: [255, 255, 255], halign: 'right' })] : [r[0], { content: r[1], styles: { halign: 'right' } }];
    }), {}));
    y = doc.lastAutoTable.finalY + 6;
    if (modo === 'detalhado') {
      var rows = [];
      d.grupos.forEach(function (gr) {
        rows.push([celula(gr.nome.toUpperCase(), { fontStyle: 'bold', fillColor: OURO_CLARO, textColor: PETROLEO }), celula('', { fillColor: OURO_CLARO }), celula('', { fillColor: OURO_CLARO }), celula('', { fillColor: OURO_CLARO })]);
        gr.pessoas.forEach(function (p) {
          p.linhas.forEach(function (l, i) {
            rows.push([i === 0 ? celula(p.nome, { fontStyle: 'bold' }) : '', dataBR(l.data), l.motivo, { content: brl(l.valor), styles: { halign: 'right' } }]);
          });
          rows.push([celula('Subtotal ' + p.nome, { fontStyle: 'bold', fillColor: CLARO, textColor: PETROLEO }), celula('', { fillColor: CLARO }), celula('', { fillColor: CLARO }), celula(brl(p.total), { fontStyle: 'bold', fillColor: CLARO, textColor: PETROLEO, halign: 'right' })]);
        });
        rows.push([celula('Subtotal ' + gr.nome, { fontStyle: 'bold', fillColor: OURO_CLARO, textColor: PETROLEO }), celula('', { fillColor: OURO_CLARO }), celula('', { fillColor: OURO_CLARO }), celula(brl(gr.total), { fontStyle: 'bold', fillColor: OURO_CLARO, textColor: PETROLEO, halign: 'right' })]);
      });
      if (rows.length) {
        doc.autoTable(tabelaOpts(y, ['Nome', 'Data', 'Motivo', 'Valor pago'], rows,
          { 0: { cellWidth: 45 }, 1: { cellWidth: 22 }, 2: { cellWidth: 80 }, 3: { cellWidth: 43 } }));
      }
    }
    rodape(doc, emitidoPor);
    return doc;
  }

  async function gerarPDF(modo) {
    try { await carregarScript('libs/jspdf.umd.min.js'); await carregarScript('libs/jspdf.plugin.autotable.min.js'); }
    catch (e) { return modalMsg('Erro', '<p>Não foi possível carregar o gerador de PDF.</p>'); }
    var f = estado(), d = dados(f.mes, { cat: 'todas' });
    var doc = await montarPDF(modo, f, d);
    await salvarArquivo('Relatorio-pagamentos-' + modo + '-' + f.mes + '.pdf', doc.output('blob'));
  }

  async function exportarXLS() {
    try { await carregarScript('libs/exceljs.min.js'); }
    catch (e) { return modalMsg('Erro', '<p>Não foi possível carregar o gerador de Excel.</p>'); }
    var f = estado(), d = dados(f.mes, { cat: 'todas' });
    var wb = new ExcelJS.Workbook(); wb.creator = (S.config && S.config.nomeHotel) || 'Escalas';
    var ws = wb.addWorksheet('Pagamentos');
    ws.columns = [{ header: 'Categoria', key: 'cat', width: 22 }, { header: 'Nome', key: 'nome', width: 28 }, { header: 'Setor', key: 'setor', width: 18 }, { header: 'Data do pagamento', key: 'data', width: 18 }, { header: 'Motivo', key: 'motivo', width: 44 }, { header: 'Valor pago', key: 'valor', width: 16 }];
    ws.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
    ws.getRow(1).eachCell(function (c) { c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F4C5C' } }; });
    d.grupos.forEach(function (gr) {
      gr.pessoas.forEach(function (p) {
        p.linhas.forEach(function (l) { ws.addRow({ cat: gr.nome, nome: p.nome, setor: p.setor, data: dataBR(l.data), motivo: l.motivo, valor: l.valor }); });
      });
      ws.addRow({ cat: 'Subtotal ' + gr.nome, valor: gr.total }).font = { bold: true };
    });
    ws.addRow({ cat: 'TOTAL PAGO NO MÊS', valor: d.total }).font = { bold: true, color: { argb: 'FF0F4C5C' } };
    ws.getColumn('valor').numFmt = '"R$ "#,##0.00';
    var buf = await wb.xlsx.writeBuffer();
    await salvarArquivo('Relatorio-pagamentos-' + f.mes + '.xlsx', new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
  }

  root.vRelatorios = vRelatorios;
  /* Testes: lê os mesmos dados da tela, sem gravar nada */
  root.relTeste = {
    dados: function (ym, f) { return dados(ym, Object.assign({ cat: 'todas' }, f || {})); },
    gerarPDF: function (ym, modo) { return montarPDF(modo, { mes: ym, cat: 'todas' }, dados(ym, { cat: 'todas' })); }
  };
  root.mdlAcao = function (el) {
    var a = el.dataset.act, f = estado();
    if (a === 'mdlCat') { f.cat = el.dataset.cat; return render(); }
    if (a === 'mdlPDF') return gerarPDF(el.dataset.modo || 'resumido');
    if (a === 'mdlXLS') return exportarXLS();
    if (a === 'mdlEncerrar') return encerrarMes(el.dataset.m);
    if (a === 'mdlReabrir') return reabrirMes(el.dataset.m);
  };
  document.addEventListener('change', function (ev) {
    var t = ev.target;
    if (!t || !t.dataset || t.dataset.mdl !== 'mes') return;
    estado().mes = t.value || C.hojeISO().slice(0, 7);
    render();
  });
})(window);
