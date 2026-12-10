/* =====================================================================
   DIÁRIAS AVULSAS (aba Diaristas, somente administrador).
   Pessoas sem cadastro: não entram na escala, no VT nem no cadastro de prestadores.
   Cada lançamento: nome, serviço, data trabalhada (define a competência), valor,
   situação (pago/pendente), data do pagamento e observação.
   ===================================================================== */
(function (root) {
  'use strict';
  var MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
  var salvando = false;

  function av() { return (UI.av = UI.av || { hist: false }); }
  function dBR(iso) { if (!iso) return '—'; var p = String(iso).slice(0, 10).split('-'); return p.length === 3 ? p[2] + '/' + p[1] + '/' + p[0] : String(iso); }
  function nomeMesAv(ym) { return MESES[+ym.slice(5, 7) - 1] + ' de ' + ym.slice(0, 4); }
  function brlAv(v) { return 'R$ ' + servMoeda(v); }
  function mesFechado(ym) { return (S.competencias || []).some(function (c) { return c.id === ym && c.status === 'encerrado'; }); }
  function todas() { return (S.avulsos || []).slice(); }
  function doMes(ym) { return todas().filter(function (a) { return a.comp === ym; }); }
  function ordena(lista) {
    return lista.sort(function (a, b) { return (a.dataTrab || '').localeCompare(b.dataTrab || '') || a.nome.localeCompare(b.nome, 'pt-BR'); });
  }
  function pagoEm(a) { return a.situacao === 'pago'; }
  function normAv(t) { return String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim(); }
  /* Identificador da pessoa: pessoaId (quando existe) ou o nome normalizado (lançamentos antigos) */
  function chavePessoa(a) { return a.pessoaId || normAv(a.nome); }
  /* Diaristas cadastrados (prestadores da modalidade diária), avulsos já usados e opção de nova pessoa */
  function cadastrados() {
    return (S.prestadores || []).filter(function (p) { return (p && (p.modalidade || 'diaria')) === 'diaria' && p.nome; })
      .sort(function (x, y) { return String(x.nome).localeCompare(String(y.nome), 'pt-BR'); });
  }
  function opcoesPessoa() {
    var h = '<option value="">— Nova pessoa —</option>';
    var cad = cadastrados(), nomesCad = {};
    if (cad.length) {
      h += '<optgroup label="Diaristas cadastrados">' + cad.map(function (p) { nomesCad[normAv(p.nome)] = true; return '<option value="pr:' + esc(p.id) + '">' + esc(p.nome) + '</option>'; }).join('') + '</optgroup>';
    }
    var avs = nomesUsados().filter(function (n) { return !nomesCad[normAv(n)]; });
    if (avs.length) {
      h += '<optgroup label="Avulsos já usados">' + avs.map(function (n) { return '<option value="av:' + esc(n) + '">' + esc(n) + '</option>'; }).join('') + '</optgroup>';
    }
    return h;
  }

  function nomesUsados() {
    var m = {};
    todas().forEach(function (a) { var k = normAv(a.nome); if (k && !m[k]) m[k] = String(a.nome).trim(); });
    return Object.keys(m).map(function (k) { return m[k]; }).sort(function (x, y) { return x.localeCompare(y, 'pt-BR'); });
  }

  /* Agrupa os lançamentos por pessoa (identificador único, não pelo nome solto) */
  function resumoPessoas(lista) {
    var m = {};
    lista.forEach(function (a) {
      var k = chavePessoa(a);
      var p = m[k] = m[k] || { key: k, nome: String(a.nome || '').trim(), pix: '', linhas: [] };
      if (a.pix) p.pix = a.pix;
      p.linhas.push(a);
    });
    return Object.keys(m).map(function (k) {
      var p = m[k];
      p.linhas.sort(function (x, y) { return (x.dataTrab || '').localeCompare(y.dataTrab || ''); });
      p.total = p.linhas.reduce(function (s, a) { return s + (+a.valor || 0); }, 0);
      p.pend = p.linhas.reduce(function (s, a) { return s + (pagoEm(a) ? 0 : (+a.valor || 0)); }, 0);
      return p;
    }).sort(function (x, y) { return x.nome.localeCompare(y.nome, 'pt-BR'); });
  }

  /* Texto para colar no WhatsApp: uma seção por pessoa, com os dias e o total */
  function textoWhatsApp(ym) {
    var lista = doMes(ym), pessoas = resumoPessoas(lista);
    var linhas = ['*Diárias avulsas · ' + nomeMesAv(ym) + '*', ''];
    pessoas.forEach(function (p) {
      linhas.push('*' + p.nome + '* — ' + p.linhas.length + ' dia(s) — ' + brlAv(p.total) + (p.pend > 0 ? ' (pendente ' + brlAv(p.pend) + ')' : ''));
      if (p.pix) linhas.push('   Pix: ' + p.pix);
      p.linhas.forEach(function (a) { linhas.push('   ' + dBR(a.dataTrab) + ' · ' + (a.servico || 'diária') + ' · ' + brlAv(a.valor) + (pagoEm(a) ? ' (pago ' + dBR(a.dataPag) + ')' : ' (pendente)')); });
      linhas.push('');
    });
    var tot = lista.reduce(function (s, a) { return s + (+a.valor || 0); }, 0), pago = lista.reduce(function (s, a) { return s + (pagoEm(a) ? (+a.valor || 0) : 0); }, 0);
    linhas.push('*Total:* ' + brlAv(tot) + ' (pago ' + brlAv(pago) + ' · pendente ' + brlAv(tot - pago) + ')');
    return linhas.join('\n');
  }

  function copiarWhatsApp() {
    var txt = textoWhatsApp(UI.servMes);
    var fallback = function () {
      var w = abrirModal('<div class="mh">Texto para WhatsApp</div><div class="mbd"><p class="small muted">Selecione tudo e copie.</p><textarea id="avTxt" style="width:100%;min-height:220px;font-size:13px">' + esc(txt) + '</textarea></div><div class="mf"><button class="btn pri" data-av="cancelar">Fechar</button></div>');
      w.querySelector('[data-av="cancelar"]').onclick = function () { fecharModal(w); };
      var ta = w.querySelector('#avTxt'); ta.focus(); ta.select();
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(txt).then(function () { toast('Texto copiado. Cole no WhatsApp.'); }, fallback);
    } else fallback();
  }

  /* Bloco exibido dentro da aba Diaristas: resumo, busca, filtros e lista agrupada por pessoa */
  var CORES = { teal: '#0f4c5c', ouro: '#8a6414', pendFundo: '#fdf3dc', parcFundo: '#e7f1f4', pagoFundo: '#e3f3ec', borda: '#e5e7eb', suave: '#f6f8f9' };
  function setorDe(key) {
    if (String(key).indexOf('pr:') !== 0) return 'Sem cadastro';
    var p = (S.prestadores || []).find(function (x) { return 'pr:' + x.id === key; });
    if (!p) return 'Cadastrado';
    return (typeof nomeSetor === 'function' && p.setorId && nomeSetor(p.setorId)) || (p.funcao || 'Diarista cadastrado');
  }
  function situacaoPessoa(p) {
    var pagas = p.linhas.filter(pagoEm).length;
    if (pagas === 0) return 'pend';
    if (pagas === p.linhas.length) return 'pago';
    return 'parc';
  }
  var ROTULO_SIT = { pend: ['Pendente', CORES.pendFundo, CORES.ouro], parc: ['Parcial', CORES.parcFundo, CORES.teal], pago: ['Pago', CORES.pagoFundo, CORES.teal] };
  function badge(sit) { var r = ROTULO_SIT[sit]; return '<span style="background:' + r[1] + ';color:' + r[2] + ';border-radius:999px;padding:2px 9px;font-size:12px;font-weight:700;white-space:nowrap">' + r[0] + '</span>'; }
  function tile(rotulo, valor, cor) {
    return '<div style="background:' + CORES.suave + ';border:1px solid ' + CORES.borda + ';border-radius:10px;padding:9px 10px;min-width:0"><div class="small muted" style="font-size:12px">' + rotulo + '</div><div style="font-weight:700;font-size:16px;color:' + (cor || '#1f2937') + ';white-space:nowrap;overflow:hidden;text-overflow:ellipsis">' + valor + '</div></div>';
  }
  function bloco() {
    var ym = UI.servMes, hist = av().hist, filtro = av().filtro || 'todos';
    var lista = ordena(hist ? todas() : doMes(ym)), fechado = mesFechado(ym), adm = ehAdmin();
    var pessoas = resumoPessoas(lista).map(function (p) { p.sit = situacaoPessoa(p); p.setor = setorDe(p.key); p.pagoV = p.total - p.pend; p.busca = normAv(p.nome); return p; });
    var totalL = lista.reduce(function (s, a) { return s + (+a.valor || 0); }, 0), totalP = lista.reduce(function (s, a) { return s + (pagoEm(a) ? (+a.valor || 0) : 0); }, 0);
    var abertos = av().abertos || {};
    var visiveis = pessoas.filter(function (p) { return filtro === 'todos' || p.sit === filtro; });
    var h = '<section class="card mb" id="avulsasBloco" style="padding:14px">';
    /* cabeçalho */
    h += '<div style="display:flex;align-items:flex-start;gap:10px;flex-wrap:wrap">';
    h += '<div style="flex:1;min-width:180px"><div style="font-weight:800;font-size:17px;color:' + CORES.teal + '">Diárias avulsas</div><div class="small muted">' + (hist ? 'Histórico completo' : nomeMesAv(ym)) + ' · pessoas sem cadastro e cadastrados</div></div>';
    h += '<div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap">';
    if (adm && !fechado && !hist) h += '<button class="btn pri" data-act="avulNovo" style="font-weight:700">+ Nova diária</button>';
    h += '<details class="av-menu" style="position:relative"><summary class="btn" style="list-style:none;cursor:pointer;padding:6px 12px" aria-label="Mais opções">⋯</summary>';
    h += '<div style="position:absolute;right:0;top:calc(100% + 4px);background:#fff;border:1px solid ' + CORES.borda + ';border-radius:10px;box-shadow:0 8px 24px rgba(0,0,0,.12);padding:6px;min-width:210px;z-index:5;display:grid;gap:2px">';
    h += '<button class="btn" data-act="avulHist" style="text-align:left">' + (hist ? 'Só este mês' : 'Consultar histórico') + '</button>';
    h += '<button class="btn" data-act="avulCopiar" style="text-align:left">Copiar relação para WhatsApp</button>';
    if (adm && !fechado && !hist) h += '<button class="btn" data-act="avulNovo" style="text-align:left">Lançar nova diária</button>';
    h += '</div></details></div></div>';
    /* resumo */
    h += '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(118px,1fr));gap:8px;margin-top:12px">';
    h += tile('Diaristas', pessoas.length) + tile('Diárias', lista.filter(function (a) { return !a.adiant; }).length) + tile('Total lançado', brlAv(totalL)) + tile('Pago', brlAv(totalP), CORES.teal) + tile('Pendente', brlAv(totalL - totalP), CORES.ouro);
    h += '</div>';
    if (!lista.length) {
      h += '<p class="small muted" style="margin:12px 0 0">Nenhuma diária avulsa ' + (hist ? 'lançada.' : 'nesta competência.') + '</p></section>';
      return h;
    }
    /* busca e filtros */
    h += '<div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-top:12px">';
    h += '<input id="avBusca" type="search" placeholder="Buscar por nome" autocomplete="off" style="flex:1;min-width:160px;padding:8px 10px;border:1px solid ' + CORES.borda + ';border-radius:8px">';
    h += '<div style="display:flex;gap:6px;flex-wrap:wrap">';
    [['todos', 'Todos'], ['pend', 'Pendentes'], ['parc', 'Parciais'], ['pago', 'Pagos']].forEach(function (f) {
      var on = filtro === f[0];
      h += '<button class="btn sm' + (on ? ' pri' : '') + '" data-act="avulFiltro" data-id="' + f[0] + '">' + f[1] + '</button>';
    });
    h += '</div></div>';
    /* lista por pessoa, em ordem alfabética */
    h += '<div id="avLista" style="margin-top:10px">';
    if (!visiveis.length) h += '<p class="small muted" style="margin:8px 0">Nenhuma pessoa neste filtro.</p>';
    visiveis.forEach(function (p) {
      h += '<details class="av-p" data-key="' + esc(p.key) + '" data-busca="' + esc(p.busca) + '"' + (abertos[p.key] ? ' open' : '') + ' style="border:1px solid ' + CORES.borda + ';border-radius:10px;margin-top:8px;background:#fff">';
      h += '<summary style="list-style:none;cursor:pointer;padding:10px 12px;display:grid;grid-template-columns:minmax(0,1fr) auto;gap:4px 10px;align-items:center">';
      h += '<div style="min-width:0"><div style="font-weight:700;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' + esc(p.nome) + '</div><div class="small muted">' + esc(p.setor) + ' · ' + p.linhas.filter(function (a) { return !a.adiant; }).length + ' diária(s)</div></div>';
      h += '<div style="text-align:right"><div style="font-weight:800;color:' + CORES.teal + '">' + brlAv(p.total) + '</div>' + badge(p.sit) + '</div>';
      h += '</summary>';
      h += '<div style="border-top:1px solid ' + CORES.borda + ';padding:6px 12px 12px">';
      p.linhas.forEach(function (a) {
        var sitTxt = pagoEm(a) ? '<span style="color:' + CORES.teal + ';font-weight:700">Pago ' + dBR(a.dataPag) + '</span>' : '<span style="color:' + CORES.ouro + ';font-weight:700">Pendente</span>';
        var acoes = '';
        if (adm && !fechado) {
          acoes += pagoEm(a) ? '<button class="btn sm" data-act="avulDesfazer" data-id="' + esc(a.id) + '">Desfazer</button>' : '<button class="btn sm pri" data-act="avulBaixa" data-id="' + esc(a.id) + '">Dar baixa</button>';
          acoes += '<button class="btn sm" data-act="avulEditar" data-id="' + esc(a.id) + '">Editar</button>';
          acoes += '<button class="btn sm danger" data-act="avulExcluir" data-id="' + esc(a.id) + '">Excluir</button>';
        }
        if (pagoEm(a)) acoes += '<button class="btn sm" data-act="avulRecibo" data-id="' + esc(a.id) + '">Recibo</button>';
        h += '<div style="display:grid;gap:6px;padding:8px 0;border-top:1px dashed ' + CORES.borda + '">';
        h += '<div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap"><span><b>' + dBR(a.dataTrab) + '</b> · ' + esc(a.servico || 'diária') + (a.obs ? ' <span class="small muted">· ' + esc(a.obs) + '</span>' : '') + '</span><span style="white-space:nowrap"><b>' + (a.adiant ? '− ' + brlAv(-a.valor) : brlAv(a.valor)) + '</b> · ' + sitTxt + '</span></div>';
        if (acoes) h += '<div style="display:flex;gap:6px;flex-wrap:wrap">' + acoes + '</div>';
        h += '</div>';
      });
      h += '<div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;align-items:center;border-top:1px solid ' + CORES.borda + ';padding-top:8px;margin-top:4px">';
      h += '<div class="small"><span>Pago: <b>' + brlAv(p.pagoV) + '</b></span> · ' + (p.pend < 0 ? '<span style="color:' + CORES.teal + '">Adiantado a descontar: <b>' + brlAv(-p.pend) + '</b></span>' : '<span style="color:' + CORES.ouro + '">Saldo pendente: <b>' + brlAv(p.pend) + '</b></span>') + (p.pix ? '<div class="small muted">Pix: ' + esc(p.pix) + '</div>' : '') + '</div>';
      h += '<div style="display:flex;gap:6px;flex-wrap:wrap">';
      if (adm && !fechado && p.pend > 0) h += '<button class="btn sm pri" data-act="avulPagarPessoa" data-id="' + esc(p.key) + '">Registrar pagamento</button>';
      if (adm && !fechado && !hist) h += '<button class="btn sm" data-act="avulAdiant" data-id="' + esc(p.key) + '">+ Adiantamento</button>';
      if (adm && !fechado && !hist) h += '<button class="btn sm" data-act="avulNovo">+ Diária</button>';
      h += '</div></div></div></details>';
    });
    h += '</div></section>';
    return h;
  }

  function campo(id, rotulo, tipo, valor, extra) {
    return '<label class="small" style="display:block;margin-bottom:8px">' + rotulo + '<input id="' + id + '" type="' + tipo + '" value="' + esc(valor == null ? '' : valor) + '" style="width:100%;margin-top:3px" ' + (extra || '') + '></label>';
  }

  /* Formulário de novo lançamento / edição */
  function formulario(a) {
    a = a || {};
    var pago = a.situacao === 'pago';
    var html = '<div class="mh">' + (a.id ? 'Editar diária avulsa' : '+ Diária avulsa') + '</div><div class="mbd">' +
      (a.id ? '' : '<label class="small" style="display:block;margin-bottom:8px">Pessoa<select id="avPessoaSel" style="width:100%;margin-top:3px">' + opcoesPessoa() + '</select></label>') +
      campo('avNome', 'Nome da pessoa', 'text', a.nome || '', 'maxlength="80" list="avNomes" autocomplete="off"') +
      '<datalist id="avNomes">' + nomesUsados().map(function (n) { return '<option value="' + esc(n) + '">'; }).join('') + '</datalist>' +
      '<div id="avPessoa" class="small muted" style="margin:-4px 0 8px;min-height:16px"></div>' +
      campo('avPix', 'Chave Pix da pessoa (opcional)', 'text', a.pix || '', 'maxlength="120"') +
      campo('avServico', 'Serviço realizado', 'text', a.servico || '', 'maxlength="120" placeholder="Ex.: limpeza da piscina"') +
      (a.id ? campo('avDataTrab', 'Data trabalhada', 'date', a.dataTrab || C.hojeISO()) :
        '<div class="small" style="margin-bottom:8px">Datas trabalhadas<div style="display:flex;gap:6px;margin-top:3px"><input id="avDataTrab" type="date" value="' + C.hojeISO() + '" style="flex:1;min-width:0"><button type="button" class="btn sm" data-av="addData">+ Dia</button></div><div id="avDatas" class="small" style="margin-top:6px;display:flex;flex-wrap:wrap;gap:6px"></div></div>') +
      campo('avValor', 'Valor da diária (R$)', 'number', a.valor != null ? a.valor : '', 'min="0" step="0.01" inputmode="decimal"') +
      '<label class="small" style="display:block;margin-bottom:8px">Situação<select id="avSit" style="width:100%;margin-top:3px"><option value="pendente"' + (pago ? '' : ' selected') + '>Pendente</option><option value="pago"' + (pago ? ' selected' : '') + '>Pago</option></select></label>' +
      '<div id="avDataPagBox" style="' + (pago ? '' : 'display:none') + '">' + campo('avDataPag', 'Data do pagamento', 'date', a.dataPag || C.hojeISO()) + '</div>' +
      campo('avObs', 'Observação (opcional)', 'text', a.obs || '', 'maxlength="160"') +
      '<div id="avErro" class="small" style="color:#b91c1c;min-height:16px"></div></div>' +
      '<div class="mf"><button class="btn" data-av="cancelar">Cancelar</button><button class="btn pri" data-av="salvar">Salvar</button></div>';
    return html;
  }

  function lerForm(w) {
    var v = function (id) { var el = w.querySelector('#' + id); return el ? el.value.trim() : ''; };
    return { nome: v('avNome'), servico: v('avServico'), dataTrab: v('avDataTrab'), valor: Math.round((+v('avValor').replace(',', '.') || 0) * 100) / 100, situacao: v('avSit'), dataPag: v('avSit') === 'pago' ? v('avDataPag') : '', obs: v('avObs'), pix: v('avPix') };
  }
  function validar(d) {
    if (!d.nome) return 'Informe o nome da pessoa.';
    if (!d.servico) return 'Informe o serviço realizado.';
    if (!(d.valor > 0)) return 'Informe o valor da diária.';
    if (d.situacao === 'pago' && !d.dataPag) return 'Informe a data do pagamento.';
    return '';
  }

  function abrirForm(a) {
    var w = abrirModal(formulario(a));
    var sit = w.querySelector('#avSit'), box = w.querySelector('#avDataPagBox');
    var novo = !(a && a.id);
    var datas = [];
    var lista = w.querySelector('#avDatas');
    function desenhaDatas() {
      if (!lista) return;
      lista.innerHTML = datas.map(function (dt, i) { return '<span style="background:#e7f1f4;border-radius:999px;padding:3px 10px">' + dBR(dt) + ' <button type="button" data-rm="' + i + '" style="border:0;background:none;cursor:pointer;font-weight:700">×</button></span>'; }).join('');
      lista.querySelectorAll('[data-rm]').forEach(function (b) { b.onclick = function () { datas.splice(+b.getAttribute('data-rm'), 1); desenhaDatas(); }; });
    }
    if (novo) {
      w.querySelector('[data-av="addData"]').onclick = function () {
        var v = w.querySelector('#avDataTrab').value;
        if (!v) return;
        if (datas.indexOf(v) < 0) datas.push(v);
        datas.sort(); desenhaDatas(); w.querySelector('#avErro').textContent = '';
      };
    }
    sit.onchange = function () { box.style.display = sit.value === 'pago' ? '' : 'none'; };
    var nomeEl = w.querySelector('#avNome'), pixEl = w.querySelector('#avPix'), dica = w.querySelector('#avPessoa');
    function mostraPessoa() {
      var k = normAv(nomeEl.value), achados = todas().filter(function (x) { return normAv(x.nome) === k; });
      if (!k || !achados.length) { dica.textContent = k ? 'Pessoa nova.' : ''; return; }
      var pix = achados.map(function (x) { return x.pix; }).filter(Boolean).pop() || '';
      dica.textContent = 'Já existe ' + achados.length + ' lançamento(s) de ' + nomeEl.value.trim() + (pix && !pixEl.value ? ' · usando o Pix cadastrado' : '');
      if (!pixEl.value && pix) pixEl.value = pix;
    }
    nomeEl.addEventListener('change', mostraPessoa); nomeEl.addEventListener('blur', mostraPessoa);
    var sel = w.querySelector('#avPessoaSel'), escolhido = '';
    if (sel) sel.onchange = function () {
      var v = sel.value; escolhido = '';
      if (!v) { nomeEl.value = ''; dica.textContent = ''; return; }
      if (v.indexOf('pr:') === 0) {
        var p = (S.prestadores || []).find(function (x) { return 'pr:' + x.id === v; });
        if (!p) return;
        escolhido = v; nomeEl.value = p.nome || '';
        pixEl.value = p.pix || '';
        var setor = typeof nomeSetor === 'function' && p.setorId ? nomeSetor(p.setorId) : '';
        var valorHab = p.valor != null ? p.valor : '';
        if (valorHab !== '' && !w.querySelector('#avValor').value) w.querySelector('#avValor').value = valorHab;
        dica.textContent = 'Diarista cadastrado' + (setor ? ' · ' + setor : '') + (p.titular ? ' · titular: ' + p.titular : '') + (valorHab !== '' ? ' · valor habitual R$ ' + servMoeda(valorHab) : '');
        w.querySelector('#avTitular') && (w.querySelector('#avTitular').value = p.titular || '');
      } else {
        nomeEl.value = v.slice(3); mostraPessoa();
      }
    };
    /* o identificador escolhido vale só se o nome não foi alterado depois */
    nomeEl.addEventListener('input', function () { escolhido = ''; });
    w.querySelector('[data-av="cancelar"]').onclick = function () { fecharModal(w); };
    w.querySelector('[data-av="salvar"]').onclick = async function () {
      if (salvando) { toast('Aguarde: a gravação anterior ainda está em andamento.'); return; }
      var d = lerForm(w), erro = validar(d);
      if (erro) { w.querySelector('#avErro').textContent = erro; return; }
      var atual = a && a.id ? a : null;
      var dias = atual ? [d.dataTrab] : datas.slice();
      if (!atual && d.dataTrab && dias.indexOf(d.dataTrab) < 0) dias.push(d.dataTrab);
      dias.sort();
      if (!dias.length) { w.querySelector('#avErro').textContent = 'Informe ao menos uma data trabalhada.'; return; }
      /* Identificador da pessoa: mesmo nome já existente pede confirmação, para não misturar homônimos */
      var pid = atual ? chavePessoa(atual) : null;
      if (!atual && escolhido && normAv(d.nome) === normAv((S.prestadores || []).find(function (x) { return 'pr:' + x.id === escolhido; }) ? (S.prestadores || []).find(function (x) { return 'pr:' + x.id === escolhido; }).nome : '')) {
        pid = escolhido;
      } else if (!atual) {
        var chaves = [];
        todas().forEach(function (x) { if (normAv(x.nome) === normAv(d.nome) && chaves.indexOf(chavePessoa(x)) < 0) chaves.push(chavePessoa(x)); });
        if (chaves.length) {
          var mesma = await modalMsg('Pessoa já cadastrada', '<p>Já existe <b>' + esc(d.nome) + '</b> nas diárias avulsas. É a <b>mesma pessoa</b>?</p><p class="small muted">Se for outra pessoa com o mesmo nome, escolha "Outra pessoa": os pagamentos ficam separados.</p>', [{ t: 'Outra pessoa', v: 'outra' }, { t: 'Mesma pessoa', c: 'pri', v: 'mesma' }]);
          if (!mesma) return;
          pid = mesma === 'mesma' ? chaves[0] : 'pa' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
        } else pid = 'pa' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
      }
      /* Duplicidade: mesma pessoa, mesmo dia */
      var repetidos = dias.filter(function (dt) { return todas().some(function (x) { return (!atual || x.id !== atual.id) && chavePessoa(x) === pid && x.dataTrab === dt; }); });
      if (repetidos.length) {
        var lista2 = repetidos.map(dBR).join(', ');
        var sim = await modalMsg('Possível duplicidade', '<p><b>' + esc(d.nome) + '</b> já tem diária lançada em <b>' + lista2 + '</b>.</p><p class="small muted">Lançar mesmo assim?</p>', [{ t: 'Cancelar', v: false }, { t: 'Lançar mesmo assim', c: 'danger', v: true }]);
        if (!sim) return;
      }
      var virouPago = d.situacao === 'pago' && !(atual && atual.situacao === 'pago');
      if (dias.some(function (dt) { return mesFechado(dt.slice(0, 7)); }) || (atual && mesFechado(atual.comp))) { w.querySelector('#avErro').textContent = 'Esse mês está encerrado. Só o administrador pode reabrir.'; return; }
      if (virouPago) {
        var qtd = dias.length, total = Math.round(d.valor * qtd * 100) / 100;
        var txt = qtd > 1 ? '<p>Confirmar o pagamento de <b>' + qtd + ' diárias</b> de <b>' + brlAv(d.valor) + '</b> cada (total <b>' + brlAv(total) + '</b>) para <b>' + esc(d.nome) + '</b>?</p><p class="small muted">Cada dia entra no relatório do próprio mês, com a data ' + dBR(d.dataPag) + '.</p>'
          : '<p>Confirmar o pagamento de <b>' + brlAv(d.valor) + '</b> para <b>' + esc(d.nome) + '</b>?</p><p class="small muted">Entra no relatório de ' + esc(nomeMesAv(dias[0].slice(0, 7))) + ' em Diárias avulsas, com a data ' + dBR(d.dataPag) + '.</p>';
        var ok = await modalMsg('Confirmar pagamento', txt, [{ t: 'Voltar', v: false }, { t: 'Confirmar', c: 'pri', v: true }]);
        if (!ok) return;
      }
      salvando = true;
      var feitos = 0;
      try {
        for (var i = 0; i < dias.length; i++) {
          var id = atual ? atual.id : 'av' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7) + i;
          await Store.set('avulsos', id, Object.assign({}, atual || {}, d, { id: id, pessoaId: pid, dataTrab: dias[i], comp: dias[i].slice(0, 7), por: S.usuarioNome || 'Administrador', editadoEm: new Date().toISOString() }));
          feitos++;
        }
        fecharModal(w);
        var nomeMsg = d.nome;
        toast(dias.length > 1 ? feitos + ' diárias salvas para ' + nomeMsg + (virouPago ? ' (pagas).' : '.') : (virouPago ? 'Pagamento registrado: ' + brlAv(d.valor) + ' para ' + nomeMsg + '.' : 'Diária avulsa salva.'));
      } catch (e) {
        if (feitos > 0) { fecharModal(w); toast(feitos + ' de ' + dias.length + ' diárias foram salvas. Confira a lista antes de lançar o restante.'); }
        else if (e && e.message !== 'perm' && e.message !== 'ro' && e.message !== 'encerrado') toast('Não foi possível salvar. Tente de novo.');
      }
      finally { salvando = false; }
    };
  }

  function baixa(id) {
    var a = todas().find(function (x) { return x.id === id; }); if (!a) return;
    if (mesFechado(a.comp)) return toast('Esse mês está encerrado.');
    var w = abrirModal('<div class="mh">Dar baixa</div><div class="mbd"><p>Pagamento de <b>' + brlAv(a.valor) + '</b> para <b>' + esc(a.nome) + '</b>.</p>' +
      '<label class="small" style="display:block">Data do pagamento<input id="avBaixaData" type="date" value="' + C.hojeISO() + '" style="width:100%;margin-top:3px"></label>' +
      '<div id="avErro" class="small" style="color:#b91c1c;min-height:16px"></div></div>' +
      '<div class="mf"><button class="btn" data-av="cancelar">Cancelar</button><button class="btn pri" data-av="ok">Confirmar pagamento</button></div>');
    w.querySelector('[data-av="cancelar"]').onclick = function () { fecharModal(w); };
    w.querySelector('[data-av="ok"]').onclick = async function () {
      if (salvando) { toast('Aguarde: a gravação anterior ainda está em andamento.'); return; }
      var dataPag = w.querySelector('#avBaixaData').value;
      if (!dataPag) { w.querySelector('#avErro').textContent = 'Informe a data do pagamento.'; return; }
      salvando = true;
      try {
        await Store.set('avulsos', a.id, Object.assign({}, a, { situacao: 'pago', dataPag: dataPag, por: S.usuarioNome || 'Administrador', editadoEm: new Date().toISOString() }));
        fecharModal(w); toast('Pagamento registrado: ' + brlAv(a.valor) + ' para ' + a.nome + '.');
      } catch (e) { if (e && e.message !== 'perm' && e.message !== 'ro' && e.message !== 'encerrado') toast('Não foi possível registrar. Tente de novo.'); }
      finally { salvando = false; }
    };
  }
  async function desfazer(id) {
    var a = todas().find(function (x) { return x.id === id; }); if (!a) return;
    if (mesFechado(a.comp)) return toast('Esse mês está encerrado.');
    var ok = await modalMsg('Desfazer pagamento', '<p>O pagamento de <b>' + brlAv(a.valor) + '</b> para <b>' + esc(a.nome) + '</b> volta a pendente e sai do relatório. O lançamento continua no histórico.</p>', [{ t: 'Cancelar', v: false }, { t: 'Desfazer', c: 'danger', v: true }]);
    if (!ok) return;
    try {
      await Store.set('avulsos', a.id, Object.assign({}, a, { situacao: 'pendente', dataPag: '', por: S.usuarioNome || 'Administrador', editadoEm: new Date().toISOString() }));
      toast('Pagamento desfeito.');
    } catch (e) { if (e && e.message !== 'perm' && e.message !== 'ro' && e.message !== 'encerrado') toast('Não foi possível desfazer. Tente de novo.'); }
  }

  /* Recibo em PDF (mesmo padrão visual dos relatórios) */
  /* Paga todas as diárias pendentes da pessoa no mês selecionado (cada uma continua separada no histórico) */
  async function pagarPessoa(key) {
    var ym = UI.servMes;
    if (mesFechado(ym)) return toast('Esse mês está encerrado.');
    var pend = doMes(ym).filter(function (a) { return chavePessoa(a) === key && !pagoEm(a); });
    if (!pend.length) return toast('Não há diárias pendentes para esta pessoa.');
    var total = pend.reduce(function (s, a) { return s + (+a.valor || 0); }, 0);
    if (total <= 0) return toast('O adiantamento já cobre as diárias pendentes. Nada a pagar agora.');
    var w = abrirModal('<div class="mh">Pagar pendentes</div><div class="mbd"><p><b>' + esc(pend[0].nome) + '</b>: ' + pend.length + ' diária(s) pendente(s), total <b>' + brlAv(total) + '</b>.</p>' +
      '<label class="small" style="display:block">Data do pagamento<input id="avPagData" type="date" value="' + C.hojeISO() + '" style="width:100%;margin-top:3px"></label>' +
      '<p class="small muted">Cada dia continua no histórico. Só o que for pago entra no relatório.</p><div id="avErro" class="small" style="color:#b91c1c;min-height:16px"></div></div>' +
      '<div class="mf"><button class="btn" data-av="cancelar">Cancelar</button><button class="btn pri" data-av="ok">Confirmar pagamento</button></div>');
    w.querySelector('[data-av="cancelar"]').onclick = function () { fecharModal(w); };
    w.querySelector('[data-av="ok"]').onclick = async function () {
      if (salvando) { toast('Aguarde: a gravação anterior ainda está em andamento.'); return; }
      var dataPag = w.querySelector('#avPagData').value;
      if (!dataPag) { w.querySelector('#avErro').textContent = 'Informe a data do pagamento.'; return; }
      salvando = true; var feitos = 0;
      try {
        for (var i = 0; i < pend.length; i++) {
          await Store.set('avulsos', pend[i].id, Object.assign({}, pend[i], { situacao: 'pago', dataPag: dataPag, por: S.usuarioNome || 'Administrador', editadoEm: new Date().toISOString() }));
          feitos++;
        }
        fecharModal(w); toast(feitos + ' diária(s) paga(s): ' + brlAv(total) + '.');
      } catch (e) {
        if (feitos > 0) { fecharModal(w); toast(feitos + ' de ' + pend.length + ' foram pagas. Confira a lista.'); }
        else if (e && e.message !== 'perm' && e.message !== 'ro' && e.message !== 'encerrado') toast('Não foi possível pagar. Tente de novo.');
      }
      finally { salvando = false; }
    };
  }

  /* Adiantamento: valor dado antes do serviço. Entra como lançamento negativo pendente, abate o saldo da pessoa
     e é baixado junto com as diárias no "Registrar pagamento". Não conta como diária. */
  function adiantPessoa(key) {
    var ref = todas().find(function (a) { return chavePessoa(a) === key; });
    if (!ref) return toast('Esta pessoa ainda não tem lançamentos.');
    var w = abrirModal('<div class="mh">Adiantamento — ' + esc(ref.nome) + '</div><div class="mbd">' +
      '<label class="small" style="display:block">Data do adiantamento<input id="avAdData" type="date" value="' + C.hojeISO() + '" style="width:100%;margin-top:3px"></label>' +
      '<label class="small" style="display:block;margin-top:10px">Valor (R$)<input id="avAdValor" type="number" step="0.01" min="0" inputmode="decimal" placeholder="0,00" style="width:100%;margin-top:3px"></label>' +
      '<p class="small muted">O valor abate das próximas diárias pendentes desta pessoa. Não aparece como diária.</p><div id="avErro" class="small" style="color:#b91c1c;min-height:16px"></div></div>' +
      '<div class="mf"><button class="btn" data-av="cancelar">Cancelar</button><button class="btn pri" data-av="ok">Registrar adiantamento</button></div>');
    w.querySelector('[data-av="cancelar"]').onclick = function () { fecharModal(w); };
    w.querySelector('[data-av="ok"]').onclick = async function () {
      if (salvando) { toast('Aguarde: a gravação anterior ainda está em andamento.'); return; }
      var dt = w.querySelector('#avAdData').value, valor = Math.round((+w.querySelector('#avAdValor').value || 0) * 100) / 100;
      var erro = !dt ? 'Informe a data.' : !(valor > 0) ? 'Informe um valor maior que zero.' : mesFechado(dt.slice(0, 7)) ? 'Esse mês está encerrado. Só o administrador pode reabrir.' : '';
      if (erro) { w.querySelector('#avErro').textContent = erro; return; }
      salvando = true;
      try {
        var id = 'av' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
        await Store.set('avulsos', id, { id: id, nome: ref.nome, pessoaId: ref.pessoaId || '', pix: ref.pix || '', servico: 'Adiantamento', adiant: true,
          dataTrab: dt, comp: dt.slice(0, 7), valor: -valor, situacao: 'pendente', obs: 'Adiantado', por: S.usuarioNome || 'Administrador', editadoEm: new Date().toISOString() });
        fecharModal(w); toast('Adiantamento de ' + brlAv(valor) + ' registrado para ' + ref.nome + '.');
      } catch (e) { if (e && e.message !== 'perm' && e.message !== 'ro' && e.message !== 'encerrado') toast('Não foi possível salvar. Tente de novo.'); }
      finally { salvando = false; }
    };
  }

  async function excluir(id) {
    var a = todas().find(function (x) { return x.id === id; }); if (!a) return;
    if (mesFechado(a.comp)) return toast('Esse mês está encerrado. Só o administrador pode reabrir.');
    var ok = await modalMsg('Excluir diária', '<p>Apagar a diária de <b>' + brlAv(a.valor) + '</b> para <b>' + esc(a.nome) + '</b> (' + dBR(a.dataTrab) + ')?</p><p class="small muted">Use apenas para lançamento feito por engano. Se foi pago, o valor sai do relatório.</p>', [{ t: 'Cancelar', v: false }, { t: 'Excluir', c: 'danger', v: true }]);
    if (!ok) return;
    try {
      await Store.del('avulsos', a.id);
      toast('Diária excluída.');
    } catch (e) { if (e && e.message !== 'perm' && e.message !== 'ro' && e.message !== 'encerrado') toast('Não foi possível excluir. Tente de novo.'); }
  }

  async function recibo(id) {
    var a = todas().find(function (x) { return x.id === id; }); if (!a) return;
    try { await carregarScript('libs/jspdf.umd.min.js'); }
    catch (e) { return modalMsg('Erro', '<p>Não foi possível carregar o gerador de PDF.</p>'); }
    var doc = new window.jspdf.jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
    var img = await logoPdfData();
    if (img) { try { doc.addImage(img, 'PNG', 10, 10, 40, 14); } catch (e) { } }
    doc.setTextColor(15, 76, 92); doc.setFont('helvetica', 'bold'); doc.setFontSize(18); doc.text('RECIBO', 200, 20, { align: 'right' });
    doc.setFont('helvetica', 'normal'); doc.setFontSize(9); doc.setTextColor(90, 90, 90);
    doc.text('Hotel Fazenda Oásis · CNPJ 52.756.106/0001-13', 200, 26, { align: 'right' });
    doc.setDrawColor(212, 162, 55); doc.setLineWidth(0.9); doc.line(10, 32, 200, 32);
    doc.setTextColor(30, 30, 30); doc.setFontSize(11);
    var linhas = [
      'Recebi do Hotel Fazenda Oásis a quantia de ' + brlAv(a.valor) + '.',
      'Referente a: diária avulsa — ' + (a.servico || '') + '.',
      'Data trabalhada: ' + dBR(a.dataTrab) + '.   Data do pagamento: ' + dBR(a.dataPag) + '.',
      a.obs ? 'Observação: ' + a.obs : ''
    ].filter(Boolean);
    var y = 50; linhas.forEach(function (l) { var quebra = doc.splitTextToSize(l, 180); doc.text(quebra, 10, y); y += quebra.length * 6 + 3; });
    doc.setFontSize(12); doc.setFont('helvetica', 'bold'); doc.text('Nome: ' + a.nome, 10, y + 8);
    doc.setDrawColor(90, 90, 90); doc.setLineWidth(0.3); doc.line(10, y + 40, 110, y + 40);
    doc.setFont('helvetica', 'normal'); doc.setFontSize(9); doc.setTextColor(90, 90, 90); doc.text('Assinatura de quem recebeu — ' + a.nome, 10, y + 45);
    doc.text('Emitido em ' + new Date().toLocaleDateString('pt-BR') + ' por ' + (S.usuarioNome || 'Administrador'), 10, 285);
    await salvarArquivo('Recibo-diaria-' + a.nome.replace(/[^\w]+/g, '_') + '-' + a.dataTrab + '.pdf', doc.output('blob'));
  }

  /* Ações (acionadas pelos botões com data-act="avul…") */
  root.avulAcao = function (el) {
    var a = el.dataset.act, id = el.dataset.id;
    if (!ehAdmin()) return toast('Só o administrador pode fazer isso.');
    if (a === 'avulHist') { av().hist = !av().hist; return render(); }
    if (a === 'avulFiltro') { av().filtro = id; return render(); }
    if (a === 'avulNovo') return abrirForm(null);
    if (a === 'avulEditar') { var x = todas().find(function (y) { return y.id === id; }); return x && abrirForm(x); }
    if (a === 'avulBaixa') return baixa(id);
    if (a === 'avulDesfazer') return desfazer(id);
    if (a === 'avulRecibo') return recibo(id);
    if (a === 'avulExcluir') return excluir(id);
    if (a === 'avulCopiar') return copiarWhatsApp();
    if (a === 'avulPagarPessoa') return pagarPessoa(id);
    if (a === 'avulAdiant') return adiantPessoa(id);
  };

  /* Lembra quais pessoas estão expandidas, para a lista não fechar depois de um pagamento ou edição */
  document.addEventListener('toggle', function (ev) {
    var d = ev.target;
    if (!d || !d.matches || !d.matches('#avLista details.av-p')) return;
    var k = d.getAttribute('data-key'); av().abertos = av().abertos || {};
    if (d.open) av().abertos[k] = true; else delete av().abertos[k];
  }, true);

  /* Busca por nome: filtra a lista na própria tela, sem recarregar */
  document.addEventListener('input', function (ev) {
    if (!ev.target || ev.target.id !== 'avBusca') return;
    var t = normAv(ev.target.value);
    document.querySelectorAll('#avLista details.av-p').forEach(function (d) { d.style.display = !t || (d.getAttribute('data-busca') || '').indexOf(t) >= 0 ? '' : 'none'; });
  });

  /* Insere o bloco na aba Diaristas (sem criar menu novo) */
  var base = window.vServicos;
  window.vServicos = function () {
    var h = base();
    if (UI.servGrupo === 'diaria' && typeof ehAdmin === 'function' && ehAdmin()) return h + bloco();
    return h;
  };
  root.avulBloco = bloco;
})(window);
