/* =====================================================================
   PONTO POR PIN — aba "Ponto" do sistema de escalas
   · Tela de bater ponto (#bater): pública, sem login. O funcionário toca o próprio nome e digita o PIN.
   · Administrador (aba Ponto): define/redefine PIN de cada funcionário e confere as marcações do mês.
   Horário e tipo (entrada/saída) são decididos pelo servidor (America/Recife).
   ===================================================================== */
(function (root) {
  'use strict';
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  const PRI = '#0f4c5c', OURO = '#8a6414', BORDA = '#e5e7eb';
  const MSG = {
    PIN_INVALIDO: 'PIN incorreto. Tente de novo.',
    BLOQUEADO: 'Muitas tentativas erradas. Tente de novo às ',
    SEM_PIN: 'Este funcionário ainda não tem PIN. Procure o administrador.',
    SEM_CONEXAO: 'Sem conexão com o sistema. Tente de novo em instantes.',
    SESSAO_INVALIDA: 'Sua sessão de administrador expirou. Entre de novo.',
    SEM_PERMISSAO: 'Só o administrador pode fazer isso.',
    PIN_INVALIDO_DEF: 'O PIN precisa ter de 4 a 6 números.',
    FUNCIONARIO_INVALIDO: 'Funcionário não encontrado.',
  };
  const msgErro = e => MSG[e && (e.code || e.message)] || ('Algo deu errado: ' + ((e && (e.message || e.code)) || 'tente de novo') + '.');
  const hashBater = () => (location.hash || '').replace('#', '') === 'bater';
  const estado = { mes: null, marc: [], pins: [], carregando: false, erro: null };

  function rpc(fn, args, semToken) {
    if (typeof Nuvem !== 'undefined' && Nuvem.rpc) return Nuvem.rpc(fn, args, semToken);
    return Promise.reject(Object.assign(new Error('SEM_CONEXAO'), { code: 'SEM_CONEXAO' }));
  }

  /* ---------------- tela pública: bater ponto ---------------- */
  function montarPublico(html) {
    document.body.className = 'cad-pub';
    document.body.innerHTML = '<div id="app" hidden></div><div id="side" hidden></div><main class="cad-main" style="max-width:520px;margin:0 auto;padding:16px">' + html + '</main>';
  }
  async function publico() { telaLista(); }
  async function telaLista() {
    montarPublico('<div class="card" style="text-align:center"><h1 style="margin:4px 0 6px">Bater ponto</h1><p class="muted" style="margin:0 0 12px">Toque no seu nome e digite o seu PIN.</p><div id="pLista"><p class="muted">Carregando…</p></div></div>');
    let lista;
    try { lista = (await rpc('ponto_funcionarios', {}, true)) || []; }
    catch (e) { document.getElementById('pLista').innerHTML = '<p style="color:#b91c1c">' + esc(msgErro(e)) + '</p><button class="btn pri" id="pTentar">Tentar de novo</button>'; document.getElementById('pTentar').onclick = telaLista; return; }
    if (!lista.length) { document.getElementById('pLista').innerHTML = '<p class="muted">Nenhum funcionário com PIN cadastrado ainda. Procure o administrador.</p>'; return; }
    document.getElementById('pLista').innerHTML = '<div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:10px">' +
      lista.map(f => '<button class="btn" data-pf="' + esc(f.id) + '" data-nome="' + esc(f.nome) + '" style="padding:16px 10px;font-weight:700;font-size:16px;min-height:64px">' + esc(f.nome) + '</button>').join('') + '</div>';
    document.querySelectorAll('[data-pf]').forEach(b => b.onclick = () => telaPin(b.dataset.pf, b.dataset.nome));
  }
  function telaPin(id, nome) {
    let pin = '', enviando = false;
    const desenha = (aviso) => {
      montarPublico('<div class="card" style="text-align:center"><p class="muted" style="margin:0">' + esc(nome) + '</p><h2 style="margin:4px 0 12px">Digite seu PIN</h2>' +
        '<div id="pBolinhas" style="font-size:28px;letter-spacing:10px;min-height:36px">' + '•'.repeat(pin.length) + '</div>' +
        '<div id="pAviso" style="min-height:22px;color:#b91c1c;margin:6px 0">' + esc(aviso || '') + '</div>' +
        '<div style="display:grid;grid-template-columns:repeat(3,1fr);gap:10px;max-width:300px;margin:8px auto">' +
        [1, 2, 3, 4, 5, 6, 7, 8, 9].map(n => '<button class="btn" data-n="' + n + '" style="font-size:22px;padding:14px 0">' + n + '</button>').join('') +
        '<button class="btn" data-apagar style="padding:14px 0">⌫</button><button class="btn" data-n="0" style="font-size:22px;padding:14px 0">0</button><button class="btn" data-voltar style="padding:14px 0">Voltar</button></div>' +
        '<button class="btn pri" id="pOk" style="margin-top:12px;min-height:52px;width:100%;max-width:300px" ' + (pin.length < 4 ? 'disabled' : '') + '>Bater ponto</button></div>');
      // PIN de 4 dígitos: ao digitar o 4º número, bate o ponto sozinho (sem precisar tocar em 'Bater ponto')
      document.querySelectorAll('[data-n]').forEach(b => b.onclick = () => {
        if (enviando || pin.length >= 6) return;
        pin += b.dataset.n;
        if (pin.length === 4) { enviando = true; confirmar(id, nome, pin, (aviso) => { enviando = false; desenha(aviso); }); return; }
        desenha();
      });
      document.querySelector('[data-apagar]').onclick = () => { pin = pin.slice(0, -1); desenha(); };
      document.querySelector('[data-voltar]').onclick = () => telaLista();
      document.getElementById('pOk').onclick = () => confirmar(id, nome, pin, desenha);
    };
    desenha();
  }
  async function confirmar(id, nome, pin, desenha) {
    try {
      const r = await rpc('ponto_bater', { p_funcionario: id, p_pin: pin }, true);
      if (r && r.ok) return telaOk(r);
      const erro = r && r.erro;
      if (erro === 'BLOQUEADO') return desenha(MSG.BLOQUEADO + (r.ate || 'mais tarde') + '.');
      if (erro === 'SEM_PIN') return desenha(MSG.SEM_PIN);
      return desenha(MSG.PIN_INVALIDO);
    } catch (e) { desenha(msgErro(e)); }
  }
  function telaOk(r) {
    const entrada = r.tipo === 'entrada';
    montarPublico('<div class="card" style="text-align:center;padding:28px 16px"><div style="font-size:54px">' + (entrada ? '✅' : '👋') + '</div>' +
      '<h2 style="margin:6px 0">' + (entrada ? 'Entrada registrada' : 'Saída registrada') + '</h2>' +
      '<p style="font-size:18px;margin:4px 0"><b>' + esc(r.nome || '') + '</b></p><p style="font-size:30px;font-weight:800;margin:8px 0;color:' + PRI + '">' + esc(r.hora) + '</p><p class="muted">' + esc(r.data) + '</p>' +
      '<button class="btn pri" id="pNovo" style="margin-top:10px;min-height:48px">Concluir</button></div>');
    const t = setTimeout(() => telaLista(), 6000);
    document.getElementById('pNovo').onclick = () => { clearTimeout(t); telaLista(); };
  }

  /* ---------------- administrador: aba Ponto ---------------- */
  const mesAtual = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0'); };
  function mesPonto() { return (typeof UI !== 'undefined' && UI.pontoMes) || mesAtual(); }
  function funcionariosAtivos() {
    return ((typeof S !== 'undefined' && S.funcionarios) || []).filter(f => f && f.ativo !== false && f.ativo !== 'false')
      .sort((a, b) => String(a.nome || '').localeCompare(String(b.nome || ''), 'pt-BR'));
  }
  async function carregar() {
    const mes = mesPonto();
    if (estado.carregando) return;
    estado.carregando = true; estado.erro = null;
    try {
      const [pins, marc] = await Promise.all([rpc('ponto_pins_status', { }), rpc('ponto_marcacoes_mes', { p_mes: mes })]);
      estado.pins = pins || []; estado.marc = marc || []; estado.mes = mes;
    } catch (e) { estado.erro = msgErro(e); estado.mes = mes; }
    finally { estado.carregando = false; }
    if (root.render) root.render();
  }
  /* ---------- funcionário: dias trabalhados, horários, folgas e faltas ---------- */
  const DIAS_SEM = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
  const abertos = new Set();
  const pad2 = n => String(n).padStart(2, '0');
  const hojeISO = () => { const d = new Date(); return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()); };
  const hm = s => (+String(s).slice(0, 2)) * 60 + (+String(s).slice(3, 5));
  const fmtHM = min => Math.floor(min / 60) + 'h' + pad2(min % 60) + 'min';
  const temEscala = () => typeof C !== 'undefined' && C && typeof S !== 'undefined' && S;

  /** Carga diária padrão (09:00). Conferir por funcionário quando houver jornada específica. */
  const CARGA = 9 * 60;
  const fmtSaldo = n => (n < 0 ? '-' : '+') + fmtHM(Math.abs(n));

  /** Status de um dia: usa as batidas do ponto e, se existir, a escala lançada (folga/jornada). */
  function resumoDia(f, dt, marcas, hoje) {
    let escalaLancada = false, atrib = null, folga = false;
    if (temEscala()) {
      const e = S.escalas && S.escalas[C.inicioSemana(dt)];
      escalaLancada = !!(e && e.atribuicoes);
      atrib = escalaLancada ? (e.atribuicoes[f.id] || null) : null;
      folga = !!(atrib && C.folgasDe(atrib)[C.diaSemana(dt)]);
    }
    let minutos = 0, inicio = null;
    marcas.forEach(m => {
      if (m.tipo === 'entrada') inicio = hm(m.hora);
      else if (m.tipo === 'saida' && inicio != null) { minutos += hm(m.hora) - inicio; inicio = null; }
    });
    const semSaida = inicio != null;
    const dia = { dt, marcas, folga, minutos, tipo: 'outro', label: '', cor: '#6b7280', texto: '', carga: null, saldo: null,
      batidas: marcas.map((m, i) => (Math.floor(i / 2) + 1) + 'º ' + (m.tipo === 'entrada' ? 'entrada' : 'saída') + ' ' + m.hora).join(' · ') };
    if (marcas.length) {
      dia.tipo = 'trab';
      dia.label = folga ? 'Trabalhou (folga)' : 'Trabalhou';
      dia.cor = folga ? OURO : PRI;
      dia.texto = semSaida ? 'sem saída registrada' : '';
    } else if (folga) {
      dia.tipo = 'folga'; dia.label = 'Folga'; dia.texto = 'folga na escala';
    } else if (atrib && dt < hoje) {
      dia.tipo = 'falta'; dia.label = 'Falta'; dia.cor = '#b91c1c'; dia.texto = 'escalado para trabalhar, sem batidas';
    } else if (atrib) {
      dia.label = dt === hoje ? 'Hoje' : 'Escalado'; dia.texto = dt === hoje ? 'ainda sem batidas' : 'ainda não chegou';
    } else if (dt <= hoje) {
      dia.label = '—'; dia.texto = escalaLancada ? 'sem jornada para este funcionário' : 'escala desta semana não lançada';
    }
    if (escalaLancada && atrib && ['trab', 'folga', 'falta'].indexOf(dia.tipo) >= 0) {
      dia.carga = folga ? 0 : CARGA;
      dia.saldo = minutos - dia.carga;
    }
    return dia;
  }

  /** Todos os dias do mês até hoje (ou o mês inteiro, se já passou), com contagens. */
  function resumoMes(f) {
    const mes = mesPonto(), hoje = hojeISO();
    const ult = new Date(Date.UTC(+mes.slice(0, 4), +mes.slice(5, 7), 0)).getUTCDate();
    const porData = {};
    estado.marc.filter(m => m.f === f.id).forEach(m => { (porData[m.dia] = porData[m.dia] || []).push(m); });
    const dias = [];
    for (let n = 1; n <= ult; n++) {
      const dt = mes + '-' + pad2(n);
      if (dt > hoje) break;
      dias.push(resumoDia(f, dt, porData[dt] || [], hoje));
    }
    return {
      dias,
      trab: dias.filter(d => d.tipo === 'trab').length,
      folgas: dias.filter(d => d.tipo === 'folga').length,
      faltas: dias.filter(d => d.tipo === 'falta').length,
      minutos: dias.reduce((s, d) => s + d.minutos, 0),
      carga: dias.reduce((s, d) => s + (d.carga || 0), 0),
      saldo: dias.reduce((s, d) => s + (d.saldo || 0), 0),
    };
  }

  function blocoMes(f, info) {
    const chip = (t, c) => '<span style="background:#f3f4f6;color:' + (c || '#374151') + ';border-radius:999px;padding:2px 9px;font-size:12px;font-weight:600">' + t + '</span>';
    let h = '<div style="margin-top:8px;display:flex;gap:6px;flex-wrap:wrap">' +
      chip(info.trab + (info.trab === 1 ? ' dia trabalhado' : ' dias trabalhados')) +
      chip('Trabalhado ' + fmtHM(info.minutos)) +
      chip('Carga ' + fmtHM(info.carga)) +
      chip('Saldo ' + fmtSaldo(info.saldo), info.saldo < 0 ? '#b91c1c' : PRI) +
      chip(info.folgas + (info.folgas === 1 ? ' folga' : ' folgas')) +
      chip(info.faltas + (info.faltas === 1 ? ' falta' : ' faltas'), info.faltas ? '#b91c1c' : null) + '</div>';
    if (!info.dias.length) return h + '<p class="small muted" style="margin:8px 0 0">Este mês ainda não começou.</p>';
    h += '<details data-det="' + esc(f.id) + '"' + (abertos.has(f.id) ? ' open' : '') + ' style="margin-top:8px;border-top:1px solid ' + BORDA + ';padding-top:6px">' +
      '<summary style="cursor:pointer;font-weight:600;color:' + PRI + '">Espelho do mês (' + info.dias.length + ' dias)</summary>';
    h += info.dias.slice().reverse().map(d => {
      const dd = d.dt.slice(8, 10) + '/' + d.dt.slice(5, 7);
      const ds = DIAS_SEM[new Date(d.dt + 'T12:00:00').getDay()];
      return '<div style="border-bottom:1px solid ' + BORDA + ';padding:8px 0">' +
        '<div style="display:flex;justify-content:space-between;gap:8px;align-items:baseline;flex-wrap:wrap"><b style="font-size:13px">' + dd + ' <span class="small muted" style="font-weight:400">' + ds + '</span></b>' +
        '<span style="font-weight:700;font-size:12px;color:' + d.cor + '">' + esc(d.label) + '</span></div>' +
        '<div class="small" style="margin-top:3px">' + (d.batidas ? esc(d.batidas) : '<span class="muted">sem batidas</span>') + '</div>' +
        (d.carga != null ? '<div class="small muted" style="margin-top:2px">Trabalhado ' + fmtHM(d.minutos) + ' · Carga ' + fmtHM(d.carga) + ' · Saldo <b style="color:' + (d.saldo < 0 ? '#b91c1c' : PRI) + '">' + fmtSaldo(d.saldo) + '</b></div>' : '') +
        (d.texto ? '<div class="small muted" style="margin-top:2px">' + esc(d.texto) + '</div>' : '') + '</div>';
    }).join('');
    return h + '</details>';
  }
  document.addEventListener('toggle', function (ev) {
    const t = ev.target;
    if (t && t.matches && t.matches('details[data-det]')) { t.open ? abertos.add(t.dataset.det) : abertos.delete(t.dataset.det); }
  }, true);
  function vPonto() {
    if (!estado.mes || estado.mes !== mesPonto()) { carregar(); }
    const lista = funcionariosAtivos();
    const aba = (typeof UI !== 'undefined' && UI.pontoAba) || 'marc';
    const abas = '<div class="row mb" style="gap:6px"><button class="btn sm' + (aba === 'marc' ? ' pri' : '') + '" data-act="pontoAba" data-aba="marc">Marcações do mês</button>' +
      '<button class="btn sm' + (aba === 'cad' ? ' pri' : '') + '" data-act="pontoAba" data-aba="cad">Cadastro dos funcionários</button></div>';
    if (aba === 'cad') {
      return '<div class="row mb"><div><h1>Ponto</h1><p class="sub" style="margin:0">Cadastro dos funcionários</p></div></div>' + abas + listaCadastro(lista);
    }
    const link = location.origin + location.pathname + '#bater';
    let h = '<div class="row mb"><div><h1>Ponto</h1><p class="sub" style="margin:0">Cada funcionário bate o ponto com o próprio PIN, na tela de bater ponto.</p></div></div>';
    h += '<div class="card mb" style="padding:12px"><div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">' +
      '<div style="flex:1;min-width:200px"><div class="small muted">Tela de bater ponto (tablet ou celular do hotel)</div><div style="font-weight:700;word-break:break-all">' + esc(link) + '</div></div>' +
      '<button class="btn" data-act="pontoCopiarLink" data-link="' + esc(link) + '">Copiar link</button>' +
      '<label class="small" style="display:flex;gap:6px;align-items:center">Mês <input type="month" data-act="pontoMes" value="' + esc(mesPonto()) + '" style="padding:6px"></label></div></div>';
    h += abas;
    if (estado.erro) h += '<div class="alert e"><span class="ic">!</span><div>' + esc(estado.erro) + '</div></div>';
    if (!lista.length) return h + '<p class="muted">Nenhum funcionário ativo.</p>';
    if (estado.carregando && !estado.mes) h += '<p class="muted">Carregando marcações…</p>';
    h += lista.map(f => {
      const tem = estado.pins.indexOf(f.id) >= 0;
      const info = resumoMes(f);
      return '<div class="card mb" style="padding:12px;border:1px solid ' + BORDA + '">' +
        '<div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap"><div style="flex:1;min-width:150px"><b>' + esc(f.nome) + '</b> <span class="small muted">' + esc(f.funcao || '') + '</span></div>' +
        '<span style="border-radius:999px;padding:2px 9px;font-size:12px;font-weight:700;background:' + (tem ? '#e3f3ec' : '#fdf3dc') + ';color:' + (tem ? PRI : OURO) + '">' + (tem ? 'PIN definido' : 'Sem PIN') + '</span>' +
        '<button class="btn sm' + (tem ? '' : ' pri') + '" data-act="pontoDefinir" data-id="' + esc(f.id) + '" data-nome="' + esc(f.nome) + '">' + (tem ? 'Redefinir PIN' : 'Definir PIN') + '</button></div>' +
        blocoMes(f, info) + '</div>';
    }).join('');
    return h;
  }
  function listaCadastro(lista) {
    if (!lista.length) return '<p class="muted">Nenhum funcionário ativo.</p>';
    const campo = (rot, v) => '<div style="min-width:0"><div class="small muted">' + rot + '</div><div style="font-weight:600;word-break:break-word">' + (v ? esc(v) : '—') + '</div></div>';
    return lista.map(f => {
      const r = (typeof S !== 'undefined' && S.rh && S.rh[f.id]) || {};
      const p = r.pessoais || {}, pr = r.profissionais || {};
      const setor = (typeof nomeSetor === 'function') ? nomeSetor(f.setorId) : '';
      const tem = estado.pins.indexOf(f.id) >= 0;
      return '<div class="card mb" style="padding:12px;border:1px solid ' + BORDA + '">' +
        '<div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap"><div style="flex:1;min-width:150px"><b>' + esc(f.nome) + '</b></div>' +
        '<span style="border-radius:999px;padding:2px 9px;font-size:12px;font-weight:700;background:' + (tem ? '#e3f3ec' : '#fdf3dc') + ';color:' + (tem ? PRI : OURO) + '">' + (tem ? 'PIN definido' : 'Sem PIN') + '</span></div>' +
        '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:8px 12px;margin-top:8px">' +
        campo('Cargo', f.funcao) + campo('Departamento', setor) + campo('Login (PIS/NIS)', pr.pis) + campo('CPF', p.cpf) + campo('Telefone', f.telefone) + '</div></div>';
    }).join('');
  }
  function definirPin(id, nome) {
    const w = abrirModal('<div class="mh">PIN de ' + esc(nome) + '</div><div class="mbd"><p class="small muted">De 4 a 6 números. O funcionário usa este PIN para bater o ponto. Anote e entregue em particular.</p>' +
      '<label class="small" style="display:block">Novo PIN<input id="pinNovo" type="password" inputmode="numeric" autocomplete="off" maxlength="6" style="width:100%;margin-top:3px;font-size:20px;letter-spacing:6px"></label>' +
      '<div id="pinErro" class="small" style="color:#b91c1c;min-height:16px"></div></div>' +
      '<div class="mf"><button class="btn" data-av="cancelar">Cancelar</button><button class="btn pri" data-av="ok">Salvar PIN</button></div>');
    w.querySelector('[data-av="cancelar"]').onclick = () => fecharModal(w);
    w.querySelector('[data-av="ok"]').onclick = async () => {
      const pin = (w.querySelector('#pinNovo').value || '').trim();
      if (!/^[0-9]{4,6}$/.test(pin)) { w.querySelector('#pinErro').textContent = MSG.PIN_INVALIDO_DEF; return; }
      try {
        await rpc('ponto_definir_pin', { p_funcionario: id, p_pin: pin });
        fecharModal(w); toast('PIN de ' + nome + ' salvo.');
        estado.mes = null; carregar();
      } catch (e) { w.querySelector('#pinErro').textContent = msgErro(e); }
    };
    setTimeout(() => { const i = w.querySelector('#pinNovo'); if (i) i.focus(); }, 50);
  }
  function acao(el) {
    const a = el.dataset.act;
    if (a === 'pontoDefinir') return definirPin(el.dataset.id, el.dataset.nome);
    if (a === 'pontoCopiarLink') {
      const txt = el.dataset.link;
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(txt).then(() => toast('Link copiado.'), () => toast(txt));
      else toast(txt);
      return;
    }
    if (a === 'pontoAba') { UI.pontoAba = el.dataset.aba; if (root.render) root.render(); return; }
    if (a === 'pontoMes') return;
  }
  function mudarMes(v) { if (/^\d{4}-\d{2}$/.test(v)) { UI.pontoMes = v; estado.mes = null; if (root.render) root.render(); } }

  document.addEventListener('change', function (ev) {
    if (ev.target && ev.target.matches && ev.target.matches('input[data-act="pontoMes"]')) mudarMes(ev.target.value);
  });

  root.PONTO = {
    ehPublico: hashBater,
    publico,
    acao,
    mudarMes,
  };
  root.vPonto = vPonto;
})(window);
