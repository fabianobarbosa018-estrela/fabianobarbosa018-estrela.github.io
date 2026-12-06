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

  /* Bloco exibido dentro da aba Diaristas */
  function bloco() {
    var ym = UI.servMes, lista = ordena(av().hist ? todas() : doMes(ym)), fechado = mesFechado(ym), adm = ehAdmin();
    var pago = 0, pend = 0;
    lista.forEach(function (a) { if (pagoEm(a)) pago += +a.valor || 0; else pend += +a.valor || 0; });
    var h = '<div class="card mb" id="avulsasBloco">';
    h += '<div class="row" style="gap:8px;flex-wrap:wrap"><div style="flex:1;min-width:0"><b>Diárias avulsas</b> <span class="small muted">· pessoas sem cadastro · ' + (av().hist ? 'histórico completo' : nomeMesAv(ym)) + '</span></div>';
    h += '<button class="btn sm" data-act="avulHist">' + (av().hist ? 'Só este mês' : 'Ver histórico') + '</button>';
    if (adm && !fechado && !av().hist) h += '<button class="btn sm pri" data-act="avulNovo">+ Diária avulsa</button>';
    h += '</div>';
    if (!lista.length) {
      h += '<p class="small muted" style="margin:8px 0 0">Nenhuma diária avulsa ' + (av().hist ? 'lançada.' : 'nesta competência.') + '</p>';
    } else {
      h += '<div style="overflow-x:auto;margin-top:8px"><table class="tbl" style="width:100%;font-size:13px"><thead><tr><th>Nome</th><th>Serviço</th><th>Trabalhado</th><th class="num">Valor</th><th>Situação</th><th></th></tr></thead><tbody>';
      lista.forEach(function (a) {
        var sit = pagoEm(a) ? '<span style="color:#0f4c5c;font-weight:700">Pago ' + dBR(a.dataPag) + '</span>' : '<span style="color:#8a6414;font-weight:700">Pendente</span>';
        var acoes = '';
        if (adm && !fechado) {
          acoes += pagoEm(a) ? '<button class="btn sm" data-act="avulDesfazer" data-id="' + esc(a.id) + '">Desfazer pagamento</button>' : '<button class="btn sm pri" data-act="avulBaixa" data-id="' + esc(a.id) + '">Dar baixa</button>';
          acoes += ' <button class="btn sm" data-act="avulEditar" data-id="' + esc(a.id) + '">Editar</button>';
          acoes += ' <button class="btn sm danger" data-act="avulExcluir" data-id="' + esc(a.id) + '">Excluir</button>';
        }
        if (pagoEm(a)) acoes += ' <button class="btn sm" data-act="avulRecibo" data-id="' + esc(a.id) + '">Recibo</button>';
        h += '<tr><td><b>' + esc(a.nome) + '</b>' + (a.obs ? '<div class="small muted">' + esc(a.obs) + '</div>' : '') + '</td><td>' + esc(a.servico || '') + '</td><td>' + dBR(a.dataTrab) + '</td><td class="num">' + brlAv(a.valor) + '</td><td>' + sit + '</td><td style="white-space:nowrap">' + acoes + '</td></tr>';
      });
      h += '</tbody></table></div>';
      h += '<div class="row small" style="gap:14px;margin-top:8px;flex-wrap:wrap"><span>Pago: <b>' + brlAv(pago) + '</b></span><span>Pendente: <b>' + brlAv(pend) + '</b></span></div>';
      h += '<div style="margin-top:12px"><b class="small">Pessoas (toque no nome para ver os dias)</b>';
      resumoPessoas(lista).forEach(function (p) {
        h += '<details style="border-top:1px solid #e5e7eb;padding:6px 0"><summary class="small" style="cursor:pointer"><b>' + esc(p.nome) + '</b> · ' + p.linhas.length + ' dia(s) · <b>' + brlAv(p.total) + '</b>' +
          (p.pend > 0 ? ' <span style="color:#8a6414">· pendente ' + brlAv(p.pend) + '</span>' : ' <span style="color:#0f4c5c">· pago</span>') + (p.pix ? ' · Pix ' + esc(p.pix) : '') + '</summary>';
        p.linhas.forEach(function (a) {
          h += '<div class="small" style="padding:3px 0 3px 12px">' + dBR(a.dataTrab) + ' · ' + brlAv(a.valor) + ' · ' + (pagoEm(a) ? 'pago ' + dBR(a.dataPag) : '<span style="color:#8a6414">pendente</span>') + '</div>';
        });
        if (adm && !fechado && p.pend > 0) h += '<div style="padding:6px 0 0 12px"><button class="btn sm pri" data-act="avulPagarPessoa" data-id="' + esc(p.key) + '">Pagar pendentes (' + brlAv(p.pend) + ')</button></div>';
        h += '</details>';
      });
      h += '</div>';
      h += '<div class="row" style="margin-top:10px"><button class="btn sm" data-act="avulCopiar">Copiar para WhatsApp</button></div>';
    }
    return h + '</div>';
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
    if (a === 'avulNovo') return abrirForm(null);
    if (a === 'avulEditar') { var x = todas().find(function (y) { return y.id === id; }); return x && abrirForm(x); }
    if (a === 'avulBaixa') return baixa(id);
    if (a === 'avulDesfazer') return desfazer(id);
    if (a === 'avulRecibo') return recibo(id);
    if (a === 'avulExcluir') return excluir(id);
    if (a === 'avulCopiar') return copiarWhatsApp();
    if (a === 'avulPagarPessoa') return pagarPessoa(id);
  };

  /* Insere o bloco na aba Diaristas (sem criar menu novo) */
  var base = window.vServicos;
  window.vServicos = function () {
    var h = base();
    if (UI.servGrupo === 'diaria' && typeof ehAdmin === 'function' && ehAdmin()) return h + bloco();
    return h;
  };
  root.avulBloco = bloco;
})(window);
