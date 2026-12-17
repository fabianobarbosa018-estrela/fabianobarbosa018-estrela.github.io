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
    MES_FECHADO: 'Este mês já está fechado. Reabra o mês para incluir batidas.',
    MOTIVO_OBRIGATORIO: 'Informe o motivo da inclusão.',
    HORA_INVALIDA: 'Hora inválida.',
    DATA_FUTURA: 'Não é possível incluir batida de dia que ainda não chegou.',
    ROTULO_INVALIDO: 'Escolha Entrada ou Saída.',
    FUNCIONARIO_INVALIDO: 'Funcionário não encontrado.',
    SEM_CONEXAO: 'Sem conexão com o sistema. Tente de novo em instantes.',
    SESSAO_INVALIDA: 'Sua sessão de administrador expirou. Entre de novo.',
    SEM_PERMISSAO: 'Só o administrador pode fazer isso.',
    PIN_INVALIDO_DEF: 'O PIN precisa ter 4 números.',
    HORARIO_INVALIDO: 'Informe o horário de entrada e de saída.',
    JORNADA_INVALIDA: 'A jornada precisa ter entre 1 e 12 horas de trabalho, descontado o intervalo.',
    INTERVALO_INVALIDO: 'O intervalo precisa ficar entre 0 e 240 minutos.',
    PIN_EM_USO: 'Este PIN já é usado por outro funcionário. Escolha outro.',
    MUITAS_TENTATIVAS: 'Muitas tentativas seguidas no sistema. Aguarde 5 minutos e tente de novo.',
    ROTULO_INVALIDO: 'Marcação inválida. Atualize a tela e tente de novo.',
    HORA_INVALIDA: 'Informe a hora no formato 08:30.',
    JUSTIFICATIVA_CURTA: 'Escreva uma justificativa com pelo menos 10 letras.',
    DIA_FORA_DO_PRAZO: 'Só dá para pedir correção dos últimos 7 dias.',
    DIA_INVALIDO: 'Escolha um dia válido.',
    JA_PENDENTE: 'Já existe um pedido igual aguardando o administrador.',
    FUNCIONARIO_INVALIDO: 'Funcionário não encontrado.',
    MES_FECHADO: 'Este mês está fechado. Reabra o mês para aprovar a correção.',
    MES_JA_FECHADO: 'Este mês já está fechado.',
    MES_NAO_FECHADO: 'Este mês não está fechado.',
    MES_EM_ANDAMENTO: 'Só dá para fechar um mês depois que ele terminar.',
    MES_INVALIDO: 'Escolha um mês válido.',
    TIPO_INVALIDO: 'Escolha o tipo de pedido.',
    PERIODO_INVALIDO: 'O período precisa começar antes do fim e ter no máximo 31 dias.',
    MOTIVO_CURTO: 'Escreva o motivo com pelo menos 10 letras.',
    MINUTOS_INVALIDOS: 'Informe um tempo válido (ex.: 01:30), maior que zero.',
    FUNCIONARIO_INVALIDO: 'Funcionário não encontrado.',
    DIA_INVALIDO: 'Informe uma data válida.',
    DIA_FORA_DO_PRAZO: 'A data não pode ser futura nem ter mais de 5 anos.',
    QUANTIDADE_INVALIDA: 'A quantidade de dias precisa estar entre 1 e 366.',
    TIPO_INVALIDO: 'Escolha uma justificativa da lista.',
    JUSTIFICATIVA_CURTA_ADM: 'Escreva a justificativa com pelo menos 10 letras.',
  };
  const msgErro = e => MSG[e && (e.code || e.message)] || ('Algo deu errado: ' + ((e && (e.message || e.code)) || 'tente de novo') + '.');
  const hashBater = () => (location.hash || '').replace('#', '') === 'bater';
  const estado = { mes: null, marc: [], pins: [], carregando: false, erro: null, corr: null, aud: null, snap: null, jornadas: {}, erroAba: null, timerPres: null,
    fech: null, just: null, filtroPres: 'todos', fFunc: '', fSetor: '', banco: {}, dias: [], secFunc: 'espelho' };

  function rpc(fn, args, semToken) {
    /* batida, pedido, decisão ou fechamento mudou: o vale-transporte precisa reler o ponto */
    if (/^ponto_(registrar|solicitar|decidir|fechar|reabrir|salvar|definir|revogar|desativar)/.test(fn) && typeof vtPontoInvalidar === 'function') vtPontoInvalidar();
    if (typeof Nuvem !== 'undefined' && Nuvem.rpc) return Nuvem.rpc(fn, args, semToken);
    return Promise.reject(Object.assign(new Error('SEM_CONEXAO'), { code: 'SEM_CONEXAO' }));
  }

  /* ---------------- tela pública: bater ponto (Fase 1) ---------------- */
  /* Batidas são só Entrada e Saída, como no iFractal. As entradas e saídas alternam pela ordem do dia.
     Rótulos antigos (café e almoço) continuam no banco e são lidos como Entrada ou Saída. */
  const BATIDAS = [{ k: 'entrada', t: 'Entrada' }, { k: 'expediente_saida', t: 'Saída' }];
  const ENTRADAS_ANT = ['entrada', 'cafe_volta', 'almoco_volta'];
  const SAIDAS_ANT = ['cafe_saida', 'almoco_saida', 'expediente_saida'];
  const TIPOS_PEDIDO = [{ k: 'corr', t: 'Batida esquecida ou errada' }, { k: 'atraso', t: 'Justificar atraso' }, { k: 'falta', t: 'Justificar falta' }, { k: 'atestado', t: 'Atestado (período)' }];
  const rotuloDe = k => ENTRADAS_ANT.indexOf(k) >= 0 ? 'Entrada' : (SAIDAS_ANT.indexOf(k) >= 0 ? 'Saída' : 'Marcação');
  /* Próxima batida pela ordem do dia: par = entrada, ímpar = saída */
  const batidaDaVez = n => (n % 2 === 0 ? 'entrada' : 'expediente_saida');
  const hmMin = x => (+String(x).slice(0, 2)) * 60 + (+String(x).slice(3, 5));
  function totalMin(marcas) {
    let t = 0, ini = null;
    marcas.forEach(m => {
      if (m.tipo === 'entrada') ini = hmMin(m.hora);
      else if (m.tipo === 'saida' && ini != null) { t += hmMin(m.hora) - ini; ini = null; }
    });
    return t;
  }
  let kRelogio = null, kOcioso = null, kVolta = null, kCont = null;
  function parar() { clearInterval(kRelogio); clearInterval(kCont); clearTimeout(kOcioso); clearTimeout(kVolta); }
  function atualizarRelogio() {
    const d = new Date();
    const el1 = document.getElementById('kData'), el2 = document.getElementById('kHora');
    if (el1) el1.textContent = d.toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: 'long', year: 'numeric' });
    if (el2) el2.textContent = d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  }
  function iniciarRelogio() { atualizarRelogio(); kRelogio = setInterval(atualizarRelogio, 1000); }
  function cabecalho() {
    return '<header class="k-head"><img src="logo.png" alt="Hotel Fazenda Oásis" class="k-logo">' +
      '<div class="k-hotel">Hotel Fazenda Oásis</div><div class="k-data" id="kData"></div><div class="k-hora" id="kHora"></div></header>';
  }
  function estiloKiosk() {
    if (document.getElementById('kioskCss')) return;
    const st = document.createElement('style'); st.id = 'kioskCss';
    st.textContent = '.k-wrap{max-width:560px;margin:0 auto;padding:16px 16px 24px;color:#0f172a}' +
      '.k-head{text-align:center;margin-bottom:8px}.k-logo{height:72px;max-width:100%;object-fit:contain}' +
      '.k-hotel{font-weight:800;font-size:22px;color:#0f4c5c;margin-top:4px}.k-data{color:#475569;text-transform:capitalize;margin-top:4px}' +
      '.k-hora{font-size:44px;font-weight:800;letter-spacing:1px;font-variant-numeric:tabular-nums}' +
      '.k-pin{display:flex;gap:12px;justify-content:center;margin:14px 0 6px;min-height:22px}' +
      '.k-dot{width:16px;height:16px;border-radius:50%;border:2px solid #0f4c5c}.k-dot.on{background:#0f4c5c}' +
      '.k-aviso{min-height:24px;color:#b91c1c;text-align:center;font-weight:600;margin:6px 0}' +
      '.k-teclado{display:grid;grid-template-columns:repeat(3,1fr);gap:12px;max-width:420px;margin:0 auto}' +
      '.k-tecla{min-height:84px;border-radius:18px;border:1px solid #d7dee3;background:#fff;font-size:30px;font-weight:700;cursor:pointer;box-shadow:0 1px 2px rgba(0,0,0,.06);-webkit-tap-highlight-color:transparent}' +
      '.k-tecla:disabled{opacity:.45}.k-tecla:active{transform:scale(.97)}' +
      '.k-sec{background:#f1f5f7;color:#334155;font-size:20px}.k-ok{background:#0f4c5c;color:#fff;border-color:#0f4c5c}' +
      '.k-rod{color:#64748b;text-align:center;font-size:14px}' +
      '.k-nome{font-size:28px;font-weight:800;text-align:center;margin:10px 0 14px}' +
      '.k-botoes{display:grid;grid-template-columns:repeat(2,1fr);gap:12px}' +
      '.k-batida{min-height:96px;border-radius:18px;border:2px solid #d7dee3;background:#fff;padding:12px;display:flex;flex-direction:column;justify-content:center;align-items:center;gap:4px;font-size:18px;font-weight:700;cursor:pointer;color:#0f172a;-webkit-tap-highlight-color:transparent}' +
      '.k-bh{font-size:14px;font-weight:600;color:#64748b;min-height:18px}' +
      '.k-batida.k-feito{background:#e3f3ec;border-color:#9fd3bd}.k-batida.k-feito .k-bh{color:#0f4c5c}' +
      '.k-batida.k-proxima{border-color:#8a6414;box-shadow:0 0 0 3px #f5e7c3;background:#fffbf0}.k-batida.k-proxima .k-bh{color:#8a6414;font-weight:800}' +
      '.k-batida:disabled{opacity:.5}' +
      '.k-hist{margin-top:16px;background:#fff;border:1px solid #e5e7eb;border-radius:16px;padding:12px 14px}' +
      '.k-lin{display:flex;justify-content:space-between;gap:8px;padding:6px 0;border-bottom:1px solid #eef2f4;font-size:16px}.k-lin:last-child{border-bottom:0}' +
      '.k-total{text-align:center;margin:14px 0;font-size:18px}' +
      '.k-sair{width:100%;min-height:60px;margin-top:6px;border-radius:16px;font-size:18px;font-weight:700;border:1px solid #d7dee3;background:#f1f5f7;cursor:pointer}' +
      '.k-sucesso{text-align:center;background:#fff;border-radius:22px;padding:28px 18px;border:1px solid #e5e7eb}' +
      '.k-check{width:84px;height:84px;border-radius:50%;background:#e3f3ec;color:#0f4c5c;font-size:46px;line-height:84px;margin:0 auto}' +
      '.k-marca{font-size:22px;font-weight:800;color:#0f4c5c;margin:6px 0}.k-grande{font-size:56px;font-weight:800;margin:6px 0;font-variant-numeric:tabular-nums}' +
      '.so-impressao{display:none}' +
      '@media print{body *{visibility:hidden}.so-impressao,.so-impressao *{visibility:visible}.so-impressao{display:block;position:absolute;left:0;top:0;width:100%;padding:20px;font-size:16px}}';
    document.head.appendChild(st);
  }
  function montarPublico(html) {
    estiloKiosk();
    document.body.className = 'cad-pub';
    document.body.innerHTML = '<div id="app" hidden></div><div id="side" hidden></div><main class="cad-main" style="padding:0">' + html + '</main>';
  }
  const msgPin = r => MSG[r && r.erro] || MSG.PIN_INVALIDO;
  async function publico() { telaInicial(); }

  /* Teclado: digite o PIN pessoal (4 dígitos). Ao completar 4, identifica sozinho. PINs antigos (5 a 8) usam o botão Entrar. */
  /* ---------- localização nas batidas ----------
     A posição é pedida só no momento da batida e só quando a área estiver ativa.
     Nada bloqueia o registro: fora da área, sem localização ou com sinal suspeito, a batida vai para conferência. */
  let geoCache = { ativo: null, em: 0 };
  async function areaAtiva() {
    if (geoCache.ativo !== null && Date.now() - geoCache.em < 60000) return geoCache.ativo;
    try { geoCache = { ativo: !!(await rpc('ponto_geo_ativo', {}, true)), em: Date.now() }; }
    catch (e) { geoCache = { ativo: false, em: Date.now() }; }
    return geoCache.ativo;
  }
  function obterPosicao() {
    return new Promise(res => {
      if (!navigator.geolocation) return res({ erro: 'SEM_GPS' });
      navigator.geolocation.getCurrentPosition(
        p => res({ lat: p.coords.latitude, lng: p.coords.longitude, precisao: p.coords.accuracy, posicao_em: new Date(p.timestamp).toISOString() }),
        e => res({ erro: e.code === 1 ? 'NEGADO' : (e.code === 3 ? 'TEMPO' : 'INDISPONIVEL') }),
        { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 });
    });
  }
  /* { semArea: true } quando a área está desativada; { pos } com a posição; ou { erro } */
  async function localizar() {
    if (!(await areaAtiva())) return { semArea: true };
    const p = await obterPosicao();
    return p.erro ? { erro: p.erro } : { pos: p };
  }
  const MOTIVO_GEO = {
    NEGADO: 'O navegador não tem permissão para usar a sua localização neste aparelho.',
    TEMPO: 'Não conseguimos a sua localização a tempo. Vá para um lugar aberto e tente de novo.',
    INDISPONIVEL: 'Não conseguimos a sua localização agora.',
    SEM_GPS: 'Este aparelho não informa a localização.'
  };
  function telaLocal(motivo, tentar, semLocal) {
    parar();
    montarPublico('<div class="k-wrap">' + cabecalho() +
      '<div class="k-aviso" style="text-align:center;margin-top:10px"><b>Localização indisponível</b>' +
      '<p class="k-rod">' + esc(MOTIVO_GEO[motivo] || MOTIVO_GEO.INDISPONIVEL) + '</p>' +
      '<p class="k-rod">Você pode tentar de novo ou registrar sem localização. Nesse caso a administração confere a sua marcação. O registro não é recusado.</p></div>' +
      '<button class="k-tecla k-ok" id="kTentarGeo" style="min-height:60px;font-size:18px;margin-top:10px;width:100%;max-width:340px">Tentar de novo</button>' +
      '<button class="k-sair" id="kSemGeo" style="margin-top:8px">Registrar sem localização</button>' +
      '<button class="k-sair" id="kVoltarGeo" style="margin-top:8px">Voltar</button></div>');
    iniciarRelogio();
    document.getElementById('kTentarGeo').onclick = tentar;
    document.getElementById('kSemGeo').onclick = semLocal;
    document.getElementById('kVoltarGeo').onclick = () => telaInicial();
  }
  /* Se o banco ainda não tiver a função de geolocalização, a batida segue pelo registro comum (nada fica bloqueado). */
  async function enviarBatida(pin, rot, pos) {
    const args = { p_pin: pin, p_rotulo: rot };
    if (pos) Object.assign(args, { p_lat: pos.lat, p_lng: pos.lng, p_precisao: pos.precisao, p_posicao_em: pos.posicao_em });
    try { return await rpc('ponto_registrar_geo', args, true); }
    catch (e) {
      if (/Could not find the function|PGRST202/.test(String((e && e.message) || '') + ' ' + String((e && e.code) || ''))) return rpc('ponto_registrar', { p_pin: pin, p_rotulo: rot }, true);
      throw e;
    }
  }

  function telaInicial(aviso) {
    parar();
    let pin = '', ocupado = false;
    montarPublico('<div class="k-wrap">' + cabecalho() +
      '<div class="k-pin" id="kPin"></div><div id="kAviso" class="k-aviso">' + esc(aviso || '') + '</div>' +
      '<div class="k-teclado">' + [1, 2, 3, 4, 5, 6, 7, 8, 9].map(n => '<button class="k-tecla" data-n="' + n + '">' + n + '</button>').join('') +
      '<button class="k-tecla k-sec" data-apagar aria-label="Apagar">⌫</button><button class="k-tecla" data-n="0">0</button>' +
      '<button class="k-tecla k-ok" id="kEntrar" disabled>Entrar</button></div>' +
      '<p class="k-rod" style="margin-top:14px">Digite seu PIN pessoal de 4 dígitos.</p><p class="k-rod" id="kGeo" style="margin-top:6px"></p>' +
      '<div id="kAniv" class="k-rod" style="margin-top:22px;font-size:17px"></div></div>');
    iniciarRelogio();
    rpc('ponto_aniversariantes_mes', {}, true).then(lista => {
      const el = document.getElementById('kAniv');
      if (!el || !Array.isArray(lista)) return;
      el.innerHTML = '<b>Aniversário do mês</b><br>' + (lista.length
        ? lista.map(a => esc(a.nome) + ' (dia ' + a.dia + ')').join(' · ')
        : 'Ninguém faz aniversário neste mês.');
    }).catch(() => {});
    areaAtiva().then(a => { const el = document.getElementById('kGeo'); if (el && a) el.textContent = 'Sua localização é pedida somente no momento da batida, para confirmar que você está no hotel.'; });
    const pintar = () => {
      document.getElementById('kPin').innerHTML = Array.from({ length: 4 }, (_, i) => '<span class="k-dot' + (i < pin.length ? ' on' : '') + '"></span>').join('');
      document.getElementById('kEntrar').disabled = ocupado || pin.length < 4;
    };
    async function identificar() {
      ocupado = true; pintar();
      try {
        const r = await rpc('ponto_identificar', { p_pin: pin }, true);
        if (r && r.ok) return registrarAuto(r, pin);
        return telaInicial(msgPin(r));
      } catch (e) { return telaInicial(msgErro(e)); }
    }
    document.querySelectorAll('[data-n]').forEach(b => b.onclick = () => {
      if (ocupado || pin.length >= 8) return;
      pin += b.dataset.n; pintar();
      if (pin.length === 4) identificar();
    });
    document.querySelector('[data-apagar]').onclick = () => { if (!ocupado) { pin = pin.slice(0, -1); pintar(); } };
    document.getElementById('kEntrar').onclick = () => { if (!ocupado && pin.length >= 4) identificar(); };
    pintar();
  }

  /* Tela individual: nome, batidas do dia (próxima destacada, sem bloquear as outras), total e histórico */
  function telaFuncionario(dados, pin) {
    parar();
    let ocupado = false;
    const marcas = dados.marcas || [];
    const proxima = batidaDaVez(marcas.length);
    montarPublico('<div class="k-wrap">' + cabecalho() +
      '<div class="k-nome">' + esc(dados.nome) + '</div>' +
      '<div class="k-botoes">' + BATIDAS.map(r => {
        const cls = proxima === r.k ? 'k-proxima' : '';
        const sub = proxima === r.k ? 'Próxima' : '';
        return '<button class="k-batida ' + cls + '" data-rot="' + r.k + '"><span>' + esc(r.t) + '</span><span class="k-bh">' + esc(sub) + '</span></button>';
      }).join('') + '</div>' +
      '<div class="k-hist"><b>Marcações de hoje</b>' + (marcas.length
        ? marcas.map(m => '<div class="k-lin"><span>' + esc(m.r ? rotuloDe(m.r) : (m.tipo === 'entrada' ? 'Entrada' : 'Saída')) + '</span><b>' + esc(m.hora) + '</b></div>').join('')
        : '<p class="k-rod">Nenhuma marcação hoje.</p>') + '</div>' +
      '<div class="k-total">Total trabalhado hoje: <b>' + fmtHM(totalMin(marcas)) + '</b></div>' +
      '<button class="k-sair" id="kCorrigir" style="margin-top:10px">Pedir correção de batida</button>' +
      '<button class="k-sair" id="kSair">Sair</button><div id="kAviso" class="k-aviso"></div></div>');
    iniciarRelogio();
    const reiniciarOcioso = () => { clearTimeout(kOcioso); kOcioso = setTimeout(() => telaInicial(), 60000); };
    reiniciarOcioso();
    document.querySelector('.k-wrap').addEventListener('pointerdown', reiniciarOcioso);
    document.getElementById('kSair').onclick = () => telaInicial();
    document.getElementById('kCorrigir').onclick = () => telaCorrecao(dados, pin);
    const aviso = t => { const el = document.getElementById('kAviso'); if (el) el.textContent = t || ''; else if (t) telaInicial(t); };
    const bloquear = on => { ocupado = on; document.querySelectorAll('[data-rot]').forEach(x => x.disabled = on); };
    const fazer = async (rot, usarLocal) => {
      if (ocupado) return;
      bloquear(true);
      try {
        let pos = null;
        if (usarLocal !== false) {
          const loc = await localizar();
          if (loc.erro) { bloquear(false); return telaLocal(loc.erro, () => fazer(rot, true), () => fazer(rot, false)); }
          pos = loc.pos || null;
        }
        const r = await enviarBatida(pin, rot, pos);
        if (r && r.ok) return telaOk(r, dados, pin);
        if (r && r.erro === 'DUPLICADO') {
          bloquear(false);
          return aviso('Você já registrou "' + rotuloDe(r.rotulo) + '" às ' + r.hora + '. Aguarde 2 minutos para repetir.');
        }
        if (r && r.erro && r.erro !== 'PIN_INVALIDO') { bloquear(false); return aviso(msgPin(r)); }
        return telaInicial(msgPin(r));
      } catch (e) { bloquear(false); aviso(msgErro(e)); }
    };
    document.querySelectorAll('[data-rot]').forEach(b => b.onclick = () => fazer(b.dataset.rot, true));
  }

  /* Pedido do funcionário: batida esquecida ou errada, justificativa de atraso ou falta, ou atestado de um período.
     Nada disso altera as batidas; o administrador decide. */
  function telaCorrecao(dados, pin) {
    parar();
    let ocupado = false;
    const hoje = new Date();
    const iso = d => d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
    const hojeS = iso(hoje);
    const menos = n => { const d = new Date(hoje); d.setDate(d.getDate() - n); return iso(d); };
    const agora = pad2(hoje.getHours()) + ':' + pad2(hoje.getMinutes());
    const inp = 'style="width:100%;min-height:52px;font-size:17px;margin-top:4px"';
    const campo = (rot, html) => '<label style="font-weight:700">' + rot + html + '</label>';
    montarPublico('<div class="k-wrap">' + cabecalho() +
      '<div class="k-nome">Fazer um pedido</div><p class="k-rod" style="margin-top:0">' + esc(dados.nome) + '. O administrador vai analisar o seu pedido.</p>' +
      '<div class="k-hist" style="display:grid;gap:12px">' +
      campo('Tipo de pedido', '<select id="cTipo" ' + inp + '>' + TIPOS_PEDIDO.map(t => '<option value="' + t.k + '">' + esc(t.t) + '</option>').join('') + '</select>') +
      campo('Dia', '<input id="cDia" type="date" value="' + hojeS + '" min="' + menos(7) + '" max="' + hojeS + '" ' + inp + '>') +
      '<div id="cFimBloco" hidden>' + campo('Até o dia (se for mais de um)', '<input id="cDiaFim" type="date" value="" min="' + menos(30) + '" max="' + hojeS + '" ' + inp + '>') + '</div>' +
      '<div id="cCorrBloco">' + campo('Batida', '<select id="cRot" ' + inp + '>' + BATIDAS.map(r => '<option value="' + r.k + '">' + esc(r.t) + '</option>').join('') + '</select>') +
      campo('Hora certa', '<input id="cHora" type="time" value="' + agora + '" ' + inp + '>') + '</div>' +
      campo('Justificativa', '<textarea id="cJust" rows="3" placeholder="Ex.: esqueci de bater a saída do almoço" style="width:100%;font-size:16px;margin-top:4px"></textarea>') +
      '</div>' +
      '<button class="k-tecla k-ok" id="cEnviar" style="width:100%;min-height:64px;font-size:20px;margin-top:14px">Enviar pedido</button>' +
      '<button class="k-sair" id="cVoltar">Voltar</button><div id="kAviso" class="k-aviso"></div></div>');
    iniciarRelogio();
    const ajustar = () => {
      const t = document.getElementById('cTipo').value;
      document.getElementById('cCorrBloco').hidden = t !== 'corr';
      document.getElementById('cFimBloco').hidden = t === 'corr' || t === 'atraso';
      document.getElementById('cDia').min = t === 'corr' ? menos(7) : menos(30);
    };
    document.getElementById('cTipo').onchange = ajustar;
    ajustar();
    document.getElementById('cVoltar').onclick = () => telaFuncionario(dados, pin);
    document.getElementById('cEnviar').onclick = async () => {
      if (ocupado) return;
      const aviso = t => { document.getElementById('kAviso').textContent = t || ''; };
      const tipo = document.getElementById('cTipo').value;
      ocupado = true;
      try {
        const r = tipo === 'corr'
          ? await rpc('ponto_solicitar_correcao', { p_pin: pin, p_dia: document.getElementById('cDia').value, p_rotulo: document.getElementById('cRot').value,
              p_hora: document.getElementById('cHora').value, p_justificativa: document.getElementById('cJust').value }, true)
          : await rpc('ponto_solicitar_justificativa', { p_pin: pin, p_tipo: tipo, p_dia: document.getElementById('cDia').value,
              p_dia_fim: document.getElementById('cDiaFim').value || '', p_justificativa: document.getElementById('cJust').value }, true);
        if (r && r.ok) {
          montarPublico('<div class="k-wrap">' + cabecalho() + '<div class="k-sucesso"><div class="k-check">✓</div><h2 style="margin:6px 0">Pedido enviado</h2>' +
            '<p class="k-rod">O administrador vai analisar. Você não precisa fazer mais nada agora.</p></div></div>');
          iniciarRelogio(); kVolta = setTimeout(() => telaInicial(), 5000);
          return;
        }
        ocupado = false;
        if (r && (r.erro === 'PIN_INVALIDO' || r.erro === 'MUITAS_TENTATIVAS' || r.erro === 'PIN_EM_USO')) return telaInicial(msgPin(r));
        aviso(MSG[r && r.erro] || 'Não foi possível enviar o pedido.');
      } catch (e) { ocupado = false; aviso(msgErro(e)); }
    };
  }

  /* Confirmação: tipo, data e hora, comprovante para impressão e volta automática em 5 segundos */
  /* Batida automática: o PIN identifica e registra a próxima marcação do dia, sem tela de escolha.
     Recusa uma segunda batida em menos de 2 minutos, para não registrar por engano. */
  async function registrarAuto(dados, pin) {
    const marcas = dados.marcas || [];
    const n = marcas.length;
    if (marcas.length && dados.hora && hm(dados.hora) - hm(marcas[n - 1].hora) < 2) {
      return telaInicial('Sua última batida foi às ' + marcas[n - 1].hora + '. Aguarde 2 minutos para registrar outra.');
    }
    const fazer = async usarLocal => {
      try {
        let pos = null;
        if (usarLocal) {
          const loc = await localizar();
          if (loc.erro) return telaLocal(loc.erro, () => fazer(true), () => fazer(false));
          pos = loc.pos || null;
        }
        const res = await enviarBatida(pin, batidaDaVez(n), pos);
        if (res && res.ok) return telaOk(res, dados, pin);
        return telaInicial(msgPin(res));
      } catch (e) { return telaInicial(msgErro(e)); }
    };
    return fazer(true);
  }

  function telaOk(r, dados, pin) {
    parar();
    const nome = dados.nome;
    montarPublico('<div class="k-wrap">' + cabecalho() +
      '<div class="k-sucesso"><div class="k-check">✓</div><h2 style="margin:6px 0">Ponto registrado</h2>' +
      '<p class="k-marca">' + esc(rotuloDe(r.rotulo)) + '</p>' +
      '<p class="k-grande">' + esc(r.hora) + '</p><p style="margin:4px 0"><b>' + esc(nome) + '</b> · ' + esc(r.data) + '</p>' +
      (r.nsr ? '<p class="k-rod" style="margin:4px 0">Registro nº ' + esc(r.nsr) + '</p>' : '') +
      (r.aviso ? '<p class="k-aviso" style="margin:8px 0;text-align:center">' + esc(r.aviso) + '</p>' : '') +
      '<button class="k-tecla k-ok" id="kImp" style="min-height:60px;font-size:18px;margin-top:10px;width:100%;max-width:340px">Imprimir comprovante</button>' +
      '<button class="k-sair" id="kCorrigirOk" style="margin-top:8px">Pedir correção de batida</button>' +
      '<p class="k-rod" id="kCont" style="margin-top:12px">Voltando em ' + (r.aviso ? 12 : 5) + ' segundos…</p></div>' +
      '<div class="so-impressao"><h3>Hotel Fazenda Oásis</h3><p>Comprovante de registro de ponto</p><p><b>' + esc(nome) + '</b></p>' +
      '<p>' + esc(rotuloDe(r.rotulo)) + '</p><p>' + esc(r.data) + ' às ' + esc(r.hora) + '</p>' + (r.nsr ? '<p>Registro nº ' + esc(r.nsr) + '</p>' : '') + '</div></div>');
    iniciarRelogio();
    document.getElementById('kImp').onclick = () => { try { window.print(); } catch (e) {} };
    document.getElementById('kCorrigirOk').onclick = () => { parar(); telaCorrecao(dados, pin); };
    let s = r.aviso ? 12 : 5;
    kCont = setInterval(() => { s--; const el = document.getElementById('kCont'); if (el && s > 0) el.textContent = 'Voltando em ' + s + ' segundos…'; }, 1000);
    kVolta = setTimeout(() => telaInicial(), s * 1000);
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
    try { const js = await rpc('ponto_listar_jornadas'); estado.jornadas = {}; (js || []).forEach(j => { estado.jornadas[j.f] = j; }); }
    catch (e) { estado.jornadas = {}; }
    try { estado.modelos = (await rpc('ponto_listar_modelos_jornada')) || []; }
    catch (e) { estado.modelos = []; }
    try { estado.fech = (await rpc('ponto_listar_fechamentos')) || []; }
    catch (e) { estado.fech = []; }
    try { estado.just = (await rpc('ponto_listar_justificativas')) || []; }
    catch (e) { estado.just = []; }
    try { estado.dias = (await rpc('ponto_listar_dias')) || []; }
    catch (e) { estado.dias = []; }
    /* publica a situação dos dias para o espelho do funcionário (não bloqueia a tela) */
    try {
      estado.snap = snapshotMes(mes);
      rpc('ponto_publicar_calendario', { p_mes: mes, p_dados: estado.snap }).catch(e => { estado.erroAba = 'Espelho do funcionário sem a escala atualizada: ' + msgErro(e); });
    } catch (e) { estado.snap = null; }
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
      batidas: marcas.map((m, i) => (m.r ? rotuloDe(m.r) : (Math.floor(i / 2) + 1) + 'º ' + (m.tipo === 'entrada' ? 'entrada' : 'saída')) + ' ' + m.hora + (m.o === 'correcao' || m.o === 'admin' ? ' (correção)' : '')).join(' · ') };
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
    if (marcas.length % 2 === 1 && dt < hoje) { dia.faltante = true; dia.texto = (dia.texto ? dia.texto + ' · ' : '') + 'falta batida (número ímpar de marcações)'; dia.cor = '#b45309'; }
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
      faltantes: dias.filter(d => d.faltante).length,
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
      chip(info.faltas + (info.faltas === 1 ? ' falta' : ' faltas'), info.faltas ? '#b91c1c' : null) +
      (info.faltantes ? chip(info.faltantes + (info.faltantes === 1 ? ' dia com batida faltando' : ' dias com batida faltando'), '#b45309') : '') + '</div>';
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
  const PRINT_CSS = '@page{size:A4 landscape;margin:10mm}@media print{body.imprimir-ponto *{visibility:hidden}body.imprimir-ponto #pontoEspelho,body.imprimir-ponto #pontoEspelho *{visibility:visible}body.imprimir-ponto #pontoEspelho{position:absolute;left:0;top:0;width:100%;padding:12px}}';
  function garantirPrintCss() {
    if (document.getElementById('pontoPrintCss')) return;
    const st = document.createElement('style'); st.id = 'pontoPrintCss'; st.textContent = PRINT_CSS; document.head.appendChild(st);
  }
  async function carregarAba(aba) {
    try {
      if (aba === 'corr') { estado.corr = (await rpc('ponto_listar_correcoes', {})) || []; estado.just = (await rpc('ponto_listar_justificativas', {})) || []; }
      if (aba === 'aud') estado.aud = (await rpc('ponto_auditoria_listar', { p_limite: 200 })) || [];
      if (aba === 'geo') estado.geo = (await rpc('ponto_geo_config_obter', {})) || { ativo: false, poligono: [] };
      if (aba === 'georev') estado.georev = (await rpc('ponto_geo_listar', { p_limite: 300 })) || [];
    } catch (e) {
      if (aba === 'corr') { estado.corr = []; estado.just = []; } if (aba === 'aud') estado.aud = [];
      if (aba === 'geo') estado.geo = { ativo: false, poligono: [] }; if (aba === 'georev') estado.georev = [];
      estado.erroAba = msgErro(e);
    }
    if (root.render) root.render();
  }
  const statusAgora = (f, marcas) => {
    if (!marcas.length) return { k: 'ausente', t: 'Ausente', c: '#b91c1c', bg: '#fdecec' };
    const u = marcas[marcas.length - 1];
    if (u.r === 'cafe_saida' || u.r === 'almoco_saida') return { k: 'intervalo', t: 'Em intervalo', c: OURO, bg: '#fdf3dc' };
    if (u.r === 'expediente_saida' || (!u.r && u.tipo === 'saida')) return { k: 'encerrado', t: 'Saiu', c: '#6b7280', bg: '#f1f5f7' };
    return { k: 'presente', t: 'Presente', c: PRI, bg: '#e3f3ec' };
  };
  /* Situação de hoje: sem batidas, a escala diz se é folga, férias, afastamento ou ausência */
  function snapTipo(fid, dt) {
    const s = (estado.snap || {})[fid];
    return s && s.t ? s.t[dt] || null : null;
  }
  function situacaoHoje(f, marcas, hoje) {
    if (marcas.length) return statusAgora(f, marcas);
    const tp = snapTipo(f.id, hoje);
    if (tp === 'folga') return { k: 'folga', t: 'Folga', c: '#6b7280', bg: '#f1f5f7' };
    if (tp === 'ferias') return { k: 'ferias', t: 'Férias', c: '#1d4ed8', bg: '#e0ecff' };
    if (tp === 'afast' || tp === 'atestado' || tp === 'suspensao') return { k: 'afastado', t: tp === 'atestado' ? 'Atestado' : 'Afastado', c: OURO, bg: '#fdf3dc' };
    return { k: 'ausente', t: 'Sem entrada', c: '#b91c1c', bg: '#fdecec' };
  }
  /* Painel em tempo real: cada indicador é um botão que filtra a lista abaixo */
  function vPresenca(lista) {
    const hoje = hojeISO();
    const linhas = lista.map(f => {
      const marcas = estado.marc.filter(m => m.f === f.id && m.dia === hoje);
      const st = situacaoHoje(f, marcas, hoje);
      const ult = marcas.length ? marcas[marcas.length - 1] : null;
      return { f, st, ult, n: marcas.length };
    });
    const cont = k => linhas.filter(x => x.st.k === k).length;
    const filtro = estado.filtroPres || 'todos';
    const indicadores = [['todos', 'Ativos', lista.length, '#0f172a', '#f1f5f7'], ['presente', 'Presentes', cont('presente'), PRI, '#e3f3ec'],
      ['ausente', 'Sem entrada', cont('ausente'), '#b91c1c', '#fdecec'], ['intervalo', 'Em intervalo', cont('intervalo'), OURO, '#fdf3dc'],
      ['encerrado', 'Encerrados', cont('encerrado'), '#374151', '#f1f5f7'], ['folga', 'Folga', cont('folga'), '#6b7280', '#f1f5f7'],
      ['ferias', 'Férias', cont('ferias'), '#1d4ed8', '#e0ecff'], ['afastado', 'Afastados', cont('afastado'), OURO, '#fdf3dc']];
    const chip = ([k, t, n, c, bg]) => '<button class="btn sm" data-act="pontoFiltroPres" data-k="' + k + '" aria-pressed="' + (filtro === k) + '" style="border-radius:999px;font-weight:700;background:' + bg + ';color:' + c + ';border:' + (filtro === k ? '2px solid ' + c : '1px solid transparent') + '">' + esc(t) + ' ' + n + '</button>';
    const mostra = filtro === 'todos' ? linhas : linhas.filter(x => x.st.k === filtro);
    let h = '<div class="small muted mb">Atualiza sozinha a cada 30 segundos · ' + esc(hoje.slice(8, 10) + '/' + hoje.slice(5, 7)) + ' · toque em um indicador para filtrar</div>';
    h += '<div style="display:flex;gap:8px;flex-wrap:wrap" class="mb">' + indicadores.map(chip).join('') + '</div>';
    h += '<div class="small muted mb">' + (filtro === 'todos' ? 'Todos os funcionários ativos' : 'Mostrando: ' + esc(indicadores.find(x => x[0] === filtro)[1])) + ' (' + mostra.length + ')</div>';
    h += mostra.length ? mostra.map(x => '<div class="card mb" style="padding:10px 12px;border:1px solid ' + BORDA + ';display:flex;gap:8px;align-items:center;flex-wrap:wrap">' +
      '<div style="flex:1;min-width:140px"><b>' + esc(x.f.nome) + '</b></div>' +
      '<span style="border-radius:999px;padding:3px 10px;font-size:12px;font-weight:700;background:' + x.st.bg + ';color:' + x.st.c + '">' + x.st.t + '</span>' +
      '<span class="small muted">' + (x.ult ? 'última: ' + esc((x.ult.r ? rotuloDe(x.ult.r) : (x.ult.tipo === 'entrada' ? 'Entrada' : 'Saída')) + ' às ' + x.ult.hora) : 'sem batidas hoje') + '</span></div>').join('')
      : '<p class="muted">Ninguém nesta situação agora.</p>';
    return h;
  }
  function vCorrecoes() {
    if (estado.corr === null) return '<p class="muted">Carregando pedidos…</p>';
    const pend = estado.corr.filter(c => c.status === 'pendente');
    const hist = estado.corr.filter(c => c.status !== 'pendente');
    const data = iso => iso ? iso.slice(8, 10) + '/' + iso.slice(5, 7) : '';
    let h = '<h3 style="margin:4px 0 8px">Pedidos pendentes (' + pend.length + ')</h3>';
    h += pend.length ? pend.map(c => '<div class="card mb" style="padding:12px;border:1px solid ' + BORDA + '">' +
      '<div><b>' + esc(c.nome || c.funcionario) + '</b> · ' + esc(data(c.dia)) + ' · ' + esc(rotuloDe(c.rotulo)) + ' às <b>' + esc(c.hora) + '</b></div>' +
      '<div class="small" style="margin:6px 0">Justificativa: ' + esc(c.justificativa) + '</div>' +
      '<div class="small muted">Pedido em ' + esc(c.solicitado_em) + '</div>' +
      '<div style="display:flex;gap:8px;margin-top:8px;flex-wrap:wrap"><button class="btn pri sm" data-act="pontoDecidir" data-id="' + esc(c.id) + '" data-aprovar="1">Aprovar</button>' +
      '<button class="btn sm" data-act="pontoDecidir" data-id="' + esc(c.id) + '" data-aprovar="0">Recusar</button></div></div>').join('')
      : '<p class="muted">Nenhum pedido pendente.</p>';
    h += '<h3 style="margin:14px 0 8px">Histórico</h3>';
    h += hist.length ? hist.map(c => '<div class="small" style="padding:6px 0;border-bottom:1px solid ' + BORDA + '">' +
      '<b>' + esc(c.nome || c.funcionario) + '</b> · ' + esc(data(c.dia)) + ' · ' + esc(rotuloDe(c.rotulo)) + ' às ' + esc(c.hora) + ' · ' +
      '<span style="font-weight:700;color:' + (c.status === 'aprovada' ? PRI : '#b91c1c') + '">' + (c.status === 'aprovada' ? 'Aprovada' : 'Recusada') + '</span> por ' + esc(c.decidido_por || '—') +
      (c.motivo ? ' · ' + esc(c.motivo) : '') + '</div>').join('') : '<p class="muted">Nada decidido ainda.</p>';
    /* justificativas de atraso e falta, e atestados enviados pelo funcionário (não alteram as batidas) */
    const just = estado.just || [];
    const pendJ = just.filter(j => j.status === 'pendente');
    const TIPO_J = { atraso: 'Atraso', falta: 'Falta', atestado: 'Atestado' };
    const periodo = j => data(j.dia) + (j.dia_fim && j.dia_fim !== j.dia ? ' a ' + data(j.dia_fim) : '');
    h += '<h3 style="margin:14px 0 4px">Justificativas e atestados (' + pendJ.length + ' pendentes)</h3>';
    h += '<p class="small muted" style="margin:0 0 8px">Aprovar ou recusar não altera as batidas. O registro fica no histórico e na auditoria.</p>';
    h += pendJ.length ? pendJ.map(j => '<div class="card mb" style="padding:12px;border:1px solid ' + BORDA + '">' +
      '<div><b>' + esc(j.nome || j.f) + '</b> · ' + esc(TIPO_J[j.tipo] || j.tipo) + ' · ' + esc(periodo(j)) + '</div>' +
      '<div class="small" style="margin:6px 0">Justificativa: ' + esc(j.justificativa) + '</div>' +
      '<div class="small muted">Pedido em ' + esc(j.solicitado_em) + '</div>' +
      '<div style="display:flex;gap:8px;margin-top:8px;flex-wrap:wrap"><button class="btn pri sm" data-act="pontoDecidirJust" data-id="' + esc(j.id) + '" data-aprovar="1">Aprovar</button>' +
      '<button class="btn sm" data-act="pontoDecidirJust" data-id="' + esc(j.id) + '" data-aprovar="0">Recusar</button></div></div>').join('')
      : '<p class="muted">Nenhuma justificativa pendente.</p>';
    const histJ = just.filter(j => j.status !== 'pendente').slice(0, 50);
    h += histJ.length ? histJ.map(j => '<div class="small" style="padding:6px 0;border-bottom:1px solid ' + BORDA + '"><b>' + esc(j.nome || j.f) + '</b> · ' + esc(TIPO_J[j.tipo] || j.tipo) + ' · ' + esc(periodo(j)) +
      ' · <span style="font-weight:700;color:' + (j.status === 'aprovada' ? PRI : '#b91c1c') + '">' + (j.status === 'aprovada' ? 'Aprovada' : 'Recusada') + '</span> por ' + esc(j.decidido_por || '—') + (j.motivo ? ' · ' + esc(j.motivo) : '') + '</div>').join('') : '';
    return h;
  }
  function vAuditoria() {
    if (estado.aud === null) return '<p class="muted">Carregando auditoria…</p>';
    if (!estado.aud.length) return '<p class="muted">Nenhum registro ainda.</p>';
    return '<div class="small muted mb">Registro de ações do administrador (PIN e correções). Não pode ser editado.</div>' +
      estado.aud.map(x => '<div class="small" style="padding:6px 0;border-bottom:1px solid ' + BORDA + '"><b>' + esc(x.quando) + '</b> · ' + esc(x.ator || '—') + ' · ' + esc(x.acao.replace(/_/g, ' ')) + (x.alvo ? ' · ' + esc(x.alvo) : '') + '</div>').join('');
  }
  function vPonto() {
    if (!estado.mes || estado.mes !== mesPonto()) { carregar(); }
    garantirPrintCss();
    const aba = (typeof UI !== 'undefined' && UI.pontoAba) || 'marc';
    if (aba !== 'pres' && estado.timerPres) { clearInterval(estado.timerPres); estado.timerPres = null; }
    if (aba === 'pres' && !estado.timerPres) estado.timerPres = setInterval(() => { estado.mes = null; carregar(); }, 30000);
    if (aba === 'corr' && estado.corr === null) carregarAba('corr');
    if (aba === 'aud' && estado.aud === null) carregarAba('aud');
    if (aba === 'geo' && estado.geo == null) carregarAba('geo');
    if (aba === 'georev' && estado.georev == null) carregarAba('georev');
    const lista = funcionariosAtivos();
    const link = location.origin + location.pathname.replace(/[^/]*$/, '') + 'bater.html'; // tela só de bater ponto (instalável)
    const pendentes = estado.corr ? estado.corr.filter(c => c.status === 'pendente').length : 0;
    const abas = [['marc', 'Marcações do mês'], ['pres', 'Presença agora'], ['corr', 'Correções' + (pendentes ? ' (' + pendentes + ')' : '')], ['aud', 'Auditoria'], ['cad', 'Cadastro']];
    let h = '<div class="row mb" style="align-items:center;flex-wrap:wrap;gap:8px"><div><h1>Ponto</h1></div>' +
      '<button class="btn' + (aba === 'crachas' ? '' : ' sec') + '" data-act="pontoAba" data-aba="crachas" style="font-weight:700">🪪 Crachás e PIN</button></div>';
    h += '<div class="card mb" style="padding:12px"><div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">' +
      '<div style="flex:1;min-width:200px;font-weight:700;word-break:break-all;font-size:13px">' + esc(link) + '</div>' +
      '<button class="btn" data-act="pontoCopiarLink" data-link="' + esc(link) + '">Copiar link</button>' +
      '<label class="small" style="display:flex;gap:6px;align-items:center">Mês <input type="month" data-act="pontoMes" value="' + esc(mesPonto()) + '" style="padding:6px"></label></div></div>';
    garantirEstiloPonto();
    const navItem = (k, t) => '<button class="pnav-item' + (aba === k ? ' on' : '') + '" data-act="pontoAba" data-aba="' + k + '">' + esc(t) + '</button>';
    const nav = '<nav class="ponto-nav" aria-label="Menu do ponto">' +
      '<div class="pnav-cat">Frequência</div>' +
      '<div class="pnav-grp">Operação</div>' + navItem('marc', 'Espelho do mês') + navItem('dia', 'Ponto do dia') + navItem('pres', 'Presença agora') + navItem('corr', 'Correções' + (pendentes ? ' (' + pendentes + ')' : '')) +
      '<div class="pnav-grp">Relatório</div>' + navItem('aud', 'Auditoria') + navItem('georev', 'Localização das batidas') +
      '<button class="pnav-item" data-act="pontoXlsx">Exportar planilha (Excel)</button>' +
      '<button class="pnav-item" data-act="pontoCsv">Exportar para Excel (CSV)</button>' +
      '<button class="pnav-item" data-act="pontoImprimir">Imprimir / salvar PDF</button>' +
      '<div class="pnav-cat">Pessoa</div>' +
      '<div class="pnav-grp">Cadastro</div>' + navItem('cad', 'Funcionários e jornadas') + navItem('crachas', 'Crachás e PIN') + navItem('geo', 'Geolocalização') +
      '</nav>';
    let cont = '';
    if (estado.erro) cont += '<div class="alert e"><span class="ic">!</span><div>' + esc(estado.erro) + '</div></div>';
    if (estado.erroAba) cont += '<div class="alert e"><span class="ic">!</span><div>' + esc(estado.erroAba) + '</div></div>';
    if (aba === 'cad') cont += '<div class="row mb" style="gap:8px;flex-wrap:wrap"><button class="btn pri sm" data-act="pontoJornadaTodos">Definir jornada de todos</button><button class="btn sm" data-act="pontoModelos">Modelos de jornada (' + (estado.modelos || []).length + ')</button></div>' + listaCadastro(lista);
    else if (aba === 'dia') cont += vPontoDia(lista);
    else if (aba === 'crachas') cont += vCrachas(lista);
    else if (aba === 'pres') cont += vPresenca(lista);
    else if (aba === 'corr') cont += vCorrecoes();
    else if (aba === 'aud') cont += vAuditoria();
    else if (aba === 'geo') { cont += vGeolocalizacao(); if (estado.geo) setTimeout(montarMapaGeo, 0); }
    else if (aba === 'georev') cont += vGeoRevisao();
    else cont += vMarcacoes(lista);
    return h + '<div class="ponto-layout">' + nav + '<div class="ponto-main">' + cont + '</div></div>';
  }
  /* estilo do menu lateral do ponto: uma vez só. Em tela larga, menu à esquerda; no celular, botões em linhas. */
  function garantirEstiloPonto() {
    try {
      if (document.getElementById('pontoNavCss')) return;
      const st = document.createElement('style');
      st.id = 'pontoNavCss';
      st.textContent = '.ponto-layout{display:flex;flex-direction:column;gap:10px}' +
        '.ponto-nav{display:flex;flex-wrap:nowrap;gap:6px;align-items:center;overflow-x:auto;padding-bottom:4px;-webkit-overflow-scrolling:touch}' +
        '.pnav-cat{flex:0 0 auto;font-size:15px;font-weight:700;color:#64748b;padding:4px 8px;white-space:nowrap}' +
        '.pnav-grp{flex:0 0 auto;font-size:13px;font-weight:700;color:' + PRI + ';padding:6px 8px 2px;white-space:nowrap}' +
        '.pnav-item{flex:0 0 auto;white-space:nowrap;border:0;border-radius:0;background:transparent;padding:8px 12px;font-weight:500;font-size:14px;cursor:pointer;color:#0f172a;border-bottom:1px solid #e5e7eb}' +
        '.pnav-item.on{color:' + PRI + ';font-weight:700;background:#eaf2f4}' +
        '.ponto-main{min-width:0}' +
        '#crachaImp{display:none}' +
        '#crachaImp.ativo{display:block;position:fixed;inset:0;z-index:9999;background:#e2e8f0;overflow:auto;padding:12px;-webkit-overflow-scrolling:touch}' +
        '.cr-info{font-size:13px;font-weight:700;color:#0f4c5c;width:100%}' +
        '.cr-tool{display:flex;gap:8px;flex-wrap:wrap;margin-bottom:12px;position:sticky;top:0;background:#f1f5f9;padding:6px 0}' +
        '#crachaImp .cr-sheet{zoom:var(--zc,1);margin:0 auto 10px;box-shadow:0 1px 6px rgba(0,0,0,.15)}' +
        '@media print{#crachaImp .cr-sheet{zoom:1!important;margin:0;box-shadow:none}}' +
        '.cracha{width:95mm;height:62mm;box-sizing:border-box;border:1px dashed #9ca3af;border-radius:4mm;padding:4mm 5mm;display:flex;flex-direction:column;gap:1.5mm;background:#fff;color:#0f172a;break-inside:avoid;font-family:Arial,Helvetica,sans-serif;overflow:hidden}' +
        '.cr-top{display:flex;align-items:center;gap:2.5mm}.cr-top img{width:11mm;height:11mm;object-fit:contain}.cr-top b{display:block;font-size:10pt;color:' + PRI + '}.cr-top small{font-size:7pt;color:#64748b}' +
        '.cr-nome{font-size:12pt;font-weight:800;line-height:1.1}.cr-sub{font-size:8pt;color:#475569}' +
        '.cr-pin{display:flex;align-items:baseline;gap:3mm;margin-top:auto}.cr-pin small{font-size:7pt;color:#64748b;font-weight:700}.cr-pin b{font-size:26pt;letter-spacing:2mm;color:' + PRI + '}' +
        '.cr-orient{font-size:8pt;font-weight:700}.cr-foot{font-size:6.5pt;color:#64748b;line-height:1.3}.cr-assin{font-size:6.5pt;color:#334155;border-top:1px solid #e5e7eb;padding-top:1mm}' +
        '.cr-sheet{width:210mm;height:297mm;box-sizing:border-box;display:grid;grid-template-columns:85.6mm 85.6mm;grid-template-rows:repeat(4,54mm);justify-content:center;align-content:center;background:#fff;page-break-after:always;break-after:page;overflow:hidden}' +
        '.cr-sheet:last-child{page-break-after:auto;break-after:auto}' +
        '.cc{width:85.6mm;height:54mm;box-sizing:border-box;padding:0;margin:0;border:0;border-radius:0;outline:0.2mm dashed #94a3b8;outline-offset:-0.2mm;overflow:hidden;display:flex;flex-direction:column;background:#f8fbfb;font-family:Arial,Helvetica,sans-serif;color:#0f172a;break-inside:avoid;-webkit-print-color-adjust:exact;print-color-adjust:exact}' +
        '.cc-head{height:13mm;flex:0 0 13mm;background:linear-gradient(120deg,#0f4c5c,#17808f);display:flex;align-items:center;gap:3mm;padding:0 4mm;border-bottom:0.9mm solid #8a6414;-webkit-print-color-adjust:exact;print-color-adjust:exact}' +
        '.cc-logo{width:10.5mm;height:10.5mm;object-fit:contain;background:#fff;border-radius:50%;padding:0.8mm;box-sizing:border-box;flex:0 0 auto}' +
        '.cc-hotel{color:#fff;line-height:1.15}.cc-hotel b{display:block;font-size:9pt;letter-spacing:0.2mm;text-transform:uppercase}.cc-hotel span{font-size:6.5pt;color:#f3e3b0;font-weight:700;letter-spacing:0.4mm;text-transform:uppercase}' +
        '.cc-body{flex:1;display:flex;gap:3.5mm;padding:3mm 4mm 2mm;min-height:0;align-items:center}' +
        '.cc-foto{width:17mm;height:21mm;flex:0 0 auto;border-radius:2mm;background:#dbeaed;border:0.4mm solid #0f4c5c;display:flex;align-items:center;justify-content:center;overflow:hidden;color:#0f4c5c;font-weight:800;font-size:13pt}' +
        '.cc-foto img{width:100%;height:100%;object-fit:cover}' +
        '.cc-info{min-width:0;flex:1;display:flex;flex-direction:column}' +
        '.cc-nome{font-size:11.5pt;font-weight:800;line-height:1.05;color:#0f172a;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}' +
        '.cc-setor{font-size:7.5pt;color:#475569;margin-top:0.6mm;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}' +
        '.cc-lbl{font-size:6pt;font-weight:800;color:#8a6414;letter-spacing:0.5mm;margin-top:auto}' +
        '.cc-pin{font-size:21pt;font-weight:800;letter-spacing:2.2mm;color:#0f4c5c;line-height:1.05;font-variant-numeric:tabular-nums}' +
        '.cc-aviso{height:6mm;flex:0 0 6mm;background:#0f4c5c;color:#fff;font-size:5.8pt;font-weight:700;letter-spacing:0.2mm;display:flex;align-items:center;justify-content:center;text-transform:uppercase;-webkit-print-color-adjust:exact;print-color-adjust:exact}' +
        '@page{size:A4;margin:0}' +
        '@media print{html{zoom:1!important}html,body.imprimir-cracha{margin:0!important;padding:0!important;background:#fff!important;width:210mm!important;height:auto!important;overflow:visible!important}body.imprimir-cracha > *:not(#crachaImp){display:none!important}' +
        'body.imprimir-cracha #crachaImp,body.imprimir-cracha #crachaImp.ativo{display:block!important;position:static!important;inset:auto!important;width:210mm;margin:0;padding:0;background:#fff;overflow:visible;zoom:1!important}.cr-tool{display:none!important}.cr-sheet{zoom:1!important;margin:0!important;box-shadow:none!important}.cracha{border-color:#cbd5e1}}' +
        '@media (min-width:900px){.ponto-layout{flex-direction:row;align-items:flex-start}' +
        '.ponto-nav{flex-direction:column;align-items:stretch;flex-wrap:nowrap;width:240px;flex:0 0 240px;position:sticky;top:12px;overflow-x:visible;border-right:1px solid #e5e7eb;padding-right:8px}' +
        '.pnav-item{text-align:left}.ponto-main{flex:1}}';
      document.head.appendChild(st);
    } catch (e) {}
  }
  /* ---------- espelho mensal no formato iFPonto: mesma tabela para o administrador e para o funcionário ---------- */
  const SIT_TIPO = { trab: 'Trabalhado', semvt: 'Trabalhado', folga: 'Folga', ferias: 'Férias', falta: 'Falta', faltaJ: 'Falta justificada', atestado: 'Atestado', afast: 'Afastamento', suspensao: 'Suspensão', semEscala: 'Sem escala' };
  const SEM_CARGA = ['folga', 'ferias', 'faltaJ', 'atestado', 'afast', 'suspensao', 'semEscala', 'fora'];
  /* Situação de cada dia por funcionário, tirada da escala (vtModelo) e dos feriados do mês. Vai para o servidor ao abrir a aba Ponto. */
  function snapshotMes(mes) {
    const snap = {}, fer = {}, lin = {};
    if (typeof feriadosLista === 'function') (feriadosLista() || []).forEach(x => { if (x && x.data && x.data.slice(0, 7) === mes) fer[x.data] = x.nome || 'Feriado'; });
    if (temEscala() && typeof vtModelo === 'function') {
      try { (vtModelo(mes).linhas || []).forEach(l => { lin[l.id] = {}; (l.cel || []).forEach(c => { lin[l.id][c.d] = c.tipo; }); }); }
      catch (e) { /* sem dados de escala: o espelho mostra só as batidas */ }
    }
    funcionariosAtivos().forEach(f => { snap[f.id] = { t: lin[f.id] || {}, f: fer }; });
    return snap;
  }
  /* Uma linha por dia do mês. marcas: [{dia, hora, tipo, o}] ordenadas por hora. cal: {t: {dia: tipo}, f: {dia: feriado}} */
  /* Data em que o ponto passou a ser registrado no sistema. Dias antes dela não geram saldo negativo (não há batidas para eles). */
  const INICIO_APURACAO = '2027-01-01';
  function linhasEspelho(mes, marcas, cal, hoje, jor, lanc) {
    const porDia = {};
    (marcas || []).forEach(m => { (porDia[m.dia] = porDia[m.dia] || []).push(m); });
    const dim = new Date(Date.UTC(+mes.slice(0, 4), +mes.slice(5, 7), 0)).getUTCDate();
    const dias = [];
    for (let n = 1; n <= dim; n++) {
      const dt = mes + '-' + pad2(n);
      const ms = (porDia[dt] || []).slice().sort((a, b) => String(a.hora).localeCompare(String(b.hora)));
      const tp = (cal && cal.t && cal.t[dt]) || 'fora';
      const fer = cal && cal.f ? cal.f[dt] : null;
      const passou = dt <= hoje;
      let min = 0, aberto = null;
      ms.forEach(m => { if (m.tipo === 'entrada') aberto = hm(m.hora); else if (aberto != null) { min += hm(m.hora) - aberto; aberto = null; } });
      const trabalhou = ms.length > 0;
      const tl = !trabalhou && lanc ? lanc[dt] : null;
      let sit;
      /* feriado trabalhado sem folga compensatória (FOLGA FERIADO ou COMPENSADO lançada) é pago em dobro; as horas não duplicam no banco */
      const compensado = !!(lanc && lanc[dt] && /FOLGA FERIADO|COMPENSADO/i.test(lanc[dt]));
      const dobro = trabalhou && fer && !compensado ? min : 0;
      if (trabalhou) sit = fer ? (dobro ? 'Feriado trabalhado · pagar em dobro' : 'Feriado trabalhado · compensado') : tp === 'folga' ? 'Trabalhou (folga)' : 'Trabalhado';
      else if (fer) sit = 'Feriado · ' + fer;
      else if (tl) sit = nomeJustificativa(tl);
      else if (tp === 'trab' || tp === 'semvt') sit = !passou ? (dt === hoje ? 'Hoje' : 'Escalado') : dt < INICIO_APURACAO ? 'Antes do início da apuração' : (jor ? 'Falta' : 'Sem jornada cadastrada');
      else sit = SIT_TIPO[tp] || '—';
      let carga = null;
      if (tp === 'trab' || tp === 'semvt' || tp === 'falta') carga = fer ? 0 : (jor ? jor.carga : null);
      else if (SEM_CARGA.indexOf(tp) >= 0 || fer) carga = 0;
      if (tl) carga = 0; /* dia justificado por licença lançada não é falta */
      if (dt < INICIO_APURACAO) carga = null; /* antes do início da apuração: sem batida, sem saldo */
      const conta = passou && carga != null;
      const saldo = conta ? min - carga : 0;
      const atraso = jor && !jor.flexivel && passou && ms.length && ms[0].tipo === 'entrada' && (tp === 'trab' || tp === 'semvt') && !fer ? Math.max(0, hm(ms[0].hora) - hm(jor.entrada)) : 0;
      dias.push({ dt, jorTxt: jor ? (jor.flexivel ? 'flexível' : jor.entrada + '–' + jor.saida) : '—', atraso, ds: DIAS_SEM[new Date(dt + 'T12:00:00').getDay()], tp, sit, ms, min, trabalhou, carga, passou,
        incompleto: ms.length % 2 === 1, extra: conta && saldo > 0 ? saldo : 0, falta: conta && saldo < 0 ? -saldo : 0, dobro });
    }
    return dias;
  }
  function totaisEspelho(dias) {
    const soma = k => dias.reduce((a, d) => a + (d[k] || 0), 0);
    return {
      trab: soma('min'), extra: soma('extra'), falta: soma('falta'), atraso: soma('atraso'), dobro: soma('dobro'),
      dias: dias.filter(d => d.trabalhou).length,
      folgas: dias.filter(d => d.tp === 'folga' && d.passou).length,
      faltas: dias.filter(d => d.sit === 'Falta').length,
      incompletos: dias.filter(d => d.incompleto).length
    };
  }
  function tabelaEspelho(dias) {
    const TH = 'padding:6px 5px;text-align:left;white-space:nowrap;font-size:11px;font-weight:700;border-bottom:2px solid ' + BORDA;
    const TD = 'padding:6px 5px;white-space:nowrap;font-size:12px;border-bottom:1px solid ' + BORDA;
    const heads = ['Data', 'Dia', 'Situação', 'Jornada', 'E1', 'S1', 'E2', 'S2', 'E3', 'S3', 'Atrasos', 'Trabalhado', 'Extras', 'Faltantes'];
    const cor = s => /Falta/.test(s) ? '#b91c1c' : /Trabalhad/.test(s) ? PRI : /Feriado/.test(s) ? OURO : '#6b7280';
    let h = '<div style="overflow-x:auto;-webkit-overflow-scrolling:touch;margin-top:8px"><table style="border-collapse:collapse;width:100%;min-width:760px">';
    h += '<thead><tr>' + heads.map(x => '<th style="' + TH + '">' + x + '</th>').join('') + '</tr></thead><tbody>';
    dias.forEach(d => {
      const slots = [0, 1, 2, 3, 4, 5].map(i => d.ms[i] ? d.ms[i].hora + (d.ms[i].o === 'correcao' || d.ms[i].o === 'admin' ? '*' : '') : '');
      if (d.ms.length > 6) slots[5] += ' +' + (d.ms.length - 6);
      h += '<tr' + (d.ds === 'dom' ? ' style="background:#f9fafb"' : '') + '>' +
        '<td style="' + TD + '">' + d.dt.slice(8) + '/' + d.dt.slice(5, 7) + '</td>' +
        '<td style="' + TD + '">' + d.ds + '</td>' +
        '<td style="' + TD + 'color:' + cor(d.sit) + ';font-weight:600">' + esc(d.sit) + (d.incompleto ? ' ⚠' : '') + '</td>' +
        '<td style="' + TD + '">' + esc(d.jorTxt) + '</td>' +
        slots.map(s => '<td style="' + TD + '">' + esc(s) + '</td>').join('') +
        '<td style="' + TD + '">' + (d.atraso ? fmtHM(d.atraso) : '—') + '</td>' +
        '<td style="' + TD + '">' + (d.trabalhou ? fmtHM(d.min) : '—') + '</td>' +
        '<td style="' + TD + '">' + (d.extra ? '+' + fmtHM(d.extra) : '—') + '</td>' +
        '<td style="' + TD + '">' + (d.falta ? '-' + fmtHM(d.falta) : '—') + '</td></tr>';
    });
    const t = totaisEspelho(dias);
    h += '</tbody><tfoot><tr><td colspan="10" style="' + TD + 'font-weight:700">Totais: ' + t.dias + ' dia(s) trabalhado(s) · folgas ' + t.folgas + ' · faltas ' + t.faltas +
      (t.incompletos ? ' · batidas faltando em ' + t.incompletos + ' dia(s)' : '') + '</td>' +
      '<td style="' + TD + 'font-weight:700">' + fmtHM(t.atraso) + '</td>' +
      '<td style="' + TD + 'font-weight:700">' + fmtHM(t.trab) + '</td>' +
      '<td style="' + TD + 'font-weight:700">+' + fmtHM(t.extra) + '</td>' +
      '<td style="' + TD + 'font-weight:700">-' + fmtHM(t.falta) + '</td></tr></tfoot></table></div>';
    return h;
  }
  /* Resumo mensal de jornada (seção 8): tudo calculado a partir das batidas, da escala e das justificativas aprovadas.
     Compensações, descontos e saldo anterior dependem do banco de horas: aparecem como "—" até essa parte existir. */
  function resumoMes(dias, fid) {
    const t = totaisEspelho(dias);
    const bnc = fid ? estado.banco[fid] : null;
    const mes = dias.length ? dias[0].dt.slice(0, 7) : '';
    const just = {};
    (estado.just || []).forEach(j => {
      if (j.f !== fid || j.status !== 'aprovada') return;
      const ini = j.dia, fim = j.dia_fim || j.dia;
      dias.forEach(d => { if (d.dt >= ini && d.dt <= fim) just[d.dt] = j.tipo; });
    });
    const previstas = dias.reduce((a, d) => a + (d.carga || 0), 0);
    const semBatida = dias.filter(d => d.sit === 'Falta');
    const faltasJ = semBatida.filter(d => just[d.dt] === 'falta' || just[d.dt] === 'atestado').length;
    const faltasI = semBatida.length - faltasJ;
    const atrasos = dias.filter(d => d.atraso > 0).length;
    const feriadosTrab = dias.filter(d => d.trabalhou && /Feriado/.test(d.sit)).length;
    const afast = dias.filter(d => ['afast', 'suspensao', 'atestado'].indexOf(d.tp) >= 0 || just[d.dt] === 'atestado').length;
    const saldo = t.extra - t.falta;
    const incompletos = t.incompletos;
    const tile = (rot, val, cor, bg) => '<div style="background:' + bg + ';border-radius:8px;padding:8px 10px"><div class="small" style="color:#6b7280">' + rot + '</div><div style="font-weight:700;color:' + cor + ';font-size:15px">' + val + '</div></div>';
    const sinal = v => (v >= 0 ? '+' : '-') + fmtHM(Math.abs(v));
    const cinza = '#6b7280', verde = PRI, vermelho = '#b91c1c', amarelo = '#92400e', azul = '#1d4ed8';
    const pend = [];
    if (incompletos) pend.push(incompletos + ' batida(s) incompleta(s)');
    if (faltasI) pend.push(faltasI + ' falta(s) sem justificativa');
    if (t.dobro) pend.push('Feriado trabalhado a pagar em dobro: ' + fmtHM(t.dobro));
    return '<div class="card mb" style="margin-top:10px;padding:12px;border:1px solid ' + BORDA + '"><b>Resumo mensal de jornada</b>' +
      '<div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:8px;margin-top:8px">' +
      tile('Saldo do mês', sinal(saldo), saldo >= 0 ? verde : vermelho, saldo >= 0 ? '#e3f3ec' : '#fdecec') +
      tile('Horas extras positivas', '+' + fmtHM(t.extra), verde, '#e3f3ec') +
      tile('Horas negativas', '-' + fmtHM(t.falta), vermelho, '#fdecec') +
      tile('Horas previstas', fmtHM(previstas), cinza, '#f1f5f7') +
      tile('Horas trabalhadas', fmtHM(t.trab), cinza, '#f1f5f7') +
      tile('Dias trabalhados', String(t.dias), cinza, '#f1f5f7') +
      tile('Folgas', String(t.folgas), cinza, '#f1f5f7') +
      tile('Faltas justificadas', String(faltasJ), cinza, '#f1f5f7') +
      tile('Faltas injustificadas', String(faltasI), faltasI ? vermelho : cinza, faltasI ? '#fdecec' : '#f1f5f7') +
      tile('Atrasos', String(atrasos), atrasos ? amarelo : cinza, atrasos ? '#fdf3dc' : '#f1f5f7') +
      tile('Feriados trabalhados', String(feriadosTrab), cinza, '#f1f5f7') +
      tile('Dias de afastamento', String(afast), cinza, '#f1f5f7') +
      tile('Horas compensadas', bnc ? fmtHM(bnc.totais.compensacao) : '…', azul, '#e0ecff') +
      tile('Horas descontadas', bnc ? fmtHM(bnc.totais.desconto) : '…', cinza, '#f1f5f7') +
      tile('Horas pagas', bnc ? fmtHM(bnc.totais.pagamento) : '…', cinza, '#f1f5f7') +
      tile('Saldo do banco', bnc ? sinal(bnc.saldo_minutos) : '…', bnc && bnc.saldo_minutos < 0 ? vermelho : verde, bnc && bnc.saldo_minutos < 0 ? '#fdecec' : '#e3f3ec') +
      tile('Saldo do mês anterior', '—', cinza, '#f1f5f7') +
      '</div>' + (pend.length ? '<div class="small" style="margin-top:8px;color:' + amarelo + '">Pendências: ' + pend.join(' · ') + '</div>' : '') +
      '<div class="small muted" style="margin-top:6px">Saldo do banco = créditos menos compensações, pagamentos e descontos lançados. O saldo do mês anterior ainda não é calculado a partir do histórico de batidas.</div></div>';
  }
  function espelhoFuncionario(dias, extra, fid) {
    const t = totaisEspelho(dias);
    const chip = (x, c) => '<span style="background:#f3f4f6;color:' + (c || '#374151') + ';border-radius:999px;padding:2px 9px;font-size:12px;font-weight:600">' + x + '</span>';
    return (extra || '') + '<div style="margin-top:8px;display:flex;gap:6px;flex-wrap:wrap">' +
      chip(t.dias + (t.dias === 1 ? ' dia trabalhado' : ' dias trabalhados')) + chip('Trabalhado ' + fmtHM(t.trab)) +
      chip('Atrasos ' + fmtHM(t.atraso)) + chip('Extras +' + fmtHM(t.extra), PRI) + chip('Faltantes -' + fmtHM(t.falta), '#b91c1c') + '</div>' + tabelaEspelho(dias) + resumoMes(dias, fid);
  }
  /* Banco de horas: lista e saldo do funcionário; carrega sob demanda e redesenha ao chegar. */
  function bancoDe(fid) {
    if (!fid) return null;
    if (estado.banco[fid]) return estado.banco[fid];
    if (!estado.banco['_carregando_' + fid]) {
      estado.banco['_carregando_' + fid] = true;
      rpc('ponto_listar_banco', { p_funcionario: fid }).then(r => {
        estado.banco[fid] = r || { saldo_minutos: 0, totais: { credito: 0, compensacao: 0, pagamento: 0, desconto: 0 }, lancamentos: [] };
        delete estado.banco['_carregando_' + fid];
        if (root.render) root.render();
      }).catch(() => { delete estado.banco['_carregando_' + fid]; });
    }
    return null;
  }
  const sinalBanco = v => (v >= 0 ? '+' : '-') + fmtHM(Math.abs(v));
  /* Lista de justificativas do iFractal (chave = valor gravado; nome = texto mostrado). */
  const JUSTIFICATIVAS = ['ACIDENTE DE TRABALHO', 'AFASTAMENTO CURSO', 'AFASTAMENTO DO PAIS', 'ATESTADO MEDICO', 'AUXILIO ACIDENTE', 'AUXILIO DOENCA',
    'CASAMENTO', 'COMPENSADO', 'DEMITIDO', 'DOACAO DE SANGUE', 'FALECIMENTO PESSOA FAMILIA', 'FERIAS', 'FOLGA FERIADO',
    'LICENCA DOENCA FAMILIA', 'LICENCA MATERNIDADE', 'LICENCA PATERNIDADE', 'LICENCA PREMIO', 'LICENCA SEM REMUNERACAO',
    'LICENCA TRATAMENTO DE SAUDE', 'RECESSO', 'SUBSTITUICAO', 'SUSPENSAO'];
  const nomeJustificativa = k => { const t = String(k || '').toLowerCase(); return t.charAt(0).toUpperCase() + t.slice(1); };
  /* dia -> tipo, para os dias de licença lançados do funcionário */
  function diasLancadosDe(fid) {
    const m = {};
    (estado.dias || []).forEach(x => {
      if (x.f !== fid) return;
      for (let d = new Date(x.ini + 'T12:00:00'), fim = x.fim; ; d.setDate(d.getDate() + 1)) {
        const iso = d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
        m[iso] = x.tipo;
        if (iso >= fim) break;
      }
    });
    return m;
  }
  function licBloco(fid) {
    const lista = (estado.dias || []).filter(x => x.f === fid);
    const linhas = lista.length ? lista.map(x => '<tr><td style="padding:4px 8px">' + esc(x.ini.split('-').reverse().join('/')) + ' a ' + esc(x.fim.split('-').reverse().join('/')) + '</td>' +
      '<td style="padding:4px 8px">' + esc(nomeJustificativa(x.tipo)) + '</td><td style="padding:4px 8px;text-align:right">' + x.quantidade + (x.quantidade === 1 ? ' dia' : ' dias') + '</td>' +
      '<td style="padding:4px 8px" class="small muted">' + esc(x.lancado_por) + ' · ' + esc(x.lancado_em) + '</td></tr>').join('')
      : '<tr><td colspan="4" class="muted" style="padding:8px">Nenhuma licença lançada.</td></tr>';
    return '<div class="card mb" style="margin-top:10px;padding:12px;border:1px solid ' + BORDA + '">' +
      '<div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap"><b style="flex:1">Licenças de dias</b>' +
      '<button class="btn sm pri" data-act="pontoLicencaLancar" data-id="' + esc(fid) + '">Justificar / lançar licenças</button></div>' +
      '<div style="overflow-x:auto;margin-top:8px"><table style="width:100%;border-collapse:collapse;font-size:13px"><thead><tr style="text-align:left;color:#6b7280">' +
      '<th style="padding:4px 8px">Período</th><th style="padding:4px 8px">Justificativa</th><th style="padding:4px 8px;text-align:right">Dias</th><th style="padding:4px 8px">Lançado por</th></tr></thead>' +
      '<tbody>' + linhas + '</tbody></table></div></div>';
  }
  /* Janela igual à do iFractal: "Justificar" (um dia, com horas parciais e observação) ou "Lançar licenças de dias"
     (justificativa, data início, quantidade de dias e data fim calculada). Só administrador. Não altera marcações. */
  function lancarLicencas(fid) {
    const f = funcionariosAtivos().find(x => x.id === fid);
    const hoje = hojeISO();
    const opcoes = JUSTIFICATIVAS.map(k => '<option value="' + k + '">' + esc(nomeJustificativa(k)) + '</option>').join('');
    const w = abrirModal('<div class="mh">Justificar / lançar licenças</div><div class="mbd">' +
      '<p class="small muted">' + esc(f ? f.nome : '') + '. Lançamento não é apagado: para corrigir, faça outro lançamento.</p>' +
      '<div style="display:flex;gap:14px;flex-wrap:wrap;margin-bottom:8px">' +
      '<label class="small" style="display:flex;gap:6px;align-items:center"><input type="radio" name="lModo" value="justificar" checked> Justificar</label>' +
      '<label class="small" style="display:flex;gap:6px;align-items:center"><input type="radio" name="lModo" value="licenca"> Lançar licenças de dias</label></div>' +
      '<label class="small" style="display:block">Justificativa *<select id="lJust" style="width:100%;margin-top:3px"><option value="">Escolha</option>' + opcoes + '</select></label>' +
      '<div id="lCampoJ" style="display:flex;gap:8px;margin-top:8px;flex-wrap:wrap">' +
      '<label class="small" style="flex:1;min-width:140px">Data *<input id="lDiaJ" type="date" value="' + hoje + '" style="width:100%;margin-top:3px"></label>' +
      '<label class="small" style="flex:1;min-width:140px">Horas justificadas (parcial, HH:MM)<input id="lMinJ" placeholder="vazio = dia inteiro" style="width:100%;margin-top:3px"></label></div>' +
      '<label id="lCampoJ2" class="small" style="display:block;margin-top:8px">Observação<textarea id="lObs" rows="2" style="width:100%;margin-top:3px"></textarea></label>' +
      '<div id="lCampoL" style="display:none;gap:8px;margin-top:8px;flex-wrap:wrap">' +
      '<label class="small" style="flex:1;min-width:140px">Data início *<input id="lIni" type="date" value="' + hoje + '" style="width:100%;margin-top:3px"></label>' +
      '<label class="small" style="flex:1;min-width:120px">Quantidade de dias *<input id="lQtd" type="number" min="1" max="366" value="1" style="width:100%;margin-top:3px"></label>' +
      '<label class="small" style="flex:1;min-width:140px">Data fim<input id="lFim" type="date" disabled style="width:100%;margin-top:3px"></label></div>' +
      '<div id="lErro" class="small" style="color:#b91c1c;min-height:16px;margin-top:6px"></div></div>' +
      '<div class="mf"><button class="btn" data-av="cancelar">Cancelar</button><button class="btn pri" data-av="ok">Salvar</button></div>');
    const modo = () => (w.querySelector('input[name="lModo"]:checked') || {}).value || 'justificar';
    const mostrar = () => {
      const lic = modo() === 'licenca';
      w.querySelector('#lCampoJ').style.display = lic ? 'none' : 'flex';
      w.querySelector('#lCampoJ2').style.display = lic ? 'none' : 'block';
      w.querySelector('#lCampoL').style.display = lic ? 'flex' : 'none';
    };
    const calcFim = () => {
      const ini = w.querySelector('#lIni').value, q = parseInt(w.querySelector('#lQtd').value, 10);
      if (!ini || !(q >= 1)) { w.querySelector('#lFim').value = ''; return; }
      const d = new Date(ini + 'T12:00:00'); d.setDate(d.getDate() + q - 1);
      w.querySelector('#lFim').value = d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
    };
    w.querySelectorAll('input[name="lModo"]').forEach(r => r.addEventListener('change', mostrar));
    w.querySelector('#lIni').addEventListener('input', calcFim);
    w.querySelector('#lQtd').addEventListener('input', calcFim);
    mostrar(); calcFim();
    w.querySelector('[data-av="cancelar"]').onclick = () => fecharModal(w);
    w.querySelector('[data-av="ok"]').onclick = async () => {
      const tipo = w.querySelector('#lJust').value;
      if (!tipo) { w.querySelector('#lErro').textContent = 'Escolha a justificativa.'; return; }
      try {
        let r;
        if (modo() === 'licenca') {
          r = await rpc('ponto_lancar_dias', { p_funcionario: fid, p_tipo: tipo, p_dia_ini: w.querySelector('#lIni').value, p_quantidade: parseInt(w.querySelector('#lQtd').value, 10) });
        } else {
          const txt = w.querySelector('#lMinJ').value.trim();
          let minutos = null;
          if (txt) {
            const m = /^(\d{1,2}):([0-5]\d)$/.exec(txt);
            if (!m) { w.querySelector('#lErro').textContent = 'Informe as horas no formato HH:MM, ou deixe vazio para o dia inteiro.'; return; }
            minutos = (+m[1]) * 60 + (+m[2]);
          }
          r = await rpc('ponto_lancar_justificativa', { p_funcionario: fid, p_tipo: tipo, p_dia: w.querySelector('#lDiaJ').value, p_minutos: minutos, p_observacao: w.querySelector('#lObs').value || '' });
        }
        if (r && r.ok === false) { w.querySelector('#lErro').textContent = MSG[r.erro] || 'Não foi possível lançar.'; return; }
        fecharModal(w); toast(modo() === 'licenca' ? 'Licença lançada.' : 'Justificativa lançada.');
        estado.dias = (await rpc('ponto_listar_dias')) || estado.dias;
        if (root.render) root.render();
      } catch (e) { w.querySelector('#lErro').textContent = msgErro(e); }
    };
  }
  const TIPO_BANCO = { credito: 'Crédito', compensacao: 'Compensação', pagamento: 'Pagamento', desconto: 'Desconto' };
  function bancoBloco(fid) {
    const b = bancoDe(fid);
    const cab = '<div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-top:10px"><b style="flex:1">Banco de horas</b>' +
      '<button class="btn sm pri" data-act="pontoBancoLancar" data-id="' + esc(fid) + '">Lançar no banco</button></div>';
    if (!b) return '<div class="card mb" style="margin-top:10px;padding:12px;border:1px solid ' + BORDA + '">' + cab + '<p class="small muted">Carregando banco de horas…</p></div>';
    const lista = (b.lancamentos || []).slice(0, 10);
    const linhas = lista.length ? lista.map(x => '<tr><td style="padding:4px 8px">' + esc(x.dia.split('-').reverse().join('/')) + '</td><td style="padding:4px 8px">' + esc(TIPO_BANCO[x.tipo] || x.tipo) + '</td>' +
      '<td style="padding:4px 8px;text-align:right">' + (x.tipo === 'credito' ? '+' : '-') + fmtHM(x.minutos) + '</td><td style="padding:4px 8px">' + esc(x.motivo) + '</td>' +
      '<td style="padding:4px 8px" class="small muted">' + esc(x.lancado_por) + ' · ' + esc(x.lancado_em) + '</td></tr>').join('')
      : '<tr><td colspan="5" class="muted" style="padding:8px">Nenhum lançamento.</td></tr>';
    return '<div class="card mb" style="margin-top:10px;padding:12px;border:1px solid ' + BORDA + '">' + cab +
      '<div class="small muted" style="margin-top:4px">Saldo atual: <b style="color:' + (b.saldo_minutos < 0 ? '#b91c1c' : PRI) + '">' + sinalBanco(b.saldo_minutos) + '</b> · crédito ' + fmtHM(b.totais.credito) +
      ' · compensado ' + fmtHM(b.totais.compensacao) + ' · pago ' + fmtHM(b.totais.pagamento) + ' · descontado ' + fmtHM(b.totais.desconto) + '</div>' +
      '<div style="overflow-x:auto;margin-top:8px"><table style="width:100%;border-collapse:collapse;font-size:13px"><thead><tr style="text-align:left;color:#6b7280">' +
      '<th style="padding:4px 8px">Data</th><th style="padding:4px 8px">Tipo</th><th style="padding:4px 8px;text-align:right">Horas</th><th style="padding:4px 8px">Motivo</th><th style="padding:4px 8px">Lançado por</th></tr></thead>' +
      '<tbody>' + linhas + '</tbody></table></div></div>';
  }
  /* Lançar no banco: só administrador. Não apaga nada; correção é outro lançamento. Não altera marcações. */
  /* Batida esquecida: o administrador inclui a entrada ou a saída que faltou. Entra como 'admin', com motivo e
     auditoria. Não altera nem apaga as batidas que já existem. */
  function incluirBatida(fid) {
    const f = funcionariosAtivos().find(x => x.id === fid);
    const hoje = hojeISO();
    const w = abrirModal('<div class="mh">Incluir batida esquecida</div><div class="mbd">' +
      '<p class="small muted">' + esc(f ? f.nome : '') + '. Para corrigir uma batida errada, inclua a certa com o motivo. Nada é apagado.</p>' +
      '<div style="display:flex;gap:8px;flex-wrap:wrap">' +
      '<label class="small" style="flex:1;min-width:120px">Tipo<select id="iTipo" style="width:100%;margin-top:3px"><option value="entrada">Entrada</option><option value="expediente_saida">Saída</option></select></label>' +
      '<label class="small" style="flex:1;min-width:140px">Data<input id="iDia" type="date" max="' + hoje + '" value="' + hoje + '" style="width:100%;margin-top:3px"></label>' +
      '<label class="small" style="flex:1;min-width:110px">Hora<input id="iHora" type="time" style="width:100%;margin-top:3px"></label></div>' +
      '<label class="small" style="display:block;margin-top:8px">Motivo<textarea id="iMotivo" rows="2" placeholder="Ex.: esqueceu de bater a saída" style="width:100%;margin-top:3px"></textarea></label>' +
      '<div id="iErro" class="small" style="color:#b91c1c;min-height:16px;margin-top:6px"></div></div>' +
      '<div class="mf"><button class="btn" data-av="cancelar">Cancelar</button><button class="btn pri" data-av="ok">Incluir</button></div>');
    w.querySelector('[data-av="cancelar"]').onclick = () => fecharModal(w);
    w.querySelector('[data-av="ok"]').onclick = async () => {
      const hora = w.querySelector('#iHora').value;
      const motivo = w.querySelector('#iMotivo').value.trim();
      if (!hora) { w.querySelector('#iErro').textContent = 'Informe a hora.'; return; }
      if (!motivo) { w.querySelector('#iErro').textContent = 'Informe o motivo.'; return; }
      try {
        const r = await rpc('ponto_incluir_batida', { p_funcionario: fid, p_dia: w.querySelector('#iDia').value, p_hora: hora, p_rotulo: w.querySelector('#iTipo').value, p_motivo: motivo });
        if (r && r.ok === false) { w.querySelector('#iErro').textContent = MSG[r.erro] || 'Não foi possível incluir a batida.'; return; }
        fecharModal(w); toast('Batida incluída.');
        estado.mes = null; carregar();
      } catch (e) { w.querySelector('#iErro').textContent = msgErro(e); }
    };
  }
  function lancarBanco(fid) {
    const f = funcionariosAtivos().find(x => x.id === fid);
    const hoje = hojeISO();
    const w = abrirModal('<div class="mh">Lançar no banco de horas</div><div class="mbd">' +
      '<p class="small muted">' + esc(f ? f.nome : '') + '. Lançamento não é apagado: para corrigir, faça outro lançamento com o motivo.</p>' +
      '<label class="small" style="display:block">Tipo<select id="bTipo" style="width:100%;margin-top:3px"><option value="credito">Crédito: horas extras que entram no banco</option>' +
      '<option value="compensacao">Compensação: folga paga com horas do banco</option><option value="pagamento">Pagamento: horas do banco pagas</option>' +
      '<option value="desconto">Desconto: horas devidas descontadas do banco</option></select></label>' +
      '<div style="display:flex;gap:8px;margin-top:8px;flex-wrap:wrap"><label class="small" style="flex:1;min-width:140px">Data<input id="bDia" type="date" max="' + hoje + '" value="' + hoje + '" style="width:100%;margin-top:3px"></label>' +
      '<label class="small" style="flex:1;min-width:120px">Horas (HH:MM)<input id="bHoras" placeholder="01:30" style="width:100%;margin-top:3px"></label></div>' +
      '<label class="small" style="display:block;margin-top:8px">Motivo<textarea id="bMotivo" rows="2" style="width:100%;margin-top:3px"></textarea></label>' +
      '<div id="bErro" class="small" style="color:#b91c1c;min-height:16px;margin-top:6px"></div></div>' +
      '<div class="mf"><button class="btn" data-av="cancelar">Cancelar</button><button class="btn pri" data-av="ok">Lançar</button></div>');
    w.querySelector('[data-av="cancelar"]').onclick = () => fecharModal(w);
    w.querySelector('[data-av="ok"]').onclick = async () => {
      const m = /^(\d{1,4}):([0-5]\d)$/.exec(w.querySelector('#bHoras').value.trim());
      if (!m) { w.querySelector('#bErro').textContent = 'Informe as horas no formato HH:MM.'; return; }
      const minutos = (+m[1]) * 60 + (+m[2]);
      try {
        const r = await rpc('ponto_lancar_banco', { p_funcionario: fid, p_tipo: w.querySelector('#bTipo').value, p_dia: w.querySelector('#bDia').value, p_minutos: minutos, p_motivo: w.querySelector('#bMotivo').value || '' });
        if (r && r.ok === false) { w.querySelector('#bErro').textContent = MSG[r.erro] || 'Não foi possível lançar.'; return; }
        fecharModal(w); toast('Lançado no banco de horas.');
        delete estado.banco[fid];
        if (root.render) root.render();
      } catch (e) { w.querySelector('#bErro').textContent = msgErro(e); }
    };
    setTimeout(() => { const i = w.querySelector('#bHoras'); if (i) i.focus(); }, 50);
  }
  /* Fechamento do mês: fechar só meses encerrados; reabrir exige justificativa. Não altera marcações. */
  function barraFechamento() {
    const mes = mesPonto(), passado = mes < mesAtual();
    const fe = (estado.fech || []).find(x => x.mes === mes);
    const fechado = !!(fe && fe.fechado);
    let txt;
    if (fechado) txt = 'Mês fechado em ' + fe.fechado_em + ' por ' + (fe.fechado_por || '—') + '. Correções deste mês não podem ser aprovadas.';
    else if (fe && fe.reaberto_em) txt = 'Mês aberto. Reaberto em ' + fe.reaberto_em + ' por ' + (fe.reaberto_por || '—') + ': ' + (fe.justificativa || '');
    else txt = passado ? 'Mês aberto.' : 'Mês em andamento: só dá para fechar depois que ele terminar.';
    return '<div class="card mb" style="padding:10px 12px;border:1px solid ' + BORDA + ';display:flex;gap:8px;align-items:center;flex-wrap:wrap">' +
      '<div style="flex:1;min-width:180px"><b>' + (fechado ? 'Fechado' : 'Aberto') + '</b> <span class="small muted">· ' + esc(mes.slice(5, 7) + '/' + mes.slice(0, 4)) + '</span><div class="small muted">' + esc(txt) + '</div></div>' +
      (fechado ? '<button class="btn sm" data-act="pontoReabrir">Reabrir mês</button>'
        : '<button class="btn sm pri" data-act="pontoFechar"' + (passado ? '' : ' disabled') + '>Fechar mês</button>') + '</div>';
  }
  /* ---------- Crachás e PIN ---------- */
  function fmtDataBR(iso) { const p = String(iso || '').split('-'); return p.length === 3 ? p[2] + '/' + p[1] + '/' + p[0] : ''; }
  function vCrachas(lista) {
    const setores = [];
    lista.forEach(f => { const id = String(f.setorId == null ? '' : f.setorId); if (id && setores.indexOf(id) < 0) setores.push(id); });
    const setorNome = id => (typeof nomeSetor === 'function' ? nomeSetor(id) : '') || 'Setor ' + id;
    const sel = estado.setorCr || '';
    const alvo = lista.filter(f => !sel || String(f.setorId) === sel);
    const comPin = alvo.filter(f => estado.pins.indexOf(f.id) >= 0).length;
    let h = '<div class="card mb" style="padding:10px 12px;display:flex;gap:8px;flex-wrap:wrap;align-items:center">' +
      '<label class="small">Setor <select data-act="pontoCrSetor" style="padding:6px;min-width:170px"><option value="">Todos os setores</option>' +
      setores.map(id => '<option value="' + esc(id) + '"' + (sel === id ? ' selected' : '') + '>' + esc(setorNome(id)) + '</option>').join('') + '</select></label>' +
      '<button class="btn pri sm" data-act="pontoCrImprimirTodos" ' + (comPin ? '' : 'disabled') + '>Imprimir crachás (' + comPin + ')</button>' +
      '<button class="btn sm" data-act="pontoGerarPins">Gerar PIN para quem não tem</button></div>';
    if (!alvo.length) return h + '<p class="muted">Nenhum funcionário ativo.</p>';
    h += '<div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:8px">' + alvo.map(f => {
      const tem = estado.pins.indexOf(f.id) >= 0;
      return '<div class="card" style="padding:10px 12px;margin:0">' +
        '<b>' + esc(f.nome) + '</b><div class="small muted">' + esc([setorNome(f.setorId), f.funcao].filter(Boolean).join(' · ')) + '</div>' +
        '<div class="small" style="margin-top:6px">PIN: <b>' + (tem ? '••••' : 'sem PIN') + '</b></div>' +
        '<div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:8px">' +
        (tem ? '<button class="btn sm" data-act="pontoVerPin" data-id="' + esc(f.id) + '">Ver PIN</button>' : '') +
        '<button class="btn sm" data-act="pontoNovoPin" data-id="' + esc(f.id) + '">' + (tem ? 'Gerar novo PIN' : 'Gerar PIN') + '</button>' +
        (tem ? '<button class="btn sm pri" data-act="pontoCrImprimir" data-id="' + esc(f.id) + '">Imprimir crachá</button>' : '') +
        '</div></div>';
    }).join('') + '</div>';
    return h;
  }
  function crachaHTML(f, pin) {
    const setor = typeof nomeSetor === 'function' ? nomeSetor(f.setorId) : '';
    const ini = String(f.nome || '').trim().split(/\s+/).slice(0, 2).map(p => p[0] || '').join('').toUpperCase();
    const foto = f.foto && /^data:image\//.test(f.foto)
      ? '<img src="' + f.foto + '" alt="">'
      : '<span>' + esc(ini || '?') + '</span>';
    return '<div class="cracha cc">' +
      '<div class="cc-head"><img class="cc-logo" src="logo.png" alt=""><div class="cc-hotel"><b>Hotel Fazenda Oásis</b><span>Ponto digital</span></div></div>' +
      '<div class="cc-body">' +
      '<div class="cc-foto">' + foto + '</div>' +
      '<div class="cc-info"><div class="cc-nome">' + esc(f.nome) + '</div>' +
      '<div class="cc-setor">' + esc(setor || f.funcao || '') + '</div>' +
      '<div class="cc-lbl">SEU PIN DE PONTO</div>' +
      '<div class="cc-pin">' + esc(pin) + '</div></div>' +
      '</div>' +
      '<div class="cc-aviso">PIN pessoal e intransferível. Não compartilhe.</div>' +
      '</div>';
  }
  async function imprimirCrachas(ids) {
    const lista = funcionariosAtivos().filter(f => ids.indexOf(f.id) >= 0);
    if (!lista.length) { toast('Nenhum crachá para imprimir.'); return; }
    const cards = [];
    const semPin = [];
    for (const f of lista) {
      try {
        const pin = await rpc('ponto_ver_pin', { p_funcionario: f.id });
        await rpc('ponto_registrar_cracha', { p_funcionario: f.id });
        cards.push(crachaHTML(f, pin));
      } catch (e) {
        if (e && (e.code === 'SEM_PIN' || /SEM_PIN/.test(String(e.message || '')))) semPin.push(f.nome);
        else { toast(msgErro(e)); return; }
      }
    }
    if (!cards.length) {
      toast('Não há crachá para imprimir. Sem PIN salvo para: ' + semPin.join(', ') + '. Use "Gerar novo PIN" e imprima de novo.');
      return;
    }
    if (semPin.length) toast('Não impresso (sem PIN salvo, use "Gerar novo PIN"): ' + semPin.join(', '));
    let folha = document.getElementById('crachaImp');
    if (!folha) { folha = document.createElement('div'); folha.id = 'crachaImp'; document.body.appendChild(folha); }
    /* Celular bloqueia a impressão feita depois de chamadas de rede. Por isso a folha abre
       na tela e o botão Imprimir é tocado pelo usuário, que liga a impressão no próprio toque. */
    const folhas = [];
    for (let k = 0; k < cards.length; k += 8) folhas.push('<div class="cr-sheet">' + cards.slice(k, k + 8).join('') + '</div>');
    const nFolhas = folhas.length;
    folha.innerHTML = '<div class="cr-tool"><div class="cr-info">' + cards.length + ' cartão(ões) · ' + nFolhas + ' folha(s) A4 · cartão 85,6 × 54 mm</div>' +
      '<button type="button" class="btn" id="crImprimir">Imprimir / salvar PDF</button>' +
      '<button type="button" class="btn sec" id="crFechar">Fechar</button></div>' + folhas.join('');
    const ajustar = () => { const w = Math.min(1, (window.innerWidth - 24) / 793.7); folha.style.setProperty('--zc', String(w)); };
    ajustar(); window.addEventListener('resize', ajustar);
    folha.classList.add('ativo');
    const fechar = () => { folha.classList.remove('ativo'); document.body.classList.remove('imprimir-cracha'); };
    document.getElementById('crFechar').addEventListener('click', fechar);
    document.getElementById('crImprimir').addEventListener('click', () => {
      document.body.classList.add('imprimir-cracha');
      window.addEventListener('afterprint', function fim() { document.body.classList.remove('imprimir-cracha'); window.removeEventListener('afterprint', fim); });
      try { window.print(); } catch (e) { toast('Não foi possível abrir a impressão neste aparelho.'); }
    });
  }
  function modalPin(titulo, pin, idFunc, nome) {
    const w = abrirModal('<div class="mh">' + esc(titulo) + '</div><div class="mbd" style="text-align:center">' +
      '<div class="small muted">' + esc(nome) + '</div>' +
      '<div style="font-size:40px;letter-spacing:.3em;font-weight:800;margin:14px 0">' + esc(pin) + '</div>' +
      '<div class="small muted">Este PIN aparece só agora e fica registrado na auditoria.</div></div>' +
      '<div class="mf"><button class="btn" data-av="cancelar">Fechar</button><button class="btn pri" data-av="ok">Imprimir crachá</button></div>', false);
    w.querySelector('[data-av="cancelar"]').onclick = () => fecharModal(w);
    w.querySelector('[data-av="ok"]').onclick = () => { fecharModal(w); imprimirCrachas([idFunc]); };
  }
  /* Ponto do dia, no formato do iFractal: um cartão por funcionário com as batidas do dia escolhido. */
  function addDiaISO(iso, n) { const t = new Date(iso + 'T12:00:00Z'); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); }
  function vPontoDia(lista) {
    const d = estado.diaPD || hojeISO();
    const q = String(estado.buscaPD || '').trim().toLowerCase();
    const nomes = lista.filter(f => !q || String(f.nome).toLowerCase().indexOf(q) >= 0);
    const batidas = fid => estado.marc.filter(m => m.f === fid && m.dia === d).sort((a, b) => String(a.hora).localeCompare(String(b.hora)));
    const partes = d.split('-');
    const rotulo = (d === hojeISO() ? 'Hoje, ' : '') + partes[2] + '/' + partes[1] + '/' + partes[0];
    let h = '<div class="card mb" style="padding:10px 12px;display:flex;gap:8px;align-items:center;flex-wrap:wrap">' +
      '<button class="btn sm" data-act="pontoDiaNav" data-dir="-1" aria-label="Dia anterior">‹</button>' +
      '<b style="min-width:150px;text-align:center">' + esc(rotulo) + '</b>' +
      '<button class="btn sm" data-act="pontoDiaNav" data-dir="1" aria-label="Próximo dia">›</button>' +
      '<input type="search" data-act="pontoDiaBusca" placeholder="Digite o nome do funcionário" value="' + esc(estado.buscaPD || '') + '" style="flex:1;min-width:180px;padding:6px">' +
      '</div>';
    if (!nomes.length) return h + '<p class="muted">Nenhum funcionário encontrado.</p>';
    h += nomes.map(f => {
      const ps = batidas(f.id);
      const chips = ps.length ? ps.map(m => {
        const ent = m.tipo === 'entrada';
        return '<span style="border-radius:8px;padding:4px 8px;font-size:13px;font-weight:700;background:' + (ent ? '#e3f3ec' : '#f1f5f9') + ';color:' + (ent ? PRI : '#334155') + '">' + (ent ? 'Entrada ' : 'Saída ') + esc(String(m.hora).slice(0, 5)) + '</span>';
      }).join(' ') : '<span class="small muted">Sem batidas neste dia</span>';
      return '<div class="card" style="padding:10px 12px;margin-bottom:8px">' +
        '<div style="display:flex;justify-content:space-between;gap:8px;align-items:flex-start;flex-wrap:wrap">' +
        '<div style="min-width:0"><b>' + esc(f.nome) + '</b><div class="small muted">' + esc(f.funcao || '') + '</div></div></div>' +
        '<div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:8px">' + chips + '</div></div>';
    }).join('');
    return h;
  }
  function vMarcacoes(lista) {
    let h = '';
    if (!lista.length) return h + '<p class="muted">Nenhum funcionário ativo.</p>';
    h += barraFechamento();
    /* filtros: setor e funcionário. Com um funcionário escolhido, ‹ › passam para o anterior e o próximo da lista. */
    const setores = [];
    lista.forEach(f => { const id = String(f.setorId == null ? '' : f.setorId); if (id && setores.indexOf(id) < 0) setores.push(id); });
    const setorNome = id => (typeof nomeSetor === 'function' ? nomeSetor(id) : '') || 'Setor ' + id;
    const doSetor = estado.fSetor ? lista.filter(f => String(f.setorId) === estado.fSetor) : lista;
    if (estado.fFunc && doSetor.findIndex(f => f.id === estado.fFunc) < 0) estado.fFunc = '';
    const visiveis = estado.fFunc ? doSetor.filter(f => f.id === estado.fFunc) : doSetor;
    const pos = estado.fFunc ? doSetor.findIndex(f => f.id === estado.fFunc) : -1;
    const sel = 'style="padding:6px;min-width:170px"';
    h += '<div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:10px">' +
      '<label class="small">Setor <select data-act="pontoFiltroSetor" ' + sel + '><option value="">Todos os setores</option>' +
      setores.map(id => '<option value="' + esc(id) + '"' + (estado.fSetor === id ? ' selected' : '') + '>' + esc(setorNome(id)) + '</option>').join('') + '</select></label>' +
      '<label class="small">Funcionário <select data-act="pontoFiltroFunc" ' + sel + '><option value="">Todos</option>' +
      doSetor.map(f => '<option value="' + esc(f.id) + '"' + (estado.fFunc === f.id ? ' selected' : '') + '>' + esc(f.nome) + '</option>').join('') + '</select></label>' +
      (estado.fFunc ? '<button class="btn sm" data-act="pontoNav" data-dir="-1"' + (pos <= 0 ? ' disabled' : '') + '>‹ Anterior</button>' +
        '<button class="btn sm" data-act="pontoNav" data-dir="1"' + (pos >= doSetor.length - 1 ? ' disabled' : '') + '>Próximo ›</button>' : '') + '</div>';
    if (estado.carregando && !estado.mes) h += '<p class="muted">Carregando marcações…</p>';
    const geral = visiveis.reduce((a, f) => {
      const t = totaisEspelho(linhasEspelho(mesPonto(), estado.marc.filter(m => m.f === f.id), (estado.snap || {})[f.id], hojeISO(), (estado.jornadas || {})[f.id] || null, diasLancadosDe(f.id)));
      a.trab += t.trab; a.extra += t.extra; a.falta += t.falta; a.atraso += t.atraso; a.incompletos += t.incompletos; return a;
    }, { trab: 0, extra: 0, falta: 0, atraso: 0, incompletos: 0 });
    h += '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:8px;margin-bottom:12px">' + [['Funcionários', visiveis.length, PRI], ['Horas trabalhadas', fmtHM(geral.trab), PRI], ['Horas extras', '+' + fmtHM(geral.extra), PRI], ['Atrasos', fmtHM(geral.atraso), OURO], ['Faltantes', '-' + fmtHM(geral.falta), '#b91c1c'], ['Banco de horas', (geral.extra - geral.falta >= 0 ? '+' : '-') + fmtHM(Math.abs(geral.extra - geral.falta)), PRI], ['Batidas faltando (dias)', geral.incompletos, OURO]]
      .map(([k, v, cor]) => '<div class="card" style="padding:10px 12px;margin:0;border:1px solid ' + BORDA + '"><div class="small muted">' + k + '</div><div style="font-size:20px;font-weight:700;color:' + cor + '">' + v + '</div></div>').join('') + '</div>';
    const pinBadge = f => { const tem = estado.pins.indexOf(f.id) >= 0; return '<span style="border-radius:999px;padding:2px 9px;font-size:12px;font-weight:700;background:' + (tem ? '#e3f3ec' : '#fdf3dc') + ';color:' + (tem ? PRI : OURO) + '">' + (tem ? 'PIN definido' : 'Sem PIN') + '</span>'; };
    if (!estado.fFunc) {
      /* sem funcionário escolhido: lista de cartões, um por funcionário */
      h += '' +
        '<div style="display:flex;flex-direction:column;gap:6px">' + visiveis.map(f =>
          '<button class="card" data-act="pontoEscolherFunc" data-id="' + esc(f.id) + '" style="text-align:left;padding:9px 12px;border:1px solid ' + BORDA + ';cursor:pointer;display:flex;justify-content:space-between;align-items:center;gap:8px;width:100%;margin:0">' +
          '<span style="min-width:0"><b>' + esc(f.nome) + '</b> <span class="small muted">' + esc(f.funcao || '') + '</span></span>' + pinBadge(f) + '</button>').join('') + '</div>';
    } else {
      const f = visiveis[0];
      if (!f) { h += '<p class="muted">Nenhum funcionário neste filtro.</p>'; return h; }
      const sec = estado.secFunc || 'espelho';
      const SECOES = [['espelho', 'Espelho'], ['jornada', 'Jornada'], ['lanc', 'Lançamentos e licenças'], ['banco', 'Banco de horas'], ['cad', 'Cadastro'], ['pin', 'PIN']];
      const dias = linhasEspelho(mesPonto(), estado.marc.filter(m => m.f === f.id), (estado.snap || {})[f.id], hojeISO(), (estado.jornadas || {})[f.id] || null, diasLancadosDe(f.id));
      h += '<div class="row mb" style="gap:6px;flex-wrap:wrap;align-items:center">' +
        '<button class="btn sm" data-act="pontoEscolherFunc" data-id="">‹ Todos os funcionários</button>' +
        '<b style="margin-left:4px">' + esc(f.nome) + '</b> ' + pinBadge(f) +
        (estado.fFunc ? '' : '') + '</div>';
      h += '<div class="row mb" style="gap:6px;flex-wrap:wrap">' + SECOES.map(([k, t]) => '<button class="btn sm' + (sec === k ? ' pri' : '') + '" data-act="pontoSecFunc" data-sec="' + k + '">' + esc(t) + '</button>').join('') + '</div>';
      if (sec === 'espelho') h += '<div id="pontoEspelho"><div class="card mb" style="padding:12px;border:1px solid ' + BORDA + '">' +
        espelhoFuncionario(dias, cabecalhoEspelho(f), f.id) + '</div>' +
        '<div class="row mb"><button class="btn sm pri" data-act="pontoIncluirBatida" data-id="' + esc(f.id) + '">Incluir batida esquecida</button></div></div>';
      else if (sec === 'jornada') h += '<div id="pontoJornadaSec">' + jornadaBloco(f) + '</div>';
      else if (sec === 'lanc') h += '<div id="pontoLancSec">' + licBloco(f.id) + '</div>';
      else if (sec === 'banco') h += '<div id="pontoBancoSec">' + bancoBloco(f.id) + '</div>';
      else if (sec === 'cad') h += listaCadastro([f]);
      else h += '<div class="card mb" style="padding:12px;border:1px solid ' + BORDA + '"><p class="small muted">PIN de 4 dígitos usado para bater o ponto. O administrador define e redefine aqui.</p>' +
        '<button class="btn' + (estado.pins.indexOf(f.id) >= 0 ? '' : ' pri') + '" data-act="pontoDefinir" data-id="' + esc(f.id) + '" data-nome="' + esc(f.nome) + '">' + (estado.pins.indexOf(f.id) >= 0 ? 'Redefinir PIN' : 'Definir PIN') + '</button></div>';
    }
    return h;
  }
  async function decidirCorrecao(id, aprovar) {
    const w = abrirModal('<div class="mh">' + (aprovar ? 'Aprovar correção' : 'Recusar correção') + '</div><div class="mbd">' +
      '<p class="small muted">' + (aprovar ? 'A batida será incluída como nova marcação. A original não é alterada.' : 'O pedido será recusado e nada será incluído.') + '</p>' +
      '<label class="small" style="display:block">Motivo (opcional)<textarea id="motivoDec" rows="3" style="width:100%;margin-top:3px"></textarea></label>' +
      '<div id="decErro" class="small" style="color:#b91c1c;min-height:16px"></div></div>' +
      '<div class="mf"><button class="btn" data-av="cancelar">Cancelar</button><button class="btn pri" data-av="ok">' + (aprovar ? 'Aprovar' : 'Recusar') + '</button></div>');
    w.querySelector('[data-av="cancelar"]').onclick = () => fecharModal(w);
    w.querySelector('[data-av="ok"]').onclick = async () => {
      try {
        const r = await rpc('ponto_decidir_correcao', { p_id: Number(id), p_aprovar: !!aprovar, p_motivo: w.querySelector('#motivoDec').value || '' });
        if (r && r.ok === false) { w.querySelector('#decErro').textContent = r.erro === 'JA_DECIDIDO' ? 'Este pedido já foi decidido.' : (MSG[r.erro] || 'Não foi possível decidir este pedido.'); return; }
        fecharModal(w); toast(aprovar ? 'Correção aprovada.' : 'Correção recusada.');
        estado.mes = null; carregar(); carregarAba('corr');
      } catch (e) { w.querySelector('#decErro').textContent = msgErro(e); }
    };
  }
  async function decidirJustificativa(id, aprovar) {
    const w = abrirModal('<div class="mh">' + (aprovar ? 'Aprovar justificativa' : 'Recusar justificativa') + '</div><div class="mbd">' +
      '<p class="small muted">Esta decisão não altera as batidas. Ela fica registrada na auditoria.</p>' +
      '<label class="small" style="display:block">Motivo (opcional)<textarea id="motivoJ" rows="3" style="width:100%;margin-top:3px"></textarea></label>' +
      '<div id="jErroDec" class="small" style="color:#b91c1c;min-height:16px"></div></div>' +
      '<div class="mf"><button class="btn" data-av="cancelar">Cancelar</button><button class="btn pri" data-av="ok">' + (aprovar ? 'Aprovar' : 'Recusar') + '</button></div>');
    w.querySelector('[data-av="cancelar"]').onclick = () => fecharModal(w);
    w.querySelector('[data-av="ok"]').onclick = async () => {
      try {
        const r = await rpc('ponto_decidir_justificativa', { p_id: Number(id), p_aprovar: !!aprovar, p_motivo: w.querySelector('#motivoJ').value || '' });
        if (r && r.ok === false) { w.querySelector('#jErroDec').textContent = r.erro === 'JA_DECIDIDO' ? 'Este pedido já foi decidido.' : (MSG[r.erro] || 'Não foi possível decidir este pedido.'); return; }
        fecharModal(w); toast(aprovar ? 'Justificativa aprovada.' : 'Justificativa recusada.');
        carregarAba('corr');
      } catch (e) { w.querySelector('#jErroDec').textContent = msgErro(e); }
    };
  }
  /* Planilha do espelho para Excel. Gera planilha XML do Excel (arquivo .xls): abre direto no Excel. */
  function exportarPlanilha() {
    const mes = mesPonto();
    const lista = funcionariosAtivos().filter(f => !estado.fSetor || String(f.setorId) === estado.fSetor).filter(f => !estado.fFunc || f.id === estado.fFunc);
    const cab = ['Funcionário', 'Matrícula', 'Cargo', 'Setor', 'Data', 'Dia', 'Situação', 'Jornada', 'E1', 'S1', 'E2', 'S2', 'E3', 'S3', 'Atrasos (min)', 'Trabalhado (min)', 'Extras (min)', 'Faltantes (min)'];
    const celula = v => (typeof v === 'number' ? '<Cell><Data ss:Type="Number">' + v + '</Data></Cell>' : '<Cell><Data ss:Type="String">' + esc(v == null ? '' : v) + '</Data></Cell>');
    const linhas = ['<Row>' + cab.map(celula).join('') + '</Row>'];
    lista.forEach(f => {
      const mat = (((typeof S !== 'undefined' && S.rh) || {})[f.id] || {}).profissionais || {};
      const setor = typeof nomeSetor === 'function' ? nomeSetor(f.setorId) : '';
      linhasEspelho(mes, estado.marc.filter(m => m.f === f.id), (estado.snap || {})[f.id], hojeISO(), (estado.jornadas || {})[f.id] || null, diasLancadosDe(f.id)).forEach(d => {
        const slots = [0, 1, 2, 3, 4, 5].map(i => d.ms[i] ? d.ms[i].hora : '');
        linhas.push('<Row>' + [f.nome, mat.matricula || '', f.funcao || '', setor, d.dt.slice(8) + '/' + d.dt.slice(5, 7) + '/' + d.dt.slice(0, 4), d.ds, d.sit, d.jorTxt]
          .concat(slots, [d.atraso, d.min, d.extra, d.falta]).map(celula).join('') + '</Row>');
      });
    });
    const xml = '<?xml version="1.0"?><?mso-application progid="Excel.Sheet"?>' +
      '<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">' +
      '<Worksheet ss:Name="Espelho"><Table>' + linhas.join('') + '</Table></Worksheet></Workbook>';
    const blob = new Blob([xml], { type: 'application/vnd.ms-excel' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'ponto-espelho-' + mes + '.xls';
    document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }
  function exportarCsv() {
    const nomes = {}; funcionariosAtivos().forEach(f => nomes[f.id] = f.nome);
    const linhas = [['Funcionario', 'Data', 'Hora', 'Batida', 'Tipo', 'NSR', 'Origem'].join(';')];
    estado.marc.slice().sort((x, y) => (x.f + x.dia + x.hora).localeCompare(y.f + y.dia + y.hora)).forEach(m => {
      linhas.push([nomes[m.f] || m.f, m.dia.slice(8, 10) + '/' + m.dia.slice(5, 7) + '/' + m.dia.slice(0, 4), m.hora,
        m.r ? rotuloDe(m.r) : (m.tipo === 'entrada' ? 'Entrada' : 'Saída'), m.tipo === 'entrada' ? 'Entrada' : 'Saída',
        m.n || '', m.o === 'correcao' ? 'Correção aprovada' : (m.o === 'admin' ? 'Incluída pelo administrador' : 'Batida')].map(v => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"').join(';'));
    });
    const blob = new Blob(['﻿' + linhas.join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'ponto-' + mesPonto() + '.csv';
    document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }
  function imprimirEspelho() {
    document.body.classList.add('imprimir-ponto');
    const fim = () => { document.body.classList.remove('imprimir-ponto'); window.removeEventListener('afterprint', fim); };
    window.addEventListener('afterprint', fim);
    try { window.print(); } catch (e) { fim(); }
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
  /* Cabeçalho do espelho: logo, matrícula, cargo, setor e mês de referência */
  function cabecalhoEspelho(f) {
    const mat = ((typeof S !== 'undefined' && S.rh) || {})[f.id] || {};
    const pr = mat.profissionais || {};
    const mesTxt = mesPonto().slice(5, 7) + '/' + mesPonto().slice(0, 4);
    const campo = (k, v) => '<div><span class="small muted">' + k + '</span><br><b>' + esc(v || '—') + '</b></div>';
    return '<div style="display:flex;gap:14px;align-items:center;flex-wrap:wrap;margin-top:8px;padding-bottom:8px;border-bottom:1px solid ' + BORDA + '">' +
      '<img src="logo.png" alt="Hotel Fazenda Oásis" style="height:44px;max-width:100%;object-fit:contain">' +
      campo('Matrícula', pr.matricula) + campo('Cargo', f.funcao) + campo('Setor', typeof nomeSetor === 'function' ? nomeSetor(f.setorId) : '') + campo('Mês de referência', mesTxt) + '</div>';
  }
  function jornadaBloco(f) {
    const j = (estado.jornadas || {})[f.id];
    const txt = !j ? '<b>Sem jornada cadastrada.</b> Atrasos, faltas e extras não são calculados para este funcionário.'
      : j.flexivel ? 'Horário <b>flexível</b>: o dia vale pela carga de <b>' + fmtHM(j.carga) + '</b> trabalhada, sem atraso por horário de entrada.'
      : 'Jornada prevista: <b>' + esc(j.entrada) + ' às ' + esc(j.saida) + '</b> · intervalos ' + j.intervalo + ' + ' + (j.intervalo2 || 0) + ' min · carga ' + fmtHM(j.carga);
    return '<div class="small" style="display:flex;justify-content:space-between;gap:8px;align-items:center;flex-wrap:wrap;margin-top:6px"><span>' + txt + '</span>' +
      '<button class="btn sm" data-act="pontoJornada" data-id="' + esc(f.id) + '" data-nome="' + esc(f.nome) + '">' + (j ? 'Alterar jornada' : 'Cadastrar jornada') + '</button></div>';
  }
  /* Modelos de jornada: preenchem os horários; cada funcionário continua com a própria jornada. */
  function modelosOpts() {
    return '<option value="">Personalizada (digitar os horários)</option>' + (estado.modelos || []).map(m =>
      '<option value="' + m.id + '">' + esc(m.nome) + ' · ' + esc(m.entrada) + ' às ' + esc(m.saida) + ' · carga ' + fmtHM(m.carga) + '</option>').join('');
  }
  function aplicarModelo(w, id, ids) {
    const m = (estado.modelos || []).find(x => String(x.id) === String(id));
    if (!m) return;
    w.querySelector('#' + ids.ent).value = m.entrada; w.querySelector('#' + ids.sai).value = m.saida;
    w.querySelector('#' + ids.int1).value = m.intervalo; w.querySelector('#' + ids.int2).value = m.intervalo2;
    w.querySelector('#' + ids.int1).dispatchEvent(new Event('input'));
  }
  async function salvarModeloSePreenchido(w, nomeId, ids) {
    const nome = (w.querySelector('#' + nomeId).value || '').trim();
    if (!nome) return;
    try {
      await rpc('ponto_salvar_modelo_jornada', { p_nome: nome, p_entrada: w.querySelector('#' + ids.ent).value, p_saida: w.querySelector('#' + ids.sai).value,
        p_intervalo1: +w.querySelector('#' + ids.int1).value, p_intervalo2: +w.querySelector('#' + ids.int2).value });
      toast('Modelo "' + nome + '" salvo.');
    } catch (e) { toast('Jornada salva, mas o modelo não: ' + msgErro(e)); }
  }

  function abrirJornada(fid, nome) {
    const j = (estado.jornadas || {})[fid] || { entrada: '09:00', saida: '18:00', intervalo: 60, intervalo2: 20 };
    const w = abrirModal('<div class="mh">Jornada — ' + esc(nome) + '</div><div class="mbd">' +
      '<label class="small" style="display:block">Modelo de jornada<select id="jModelo" style="width:100%;margin-top:3px">' + modelosOpts() + '</select></label>' +
      '<label class="small" style="display:block;margin-top:10px">Entrada<input id="jEnt" type="time" value="' + esc(j.entrada) + '" style="width:100%;margin-top:3px"></label>' +
      '<label class="small" style="display:block;margin-top:10px">Saída<input id="jSai" type="time" value="' + esc(j.saida) + '" style="width:100%;margin-top:3px"></label>' +
      '<label class="small" style="display:block;margin-top:10px">Intervalo 1 (minutos, ex.: almoço)<input id="jInt" type="number" min="0" max="240" value="' + j.intervalo + '" style="width:100%;margin-top:3px"></label>' +
      '<label class="small" style="display:block;margin-top:10px">Intervalo 2 (minutos, ex.: café)<input id="jInt2" type="number" min="0" max="240" value="' + (j.intervalo2 || 0) + '" style="width:100%;margin-top:3px"></label>' +
      '<p class="small muted" id="jCarga"></p>' +
      '<label class="small" style="display:block;margin-top:10px">Salvar estes horários como modelo (opcional, dê um nome)<input id="jNomeMod" maxlength="60" placeholder="ex.: Recepção 11h às 21h20" style="width:100%;margin-top:3px"></label>' +
      '<div id="jErro" class="small" style="color:#b91c1c;min-height:16px"></div></div>' +
      '<div class="mf"><button class="btn" data-av="cancelar">Cancelar</button><button class="btn pri" data-av="ok">Salvar jornada</button></div>', true);
    const calc = () => {
      const c = hm(w.querySelector('#jSai').value) - hm(w.querySelector('#jEnt').value) - (+w.querySelector('#jInt').value || 0) - (+w.querySelector('#jInt2').value || 0);
      w.querySelector('#jCarga').textContent = c > 0 ? 'Carga diária: ' + fmtHM(c) : 'A saída precisa ser depois da entrada, descontados os dois intervalos.';
    };
    ['jEnt', 'jSai', 'jInt', 'jInt2'].forEach(id => { w.querySelector('#' + id).oninput = calc; });
    calc();
    const IDS_J = { ent: 'jEnt', sai: 'jSai', int1: 'jInt', int2: 'jInt2' };
    w.querySelector('#jModelo').onchange = e => aplicarModelo(w, e.target.value, IDS_J);
    w.querySelector('[data-av="cancelar"]').onclick = () => fecharModal(w);
    w.querySelector('[data-av="ok"]').onclick = async () => {
      try {
        await rpc('ponto_salvar_jornada_v2', { p_funcionario: fid, p_entrada: w.querySelector('#jEnt').value, p_saida: w.querySelector('#jSai').value, p_intervalo1: +w.querySelector('#jInt').value, p_intervalo2: +w.querySelector('#jInt2').value });
        await salvarModeloSePreenchido(w, 'jNomeMod', IDS_J);
        fecharModal(w); toast('Jornada salva.');
        await carregar(); root.render();
      } catch (e) { w.querySelector('#jErro').textContent = msgErro(e); }
    };
  }

  /* ---------- Geolocalização (administração) ---------- */
  const HOTEL_CENTRO = [-7.88489, -35.16878];
  const TILES_OSM = 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png';
  const TILES_SAT = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}';
  const COR_CONTORNO = '#facc15'; // amarelo: aparece bem sobre a imagem de satélite
  /* Satélite por padrão (dá para ver as casas); ruas disponível no seletor do canto */
  function camadasMapa(L, map) {
    const sat = L.tileLayer(TILES_SAT, { maxZoom: 19, attribution: 'Imagens © Esri, Maxar, Earthstar Geographics' }).addTo(map);
    const ruas = L.tileLayer(TILES_OSM, { maxZoom: 19, attribution: '© OpenStreetMap' });
    L.control.layers({ 'Satélite': sat, 'Ruas': ruas }, null, { collapsed: false }).addTo(map);
  }
  function carregarLeaflet() {
    if (window.L && window.L.Control && window.L.Control.Draw) return Promise.resolve(window.L);
    const css = href => { if (!document.querySelector('link[href="' + href + '"]')) { const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = href; document.head.appendChild(l); } };
    css('vendor/leaflet/leaflet.css'); css('vendor/leaflet-draw/leaflet.draw.css');
    const js = src => new Promise((ok, no) => { const sc = document.createElement('script'); sc.src = src; sc.onload = ok; sc.onerror = () => no(new Error('mapa')); document.head.appendChild(sc); });
    return js('vendor/leaflet/leaflet.js').then(() => js('vendor/leaflet-draw/leaflet.draw.js')).then(() => window.L);
  }
  function poligonoInicial() {
    const g = estado.geo || {};
    if ((g.poligono || []).length >= 3) return g.poligono;
    const d = 0.0075;
    return [[HOTEL_CENTRO[0] + d, HOTEL_CENTRO[1] - d], [HOTEL_CENTRO[0] + d, HOTEL_CENTRO[1] + d], [HOTEL_CENTRO[0] - d, HOTEL_CENTRO[1] + d], [HOTEL_CENTRO[0] - d, HOTEL_CENTRO[1] - d]];
  }
  let geoMapaObj = null;
  async function montarMapaGeo() {
    const el = document.getElementById('geoMapa');
    if (geoMapaObj) { try { geoMapaObj.remove(); } catch (e) {} geoMapaObj = null; }
    if (!el) return;
    try {
      const L = await carregarLeaflet();
      if (!el.isConnected) return;
      const map = L.map(el, { zoomAnimation: false }).setView(HOTEL_CENTRO, 16, { animate: false });
      geoMapaObj = map;
      camadasMapa(L, map);
      const grupo = L.featureGroup().addTo(map);
      grupo.addLayer(L.polygon(poligonoInicial(), { color: COR_CONTORNO, weight: 3, fillOpacity: 0.12 }));
      map.fitBounds(grupo.getBounds(), { padding: [20, 20], animate: false });
      map.addControl(new L.Control.Draw({
        draw: { polygon: { allowIntersection: false, showArea: false, shapeOptions: { color: COR_CONTORNO } }, polyline: false, rectangle: false, circle: false, circlemarker: false, marker: false },
        edit: { featureGroup: grupo, remove: false }
      }));
      map.on(L.Draw.Event.CREATED, e => { grupo.clearLayers(); grupo.addLayer(e.layer); });
      el._grupo = grupo;
      setTimeout(() => { try { if (el.isConnected) map.invalidateSize(); } catch (e) {} }, 200);
    } catch (e) { if (el.isConnected) el.innerHTML = '<p class="small" style="padding:12px;color:#b91c1c">Não foi possível carregar o mapa neste aparelho. Verifique a conexão e tente de novo.</p>'; }
  }
  function vGeolocalizacao() {
    const g = estado.geo;
    if (!g) return '<p class="muted">Carregando área…</p>' + (estado.erroAba ? '<p class="small" style="color:#b91c1c">' + esc(estado.erroAba) + '</p>' : '');
    const semArea = !(g.poligono || []).length;
    return '<div class="card mb" style="padding:14px">' +
      '<div style="display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap;align-items:center">' +
      '<div><b style="font-size:16px">Área autorizada do hotel</b></div>' +
      '<label class="small" style="display:flex;gap:8px;align-items:center;cursor:pointer"><input type="checkbox" id="geoAtivo"' + (g.ativo ? ' checked' : '') + '> Exigir localização nas batidas</label></div>' +
      '<p class="small muted" style="margin:6px 0 0">' + (g.ativo ? 'Ativa: a batida pede a localização do celular.' : 'Desativada: as batidas funcionam como antes e nenhuma localização é pedida.') + '</p>' +
      '<div id="geoMapa" style="height:min(60vh,460px);min-height:300px;width:100%;border-radius:10px;margin-top:12px;border:1px solid ' + BORDA + ';z-index:0"></div>' +
      '<p class="small muted" style="margin:8px 0 0">Desenhe o contorno de toda a propriedade com o botão de polígono e arraste os pontos para ajustar.' + (semArea ? ' Ainda não há área salva: o mapa mostra um contorno aproximado, ajuste antes de salvar.' : '') + '</p>' +
      '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:12px"><button class="btn pri" data-act="pontoGeoSalvar">Salvar área e configuração</button>' +
      (g.atualizado_por ? '<span class="small muted" style="align-self:center">Última alteração por ' + esc(g.atualizado_por) + '</span>' : '') + '</div></div>';
  }
  async function salvarArea() {
    const el = document.getElementById('geoMapa');
    const camada = el && el._grupo && el._grupo.getLayers()[0];
    if (!camada) return toast('Desenhe a área do hotel no mapa.');
    const pts = camada.getLatLngs();
    const anel = Array.isArray(pts[0]) ? pts[0] : pts;
    const poligono = anel.map(p => [+p.lat.toFixed(6), +p.lng.toFixed(6)]);
    if (poligono.length < 3) return toast('A área precisa de pelo menos 3 pontos.');
    const ativo = !!document.getElementById('geoAtivo').checked;
    try {
      await rpc('ponto_geo_config_salvar', { p_ativo: ativo, p_poligono: poligono });
      toast(ativo ? 'Área salva. A localização passa a ser pedida nas batidas.' : 'Área salva. Localização desativada.');
      await carregarAba('geo');
    } catch (e) { toast(msgErro(e)); }
  }
  function vGeoRevisao() {
    const todos = estado.georev;
    if (!todos) return '<p class="muted">Carregando…</p>';
    const soPend = UI.geoSoPend !== false;
    const lista = soPend ? todos.filter(m => m.status === 'pendente') : todos;
    const ALERTA = { precisao_baixa: 'precisão baixa', precisao_zero: 'precisão zero (sinal suspeito)', posicao_antiga: 'posição antiga', deslocamento_impossivel: 'deslocamento impossível' };
    const SIT = { dentro: ['Dentro da área', '#e3f3ec', PRI], fora: ['Fora da área', '#fde8e8', '#b91c1c'], indisponivel: ['Sem localização', '#fdf3dc', OURO] };
    const npend = todos.filter(m => m.status === 'pendente').length;
    return '<div class="row mb" style="gap:8px;flex-wrap:wrap;align-items:center">' +
      '<button class="btn sm' + (soPend ? ' pri' : '') + '" data-act="pontoGeoFiltro" data-v="pend">Pendentes (' + npend + ')</button>' +
      '<button class="btn sm' + (!soPend ? ' pri' : '') + '" data-act="pontoGeoFiltro" data-v="todas">Todas</button></div>' +
      (lista.length ? lista.map(m => {
        const s = SIT[m.situacao] || [m.situacao, '#eeeeee', '#333333'];
        const al = (m.alertas || []).map(a => ALERTA[a] || a);
        return '<div class="card mb" style="padding:12px">' +
          '<div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;align-items:flex-start"><div style="min-width:0"><b>' + esc(m.nome) + '</b> <span class="small muted">' + esc(m.dia) + ' às ' + esc(m.hora) + ' · ' + esc(rotuloDe(m.rotulo)) + '</span></div>' +
          '<span style="border-radius:999px;padding:2px 10px;font-size:12px;font-weight:700;background:' + s[1] + ';color:' + s[2] + '">' + esc(s[0]) + '</span></div>' +
          '<div class="small muted" style="margin-top:6px">' + (m.precisao != null ? 'Precisão do GPS: ±' + Math.round(m.precisao) + ' m' : 'Precisão não informada') + (al.length ? ' · ' + esc(al.join(', ')) : '') + '</div>' +
          (m.obs ? '<div class="small" style="margin-top:4px">Obs.: ' + esc(m.obs) + '</div>' : '') +
          '<div class="small muted" style="margin-top:4px">Conferência: <b>' + esc(m.status || 'sem pendência') + '</b>' + (m.revisado_por ? ' · por ' + esc(m.revisado_por) : '') + '</div>' +
          '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:8px">' +
          (m.lat != null ? '<button class="btn sm" data-act="pontoGeoVerMapa" data-lat="' + m.lat + '" data-lng="' + m.lng + '" data-prec="' + (m.precisao || 0) + '">Ver no mapa</button>' : '') +
          (m.status === 'pendente' ? '<button class="btn sm pri" data-act="pontoGeoRevisar" data-id="' + m.id + '" data-dec="aprovada">Aprovar</button><button class="btn sm" data-act="pontoGeoRevisar" data-id="' + m.id + '" data-dec="recusada">Recusar</button>' : '') +
          '</div></div>';
      }).join('') : '<div class="card empty"><b>Nenhuma marcação para conferir</b>Quando alguém bater fora da área ou sem localização, a marcação aparece aqui.</div>');
  }
  function verMapaMarca(lat, lng, prec) {
    const w = abrirModal('<div class="mh">Localização da batida</div><div class="mbd"><div id="mvMapa" style="height:360px;width:100%;border-radius:10px"></div><p class="small muted" id="mvTxt"></p></div><div class="mf"><button class="btn" data-av="cancelar">Fechar</button></div>', true);
    w.querySelector('[data-av="cancelar"]').onclick = () => fecharModal(w);
    w.querySelector('#mvTxt').textContent = 'Coordenadas: ' + (+lat).toFixed(6) + ', ' + (+lng).toFixed(6) + (prec ? ' · precisão ±' + Math.round(prec) + ' m' : '');
    carregarLeaflet().then(L => {
      const map = L.map(w.querySelector('#mvMapa'), { zoomAnimation: false }).setView([+lat, +lng], 17, { animate: false });
      camadasMapa(L, map);
      if ((estado.geo && estado.geo.poligono || []).length >= 3) L.polygon(estado.geo.poligono, { color: COR_CONTORNO, weight: 2, fillOpacity: 0.12 }).addTo(map);
      L.marker([+lat, +lng]).addTo(map);
      if (prec) L.circle([+lat, +lng], { radius: +prec, color: OURO }).addTo(map);
      setTimeout(() => { try { map.invalidateSize(); } catch (e) {} }, 150);
    }).catch(() => { w.querySelector('#mvMapa').textContent = 'Mapa indisponível neste aparelho.'; });
  }
  function revisarMarca(id, dec) {
    const w = abrirModal('<div class="mh">' + (dec === 'aprovada' ? 'Aprovar' : 'Recusar') + ' marcação</div><div class="mbd"><p class="small muted">A batida continua registrada. Esta decisão só fica anotada na conferência.</p><label class="small" style="display:block">Observação (opcional)<input id="rvObs" maxlength="200" style="width:100%;margin-top:3px"></label><div id="rvErro" class="small" style="color:#b91c1c;min-height:16px"></div></div><div class="mf"><button class="btn" data-av="cancelar">Cancelar</button><button class="btn pri" data-av="ok">Confirmar</button></div>', true);
    w.querySelector('[data-av="cancelar"]').onclick = () => fecharModal(w);
    w.querySelector('[data-av="ok"]').onclick = async () => {
      try {
        await rpc('ponto_geo_revisar', { p_id: +id, p_decisao: dec, p_obs: w.querySelector('#rvObs').value });
        fecharModal(w); toast('Conferência registrada.'); await carregarAba('georev');
      } catch (e) { w.querySelector('#rvErro').textContent = msgErro(e); }
    };
  }

  /* Lista dos modelos de jornada, com exclusão (dois toques: pede confirmação). */
  function modelosJornada() {
    const w = abrirModal('<div class="mh">Modelos de jornada</div><div class="mbd">' +
      '<p class="small muted">Um modelo preenche os horários de uma jornada. Cada funcionário continua com a própria jornada.</p>' +
      '<div id="mdLista"></div><div id="mdErro" class="small" style="color:#b91c1c;min-height:16px"></div></div>' +
      '<div class="mf"><button class="btn" data-av="cancelar">Fechar</button></div>', true);
    const desenha = () => {
      const l = estado.modelos || [];
      w.querySelector('#mdLista').innerHTML = l.length ? l.map(m =>
        '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;padding:8px 0;border-bottom:1px solid #e5e7eb;flex-wrap:wrap">' +
        '<div style="min-width:0"><b>' + esc(m.nome) + '</b><div class="small muted">' + esc(m.entrada) + ' às ' + esc(m.saida) + ' · intervalos ' + m.intervalo + ' + ' + m.intervalo2 + ' min · carga ' + fmtHM(m.carga) + '</div></div>' +
        '<button class="btn sm" data-md="excluir" data-id="' + m.id + '">Excluir</button></div>').join('')
        : '<p class="small muted">Nenhum modelo cadastrado ainda. Ao cadastrar uma jornada, marque a opção de salvar como modelo.</p>';
    };
    desenha();
    w.querySelector('[data-av="cancelar"]').onclick = () => fecharModal(w);
    w.querySelector('#mdLista').onclick = async (ev) => {
      const b = ev.target.closest('[data-md="excluir"]'); if (!b) return;
      if (b.dataset.conf !== '1') { b.dataset.conf = '1'; b.textContent = 'Confirmar exclusão'; return; }
      try {
        await rpc('ponto_excluir_modelo_jornada', { p_id: +b.dataset.id });
        estado.modelos = (await rpc('ponto_listar_modelos_jornada')) || [];
        desenha(); toast('Modelo excluído.');
      } catch (e) { w.querySelector('#mdErro').textContent = msgErro(e); }
    };
  }

  /* Jornada de todos os funcionários ativos de uma vez. Entrada, saída e dois intervalos; cada um recebe a mesma jornada. */
  function jornadaTodos() {
    const lista = funcionariosAtivos();
    const w = abrirModal('<div class="mh">Definir jornada de todos</div><div class="mbd">' +
      '<p class="small muted">Vale para os ' + lista.length + ' funcionários ativos. Depois você pode ajustar a jornada de cada um na tela do funcionário.</p>' +
      '<label class="small" style="display:block">Modelo de jornada<select id="tModelo" style="width:100%;margin-top:3px">' + modelosOpts() + '</select></label>' +
      '<label class="small" style="display:block">Entrada<input id="tEnt" type="time" value="11:00" style="width:100%;margin-top:3px"></label>' +
      '<label class="small" style="display:block;margin-top:8px">Saída<input id="tSai" type="time" value="21:20" style="width:100%;margin-top:3px"></label>' +
      '<label class="small" style="display:block;margin-top:8px">Intervalo 1 (minutos, ex.: almoço)<input id="tInt1" type="number" min="0" max="240" value="60" style="width:100%;margin-top:3px"></label>' +
      '<label class="small" style="display:block;margin-top:8px">Intervalo 2 (minutos, ex.: café)<input id="tInt2" type="number" min="0" max="240" value="20" style="width:100%;margin-top:3px"></label>' +
      '<p class="small muted" id="tCarga" style="margin-top:8px"></p>' +
      '<label class="small" style="display:block;margin-top:8px">Salvar estes horários como modelo (opcional, dê um nome)<input id="tNomeMod" maxlength="60" placeholder="ex.: Recepção 11h às 21h20" style="width:100%;margin-top:3px"></label>' +
      '<div id="tErro" class="small" style="color:#b91c1c;min-height:16px"></div></div>' +
      '<div class="mf"><button class="btn" data-av="cancelar">Cancelar</button><button class="btn pri" data-av="ok">Salvar para todos</button></div>', true);
    const calc = () => {
      const c = hm(w.querySelector('#tSai').value) - hm(w.querySelector('#tEnt').value) - (+w.querySelector('#tInt1').value || 0) - (+w.querySelector('#tInt2').value || 0);
      w.querySelector('#tCarga').textContent = c > 0 ? 'Carga diária: ' + fmtHM(c) : 'A saída precisa ser depois da entrada, descontados os dois intervalos.';
    };
    ['tEnt', 'tSai', 'tInt1', 'tInt2'].forEach(id => { w.querySelector('#' + id).oninput = calc; });
    calc();
    const IDS_T = { ent: 'tEnt', sai: 'tSai', int1: 'tInt1', int2: 'tInt2' };
    w.querySelector('#tModelo').onchange = e => aplicarModelo(w, e.target.value, IDS_T);
    w.querySelector('[data-av="cancelar"]').onclick = () => fecharModal(w);
    w.querySelector('[data-av="ok"]').onclick = async () => {
      const args = { p_entrada: w.querySelector('#tEnt').value, p_saida: w.querySelector('#tSai').value, p_intervalo1: +w.querySelector('#tInt1').value, p_intervalo2: +w.querySelector('#tInt2').value };
      let feitos = 0;
      try {
        for (const f of lista) {
          await rpc('ponto_salvar_jornada_v2', Object.assign({ p_funcionario: f.id }, args));
          feitos++;
        }
        await salvarModeloSePreenchido(w, 'tNomeMod', IDS_T);
        fecharModal(w); toast('Jornada salva para ' + feitos + ' funcionário(s).');
        await carregar(); root.render();
      } catch (e) {
        w.querySelector('#tErro').textContent = 'Parou no funcionário ' + (feitos + 1) + ' de ' + lista.length + ': ' + msgErro(e) + ' Os anteriores já foram salvos.';
      }
    };
  }
  function definirPin(id, nome) {
    const w = abrirModal('<div class="mh">PIN de ' + esc(nome) + '</div><div class="mbd"><p class="small muted">8 números. O funcionário usa este PIN para bater o ponto. Anote e entregue em particular.</p>' +
      '<label class="small" style="display:block">Novo PIN<input id="pinNovo" type="password" inputmode="numeric" autocomplete="off" maxlength="4" style="width:100%;margin-top:3px;font-size:20px;letter-spacing:6px"></label>' +
      '<div id="pinErro" class="small" style="color:#b91c1c;min-height:16px"></div></div>' +
      '<div class="mf"><button class="btn" data-av="cancelar">Cancelar</button><button class="btn pri" data-av="ok">Salvar PIN</button></div>');
    w.querySelector('[data-av="cancelar"]').onclick = () => fecharModal(w);
    w.querySelector('[data-av="ok"]').onclick = async () => {
      const pin = (w.querySelector('#pinNovo').value || '').trim();
      if (!/^[0-9]{4}$/.test(pin)) { w.querySelector('#pinErro').textContent = MSG.PIN_INVALIDO_DEF; return; }
      try {
        await rpc('ponto_definir_pin', { p_funcionario: id, p_pin: pin });
        fecharModal(w); toast('PIN de ' + nome + ' salvo.');
        estado.mes = null; carregar();
      } catch (e) { w.querySelector('#pinErro').textContent = msgErro(e); }
    };
    setTimeout(() => { const i = w.querySelector('#pinNovo'); if (i) i.focus(); }, 50);
  }
  function fecharMes() {
    const mes = mesPonto();
    const w = abrirModal('<div class="mh">Fechar ' + esc(mes.slice(5, 7) + '/' + mes.slice(0, 4)) + '</div><div class="mbd">' +
      '<p class="small muted">Depois de fechado, não será possível aprovar correções deste mês. As marcações não são alteradas. Para reabrir, será preciso justificar.</p>' +
      '<div id="fErro" class="small" style="color:#b91c1c;min-height:16px"></div></div>' +
      '<div class="mf"><button class="btn" data-av="cancelar">Cancelar</button><button class="btn pri" data-av="ok">Fechar mês</button></div>');
    w.querySelector('[data-av="cancelar"]').onclick = () => fecharModal(w);
    w.querySelector('[data-av="ok"]').onclick = async () => {
      try {
        await rpc('ponto_fechar_mes', { p_mes: mes });
        fecharModal(w); toast('Mês fechado.');
        estado.mes = null; await carregar();
      } catch (e) { w.querySelector('#fErro').textContent = msgErro(e); }
    };
  }
  function reabrirMes() {
    const mes = mesPonto();
    const w = abrirModal('<div class="mh">Reabrir ' + esc(mes.slice(5, 7) + '/' + mes.slice(0, 4)) + '</div><div class="mbd">' +
      '<p class="small muted">Explique o motivo. Essa justificativa fica registrada na auditoria.</p>' +
      '<label class="small" style="display:block">Justificativa<textarea id="rJust" rows="3" style="width:100%;margin-top:3px"></textarea></label>' +
      '<div id="rErro" class="small" style="color:#b91c1c;min-height:16px"></div></div>' +
      '<div class="mf"><button class="btn" data-av="cancelar">Cancelar</button><button class="btn pri" data-av="ok">Reabrir mês</button></div>');
    w.querySelector('[data-av="cancelar"]').onclick = () => fecharModal(w);
    w.querySelector('[data-av="ok"]').onclick = async () => {
      try {
        await rpc('ponto_reabrir_mes', { p_mes: mes, p_justificativa: w.querySelector('#rJust').value || '' });
        fecharModal(w); toast('Mês reaberto.');
        estado.mes = null; await carregar();
      } catch (e) { w.querySelector('#rErro').textContent = msgErro(e); }
    };
    setTimeout(() => { const i = w.querySelector('#rJust'); if (i) i.focus(); }, 50);
  }
  function navegar(dir) {
    const lista = funcionariosAtivos().filter(f => !estado.fSetor || String(f.setorId) === estado.fSetor);
    const i = lista.findIndex(f => f.id === estado.fFunc);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= lista.length) return;
    estado.fFunc = lista[j].id;
    if (root.render) root.render();
  }
  async function acao(el) {
    const a = el.dataset.act;
    if (a === 'pontoDefinir') return definirPin(el.dataset.id, el.dataset.nome);
    if (a === 'pontoFiltroPres') { const k = el.dataset.k; estado.filtroPres = estado.filtroPres === k ? 'todos' : k; if (root.render) root.render(); return; }
    if (a === 'pontoNav') return navegar(+el.dataset.dir);
    if (a === 'pontoBancoLancar') return lancarBanco(el.dataset.id);
    if (a === 'pontoIncluirBatida') return incluirBatida(el.dataset.id);
    if (a === 'pontoJornadaTodos') return jornadaTodos();
    if (a === 'pontoModelos') return modelosJornada();
    if (a === 'pontoGeoSalvar') return salvarArea();
    if (a === 'pontoGeoFiltro') { UI.geoSoPend = el.dataset.v === 'pend'; return root.render(); }
    if (a === 'pontoGeoVerMapa') return verMapaMarca(el.dataset.lat, el.dataset.lng, el.dataset.prec);
    if (a === 'pontoGeoRevisar') return revisarMarca(el.dataset.id, el.dataset.dec);
    if (a === 'pontoVerPin' || a === 'pontoNovoPin') {
      const f = funcionariosAtivos().find(x => x.id === el.dataset.id); if (!f) return;
      if (a === 'pontoVerPin') {
        try { const pin = await rpc('ponto_ver_pin', { p_funcionario: f.id }); modalPin('PIN de ' + f.nome, pin, f.id, f.nome); }
        catch (e) { toast(msgErro(e)); }
        return;
      }
      const w = abrirModal('<div class="mh">Gerar novo PIN</div><div class="mbd"><p>O PIN atual de <b>' + esc(f.nome) + '</b> e o crachá anterior deixam de funcionar. Confirmar?</p></div>' +
        '<div class="mf"><button class="btn" data-av="cancelar">Cancelar</button><button class="btn pri" data-av="ok">Gerar novo PIN</button></div>', false);
      w.querySelector('[data-av="cancelar"]').onclick = () => fecharModal(w);
      w.querySelector('[data-av="ok"]').onclick = async () => {
        try {
          const pin = await rpc('ponto_gerar_pin_novo', { p_funcionario: f.id });
          fecharModal(w); await carregar(); modalPin('Novo PIN de ' + f.nome, pin, f.id, f.nome);
        } catch (e) { w.querySelector('.mbd').insertAdjacentHTML('beforeend', '<div class="small" style="color:#b91c1c">' + esc(msgErro(e)) + '</div>'); }
      };
      return;
    }
    if (a === 'pontoCrImprimir') return imprimirCrachas([el.dataset.id]);
    if (a === 'pontoCrImprimirTodos') return imprimirCrachas(funcionariosAtivos().filter(f => !estado.setorCr || String(f.setorId) === estado.setorCr).filter(f => estado.pins.indexOf(f.id) >= 0).map(f => f.id));
    if (a === 'pontoGerarPins') {
      try { const lista = await rpc('ponto_gerar_pins', {}); toast((lista || []).length + ' PIN(s) gerado(s).'); await carregar(); root.render(); }
      catch (e) { toast(msgErro(e)); }
      return;
    }
    if (a === 'pontoDiaNav') {
      const nd = addDiaISO(estado.diaPD || hojeISO(), +el.dataset.dir);
      if (nd.slice(0, 7) !== mesPonto()) { toast('Para outro mês, escolha o mês no topo da página.'); return; }
      estado.diaPD = nd; if (root.render) root.render(); return;
    }
    if (a === 'pontoEscolherFunc') { estado.fFunc = el.dataset.id || ''; estado.secFunc = 'espelho'; if (root.render) root.render(); return; }
    if (a === 'pontoSecFunc') { estado.secFunc = el.dataset.sec; if (root.render) root.render(); return; }
    if (a === 'pontoLicencaLancar') return lancarLicencas(el.dataset.id);
    if (a === 'pontoFechar') return fecharMes();
    if (a === 'pontoReabrir') return reabrirMes();
    if (a === 'pontoJornada') return abrirJornada(el.dataset.id, el.dataset.nome);
    if (a === 'pontoCopiarLink') {
      const txt = el.dataset.link;
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(txt).then(() => toast('Link copiado.'), () => toast(txt));
      else toast(txt);
      return;
    }
    if (a === 'pontoAba') { UI.pontoAba = el.dataset.aba; if (el.dataset.aba === 'corr') carregarAba('corr'); if (el.dataset.aba === 'aud') carregarAba('aud'); if (el.dataset.aba === 'geo' || el.dataset.aba === 'georev') carregarAba(el.dataset.aba); if (root.render) root.render(); return; }
    if (a === 'pontoDecidir') return decidirCorrecao(el.dataset.id, el.dataset.aprovar === '1');
    if (a === 'pontoDecidirJust') return decidirJustificativa(el.dataset.id, el.dataset.aprovar === '1');
    if (a === 'pontoXlsx') return exportarPlanilha();
    if (a === 'pontoCsv') return exportarCsv();
    if (a === 'pontoImprimir') return imprimirEspelho();
    if (a === 'pontoMes') return;
  }
  function mudarMes(v) { if (/^\d{4}-\d{2}$/.test(v)) { UI.pontoMes = v; estado.mes = null; if (root.render) root.render(); } }

  document.addEventListener('change', function (ev) {
    const t = ev.target;
    if (!t || !t.matches) return;
    if (t.matches('input[data-act="pontoMes"]')) mudarMes(t.value);
    if (t.matches('select[data-act="pontoFiltroSetor"]')) { estado.fSetor = t.value; estado.fFunc = ''; if (root.render) root.render(); }
    if (t.matches('select[data-act="pontoFiltroFunc"]')) { estado.fFunc = t.value; if (root.render) root.render(); }
    if (t.matches('input[data-act="pontoDiaBusca"]')) { estado.buscaPD = t.value; if (root.render) root.render(); }
    if (t.matches('select[data-act="pontoCrSetor"]')) { estado.setorCr = t.value; if (root.render) root.render(); }
  });

  root.PONTO = {
    ehPublico: hashBater,
    publico,
    acao,
    mudarMes,
  };
  root.vPonto = vPonto;
})(window);
