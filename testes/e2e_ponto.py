# Ponto v2 (Fase 1): tela de bater ponto sem lista de nomes; PIN pessoal de 8 dígitos identifica o funcionário;
# batidas só de Entrada e Saída (alternam pela ordem do dia); anti-duplicidade de 2 min; retorno automático em 5 s;
# limite global de tentativas; administrador define PIN de 8 dígitos e vê as batidas com os nomes.
# Banco LOCAL de teste (computador e iPhone, em subprocessos). Requer escalas/ servida em http://127.0.0.1:8765.
import os, sys, subprocess
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from playwright.sync_api import sync_playwright
from ponte_local import Ponte, preparar_banco

BASE = "http://127.0.0.1:8765/index.html"
falhas, erros = [], []
PIN = "4826"

def mes_atual_teste():
    import datetime
    d = datetime.date.today()
    return "%04d-%02d" % (d.year, d.month)


def check(cond, msg):
    print(('ok: ' if cond else 'FALHA: ') + msg, flush=True)
    if not cond:
        falhas.append(msg)


def teclar(P, pin):
    for d in pin:
        P.locator('[data-n="%s"]' % d).click()


def sem_rolagem(P):
    return P.evaluate("document.documentElement.scrollWidth <= document.documentElement.clientWidth")


def rodar(modo):
    preparar_banco('e2e'); ponte = Ponte('e2e')
    tam = {'computador': (1280, 800, False), 'iPhone': (390, 844, True)}[modo]
    print('\n=== ' + modo + ' ===', flush=True)
    fid = ponte.sql("select id from esc_docs where colecao='funcionarios' and not apagado and coalesce(dados->>'ativo','true')='true' order by dados->>'nome' limit 1")[0][0]
    with sync_playwright() as p:
        b = p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox'])
        A = b.new_context(viewport={'width': tam[0], 'height': tam[1]}, is_mobile=tam[2], has_touch=tam[2]).new_page()
        A.on('pageerror', lambda e: erros.append(modo + ' admin: ' + str(e)))
        ponte.instalar(A)
        A.goto(BASE); A.wait_for_selector('#fLogin'); A.fill('#loginSenha', 'admin-local-1'); A.click('#fLogin button[type=submit]'); A.wait_for_selector('#nav a')
        A.goto(BASE + '#ponto'); A.wait_for_timeout(1500)

        # Admin define PIN: 3 dígitos é recusado; 4 dígitos é aceito e não fica em texto puro
        A.select_option('select[data-act="pontoFiltroFunc"]', fid); A.wait_for_timeout(600)
        A.locator('button[data-act="pontoSecFunc"][data-sec="pin"]').click(); A.wait_for_timeout(400)
        A.locator('[data-act="pontoDefinir"][data-id="%s"]' % fid).first.click(); A.wait_for_selector('#pinNovo')
        A.fill('#pinNovo', '123'); A.locator('#modals .mbg').last.locator('[data-av="ok"]').click(); A.wait_for_timeout(600)
        check(ponte.sql("select count(*) from esc_ponto_pins where funcionario_id=%s", (fid,))[0][0] == 0, modo + ': PIN com 3 dígitos é recusado')
        A.fill('#pinNovo', PIN); A.locator('#modals .mbg').last.locator('[data-av="ok"]').click(); A.wait_for_timeout(600)
        check(ponte.sql("select count(*) from esc_ponto_pins where funcionario_id=%s", (fid,))[0][0] == 1, modo + ': PIN de 4 dígitos salvo')
        check(ponte.sql("select hash <> %s from esc_ponto_pins where funcionario_id=%s", (PIN, fid))[0][0] is True, modo + ': PIN não fica em texto puro no banco')

        F = b.new_context(viewport={'width': tam[0], 'height': tam[1]}, is_mobile=tam[2], has_touch=tam[2]).new_page()
        F.on('pageerror', lambda e: erros.append(modo + ' tela: ' + str(e)))
        ponte.instalar(F)

        # Tela inicial: sem lista de nomes, com logo, data, relógio e teclado
        F.goto(BASE + '#bater'); F.wait_for_selector('.k-teclado', timeout=15000)
        corpo = F.inner_text('body')
        check(F.locator('[data-pf]').count() == 0 and 'Ana' not in corpo, modo + ': tela inicial não mostra lista de nomes')
        check('Hotel Fazenda Oásis' in corpo and F.locator('img.k-logo').count() == 1, modo + ': tela inicial mostra nome e logo do hotel')
        check(F.locator('#kHora').inner_text().count(':') == 2 and F.locator('#kData').inner_text().strip() != '', modo + ': relógio e data ao vivo')
        check(F.locator('.k-dot').count() == 4 and F.locator('.k-dot.on').count() == 0, modo + ': 4 posições de PIN, todas ocultas no início')
        check(sem_rolagem(F), modo + ': tela inicial sem rolagem horizontal')

        # PIN errado: identifica sozinho ao completar 8 e mostra aviso
        teclar(F, '99999999'); F.wait_for_timeout(900)
        check('incorreto' in F.inner_text('body'), modo + ': PIN errado é recusado')
        check(ponte.sql("select count(*) from esc_ponto_marcacoes where funcionario_id=%s", (fid,))[0][0] == 0, modo + ': nenhuma batida com PIN errado')

        # PIN certo: registra sozinho a próxima batida do dia (sem tela de escolha)
        teclar(F, PIN); F.wait_for_selector('text=Ponto registrado', timeout=10000)
        check(ponte.sql("select rotulo||'/'||tipo from esc_ponto_marcacoes where funcionario_id=%s order by id", (fid,))[0][0] == 'entrada/entrada', modo + ': PIN registra a Entrada automaticamente, com rótulo e tipo')
        check(F.locator('text=Imprimir comprovante').count() == 1, modo + ': confirmação com comprovante')
        check('Registro nº' in F.inner_text('body'), modo + ': comprovante mostra o número do registro (NSR)')
        check(ponte.sql("select nsr is not null from esc_ponto_marcacoes where funcionario_id=%s order by id limit 1", (fid,))[0][0] is True, modo + ': batida gravada com NSR')

        # Pedido de justificativa de atraso pela confirmação (tipo novo, sem alterar batidas)
        F.locator('#kCorrigirOk').click(); F.wait_for_selector('#cTipo')
        F.select_option('#cTipo', 'atraso'); F.wait_for_timeout(200)
        check(F.locator('#cCorrBloco').is_hidden(), modo + ': pedido de atraso esconde a escolha de batida')
        F.fill('#cJust', 'Atraso por causa do trânsito na estrada')
        F.locator('#cEnviar').click(); F.wait_for_selector('text=Pedido enviado', timeout=10000)
        check(ponte.sql("select count(*) from esc_ponto_justificativas where funcionario_id=%s and tipo='atraso' and status='pendente'", (fid,))[0][0] == 1, modo + ': justificativa de atraso gravada como pendente')
        check(ponte.sql("select count(*) from esc_ponto_marcacoes where funcionario_id=%s", (fid,))[0][0] == 1, modo + ': justificativa não altera as batidas')
        F.wait_for_selector('.k-teclado', timeout=8000)

        # Volta sozinha em 5 s para a tela inicial
        F.wait_for_selector('.k-teclado', timeout=8000)
        check('Digite seu PIN' in F.inner_text('body'), modo + ': volta automaticamente à tela inicial')

        # Segunda batida em menos de 2 minutos é recusada, sem gravar nada
        teclar(F, PIN); F.wait_for_selector('text=Aguarde 2 minutos', timeout=10000)
        check(ponte.sql("select count(*) from esc_ponto_marcacoes where funcionario_id=%s", (fid,))[0][0] == 1, modo + ': batida em menos de 2 min não grava nada')
        F.wait_for_selector('.k-teclado', timeout=8000)

        # Depois de 2 minutos, o próximo PIN registra a Saída (a ordem do dia alterna Entrada e Saída)
        # espera de verdade os 2 minutos (as marcações não podem ser alteradas para simular o tempo)
        F.wait_for_timeout(125000)
        teclar(F, PIN); F.wait_for_selector('text=Ponto registrado', timeout=10000)
        check(ponte.sql("select rotulo||'/'||tipo from esc_ponto_marcacoes where funcionario_id=%s order by id desc limit 1", (fid,))[0][0] == 'expediente_saida/saida', modo + ': próxima batida é Saída, sem escolher')

        # Pedido de correção pelo botão da própria confirmação (não altera nada ainda)
        F.locator('#kCorrigirOk').click(); F.wait_for_selector('#cJust')
        F.select_option('#cRot', 'entrada'); F.fill('#cJust', 'Esqueci de bater a entrada')
        F.locator('#cEnviar').click(); F.wait_for_selector('text=Pedido enviado', timeout=10000)
        check(ponte.sql("select count(*) from esc_ponto_correcoes where funcionario_id=%s and status='pendente'", (fid,))[0][0] == 1, modo + ': pedido de correção pendente gravado')
        check(ponte.sql("select count(*) from esc_ponto_marcacoes where funcionario_id=%s", (fid,))[0][0] == 2, modo + ': pedido não altera as batidas')
        F.wait_for_selector('.k-teclado', timeout=8000)

        # Marcações originais não podem ser alteradas nem apagadas
        imut = False
        try:
            ponte.sql("update esc_ponto_marcacoes set tipo = tipo where funcionario_id = %s", (fid,))
        except Exception as e:
            imut = 'REGISTRO_IMUTAVEL' in str(e)
        check(imut, modo + ': marcação não pode ser alterada (trigger)')
        imut = False
        try:
            ponte.sql("delete from esc_ponto_marcacoes where funcionario_id = %s", (fid,))
        except Exception as e:
            imut = 'REGISTRO_IMUTAVEL' in str(e)
        check(imut, modo + ': marcação não pode ser apagada (trigger)')

        # Limite global: muitas tentativas erradas no sistema bloqueiam a identificação para todos
        ponte.sql("insert into esc_ponto_tentativas (ok) select false from generate_series(1, 25)")
        teclar(F, PIN); F.wait_for_timeout(1000)
        check('Muitas tentativas' in F.inner_text('body'), modo + ': limite global bloqueia a identificação')
        ponte.sql("delete from esc_ponto_tentativas")
        F.goto(BASE + '#bater'); F.wait_for_selector('.k-teclado', timeout=15000)

        # Administrador: espelho mostra as batidas com o nome de cada uma
        A.evaluate('render()'); A.wait_for_timeout(300)
        A.reload(); A.wait_for_timeout(1500)
        A.wait_for_selector('select[data-act="pontoFiltroFunc"]'); A.select_option('select[data-act="pontoFiltroFunc"]', fid); A.wait_for_timeout(600)
        A.locator('button[data-act="pontoSecFunc"][data-sec="espelho"]').click(); A.wait_for_timeout(400)
        corpo_adm = A.inner_text('body')
        check('E1' in corpo_adm and 'S1' in corpo_adm and 'Totais' in corpo_adm, modo + ': espelho mostra a tabela mensal com batidas numeradas e totais')
        check(A.locator('#pontoEspelho table tbody tr').count() >= 28, modo + ': espelho lista todos os dias do mês')
        A.select_option('select[data-act="pontoFiltroFunc"]', fid); A.wait_for_timeout(600)
        A.locator('button[data-act="pontoSecFunc"][data-sec="jornada"]').click(); A.wait_for_timeout(400)
        A.locator('[data-act="pontoJornada"][data-id="%s"]' % fid).first.click(); A.wait_for_selector('#jEnt')
        A.fill('#jEnt', '09:00'); A.fill('#jSai', '18:00'); A.fill('#jInt', '60'); A.fill('#jInt2', '0')
        A.locator('#modals .mbg').last.locator('[data-av="ok"]').click(); A.wait_for_timeout(900)
        check(ponte.sql("select carga_min from esc_ponto_jornadas where funcionario_id=%s", (fid,))[0][0] == 480, modo + ': jornada 09h-18h com 1h de intervalo gera carga de 8h')
        check('Jornada prevista' in A.inner_text('body') and '09:00' in A.inner_text('body'), modo + ': espelho mostra a jornada prevista')
        check(ponte.sql("select count(*) from esc_ponto_auditoria where acao='jornada_salva' and alvo=%s", (fid,))[0][0] >= 1, modo + ': alteração de jornada fica na auditoria')
        A.locator('[data-act="pontoAba"][data-aba="corr"]').click(); A.wait_for_timeout(900)
        check('Esqueci de bater a entrada' in A.inner_text('body'), modo + ': administrador vê o pedido de correção')
        A.locator('[data-act="pontoDecidir"][data-aprovar="1"]').first.click(); A.wait_for_selector('#motivoDec')
        A.locator('#modals .mbg').last.locator('[data-av="ok"]').click(); A.wait_for_timeout(900)
        check(ponte.sql("select status from esc_ponto_correcoes where funcionario_id=%s", (fid,))[0][0] == 'aprovada', modo + ': pedido aprovado')
        check(ponte.sql("select count(*) from esc_ponto_marcacoes where funcionario_id=%s and origem='correcao'", (fid,))[0][0] == 1, modo + ': aprovação cria nova marcação de correção')
        check(ponte.sql("select count(*) from esc_ponto_marcacoes where funcionario_id=%s and origem='batida'", (fid,))[0][0] == 2, modo + ': batidas originais continuam as mesmas')
        A.locator('[data-act="pontoDecidirJust"][data-aprovar="1"]').first.click(); A.wait_for_selector('#motivoJ')
        A.locator('#modals .mbg').last.locator('[data-av="ok"]').click(); A.wait_for_timeout(900)
        check(ponte.sql("select status from esc_ponto_justificativas where funcionario_id=%s", (fid,))[0][0] == 'aprovada', modo + ': justificativa de atraso aprovada pelo administrador')
        check(ponte.sql("select count(*) from esc_ponto_marcacoes where funcionario_id=%s", (fid,))[0][0] == 3, modo + ': aprovar justificativa não cria nem altera batidas')
        A.locator('[data-act="pontoAba"][data-aba="marc"]').click(); A.wait_for_timeout(700)
        with A.expect_download() as dl:
            A.locator('[data-act="pontoXlsx"]').click()
        check(dl.value.suggested_filename.endswith('.xls'), modo + ': planilha do espelho baixa como .xls')
        A.locator('[data-act="pontoAba"][data-aba="aud"]').click(); A.wait_for_timeout(900)
        corpo_aud = A.inner_text('body')
        check('correcao aprovada' in corpo_aud and 'correcao solicitada' in corpo_aud, modo + ': auditoria registra pedido e aprovação')
        A.locator('[data-act="pontoAba"][data-aba="pres"]').click(); A.wait_for_timeout(900)
        check('Presentes' in A.inner_text('body') and 'Sem entrada' in A.inner_text('body'), modo + ': presença em tempo real aparece')
        A.locator('[data-act="pontoFiltroPres"][data-k="presente"]').click(); A.wait_for_timeout(500)
        check('Mostrando: Presentes' in A.inner_text('body'), modo + ': indicador Presentes filtra a lista')
        A.locator('[data-act="pontoFiltroPres"][data-k="presente"]').click(); A.wait_for_timeout(500)
        check('Mostrando:' not in A.inner_text('body'), modo + ': tocar de novo no indicador volta a mostrar todos')
        A.locator('[data-act="pontoAba"][data-aba="marc"]').click(); A.wait_for_timeout(600)
        check(sem_rolagem(A), modo + ': aba Ponto sem rolagem horizontal')

        # Filtro por funcionário e navegação ‹ › entre funcionários
        A.select_option('select[data-act="pontoFiltroFunc"]', fid); A.wait_for_timeout(600)
        A.locator('button[data-act="pontoSecFunc"][data-sec="espelho"]').click(); A.wait_for_timeout(400)
        check(A.locator('#pontoEspelho > div.card').count() == 1 and A.locator('button[data-act="pontoNav"]').count() == 2, modo + ': filtro de funcionário mostra só um espelho, com ‹ e ›')

        # Banco de horas: lançar crédito de 1h30 pelo espelho e ver o saldo
        A.locator('button[data-act="pontoSecFunc"][data-sec="banco"]').click(); A.wait_for_timeout(400)
        A.locator('button[data-act="pontoBancoLancar"]').first.click(); A.wait_for_timeout(500)
        A.fill('#bHoras', '01:30'); A.fill('#bMotivo', 'Extras do fechamento de teste')
        A.locator('#modals .mbg').last.locator('[data-av="ok"]').click(); A.wait_for_timeout(900)
        corpo = A.inner_text('body')
        check('Lançado no banco de horas.' in corpo and 'Saldo atual' in corpo and '+1h30min' in corpo, modo + ': lançamento no banco aparece com o saldo')
        A.locator('button[data-act="pontoBancoLancar"]').first.click(); A.wait_for_timeout(500)
        A.select_option('#bTipo', 'compensacao'); A.fill('#bHoras', '00:30'); A.fill('#bMotivo', 'Folga compensada pelo banco')
        A.locator('#modals .mbg').last.locator('[data-av="ok"]').click(); A.wait_for_timeout(900)
        check('+1h00min' in A.inner_text('body'), modo + ': compensação desconta do saldo do banco')
        A.locator('button[data-act="pontoBancoLancar"]').first.click(); A.wait_for_timeout(500)
        A.fill('#bHoras', '01:00'); A.fill('#bMotivo', 'curto')
        A.locator('#modals .mbg').last.locator('[data-av="ok"]').click(); A.wait_for_timeout(600)
        check('pelo menos 10 letras' in A.inner_text('#modals .mbg:last-child'), modo + ': motivo curto é recusado no banco')
        A.locator('#modals .mbg').last.locator('[data-av="cancelar"]').click(); A.wait_for_timeout(300)

        # Licença de dias: férias de 2 dias começando hoje; o dia aparece no espelho com o nome do tipo e sem falta
        A.locator('button[data-act="pontoSecFunc"][data-sec="lanc"]').click(); A.wait_for_timeout(400)
        A.locator('button[data-act="pontoLicencaLancar"]').first.click(); A.wait_for_timeout(500)
        A.locator('input[name="lModo"][value="licenca"]').check(); A.wait_for_timeout(200)
        A.select_option('#lJust', 'FERIAS'); A.fill('#lQtd', '2'); A.wait_for_timeout(200)
        check(A.input_value('#lFim') != '', modo + ': data fim calcula a partir da quantidade de dias')
        A.locator('#modals .mbg').last.locator('[data-av="ok"]').click(); A.wait_for_timeout(900)
        check('Licença lançada.' in A.inner_text('body') and 'Ferias' in A.inner_text('#pontoLancSec'), modo + ': licença de dias aparece no espelho')

        # Justificar um dia (como no iFractal): atestado com 2 horas justificadas e observação
        A.locator('button[data-act="pontoLicencaLancar"]').first.click(); A.wait_for_timeout(500)
        A.locator('input[name="lModo"][value="justificar"]').check(); A.wait_for_timeout(200)
        A.select_option('#lJust', 'ATESTADO MEDICO'); A.fill('#lMinJ', '02:00'); A.fill('#lObs', 'Atestado entregue na recepção')
        A.locator('#modals .mbg').last.locator('[data-av="ok"]').click(); A.wait_for_timeout(900)
        check('Justificativa lançada.' in A.inner_text('body') and 'Atestado medico' in A.inner_text('#pontoLancSec'), modo + ': justificativa de um dia aparece no espelho')
        A.locator('button[data-act="pontoLicencaLancar"]').first.click(); A.wait_for_timeout(500)
        A.locator('input[name="lModo"][value="justificar"]').check(); A.fill('#lMinJ', '25:00'); A.select_option('#lJust', 'FERIAS')
        A.locator('#modals .mbg').last.locator('[data-av="ok"]').click(); A.wait_for_timeout(600)
        check('Informe um tempo válido' in A.inner_text('#modals .mbg:last-child'), modo + ': horas justificadas inválidas são recusadas')
        A.locator('#modals .mbg').last.locator('[data-av="cancelar"]').click(); A.wait_for_timeout(300)
        A.locator('button[data-act="pontoSecFunc"][data-sec="espelho"]').click(); A.wait_for_timeout(400)
        check('Resumo mensal de jornada' in A.inner_text('body') and 'Saldo do mês' in A.inner_text('body'), modo + ': espelho traz o resumo mensal de jornada')
        A.select_option('select[data-act="pontoFiltroFunc"]', ''); A.wait_for_timeout(600)
        check('Banco de horas' in A.inner_text('body'), modo + ': resumo mostra o banco de horas do mês')

        # Fechamento mensal: mês em andamento não fecha; mês passado fecha; reabrir exige justificativa
        check(A.locator('[data-act="pontoFechar"]').is_disabled(), modo + ': mês em andamento não pode ser fechado')
        A.fill('input[data-act="pontoMes"]', '2026-11'); A.locator('input[data-act="pontoMes"]').dispatch_event('change'); A.wait_for_timeout(1200)
        check(not A.locator('[data-act="pontoFechar"]').is_disabled(), modo + ': mês passado pode ser fechado')
        A.locator('[data-act="pontoFechar"]').click(); A.wait_for_selector('#modals .mbg')
        A.locator('#modals .mbg').last.locator('[data-av="ok"]').click(); A.wait_for_timeout(1000)
        check(ponte.sql("select fechado from esc_ponto_fechamentos where mes='2026-11'")[0][0] is True, modo + ': mês fechado gravado')
        check(ponte.sql("select count(*) from esc_ponto_auditoria where acao='mes_fechado'")[0][0] >= 1, modo + ': fechamento fica na auditoria')
        ponte.sql("insert into esc_ponto_correcoes (funcionario_id, dia, rotulo, hora, justificativa) values (%s, '2026-11-10', 'entrada', '08:00', 'Esqueci de bater a entrada de novembro')", (fid,))
        A.locator('[data-act="pontoAba"][data-aba="corr"]').click(); A.wait_for_timeout(900)
        A.locator('[data-act="pontoDecidir"][data-aprovar="1"]').first.click(); A.wait_for_selector('#motivoDec')
        A.locator('#modals .mbg').last.locator('[data-av="ok"]').click(); A.wait_for_timeout(700)
        check('Este mês está fechado' in A.inner_text('#modals'), modo + ': aprovar correção em mês fechado é recusado com aviso')
        A.locator('#modals .mbg').last.locator('[data-av="cancelar"]').click(); A.wait_for_timeout(300)
        check(ponte.sql("select count(*) from esc_ponto_marcacoes where origem='correcao' and dia='2026-11-10'")[0][0] == 0, modo + ': nenhuma marcação criada em mês fechado')
        A.locator('[data-act="pontoAba"][data-aba="marc"]').click(); A.wait_for_timeout(600)
        A.locator('[data-act="pontoReabrir"]').click(); A.wait_for_selector('#rJust')
        A.fill('#rJust', 'curto'); A.locator('#modals .mbg').last.locator('[data-av="ok"]').click(); A.wait_for_timeout(700)
        check('10 letras' in A.inner_text('#modals'), modo + ': reabrir sem justificativa válida é recusado')
        A.fill('#rJust', 'Conferência de folha após ajuste de jornada'); A.locator('#modals .mbg').last.locator('[data-av="ok"]').click(); A.wait_for_timeout(1000)
        check(ponte.sql("select fechado from esc_ponto_fechamentos where mes='2026-11'")[0][0] is False, modo + ': mês reaberto')
        check(ponte.sql("select count(*) from esc_ponto_auditoria where acao='mes_reaberto'")[0][0] >= 1, modo + ': reabertura com justificativa fica na auditoria')
        A.fill('input[data-act="pontoMes"]', mes_atual_teste()); A.locator('input[data-act="pontoMes"]').dispatch_event('change'); A.wait_for_timeout(800)
        print('ERROS_PAGINA', erros, flush=True)
        check(not erros, modo + ': sem erro de página')
        b.close()


if __name__ == '__main__':
    if len(sys.argv) == 2 and sys.argv[1] in ('computador', 'iPhone'):
        rodar(sys.argv[1])
        print('\nFALHAS_UM', len(falhas), 'ERROS_UM', len(erros), flush=True)
        sys.exit(1 if falhas or erros else 0)
    # cada tamanho roda em outro processo: o banco de teste é recriado do zero a cada um
    total_f = 0
    for m in ('computador', 'iPhone'):
        r = subprocess.run([sys.executable, os.path.abspath(__file__), m], capture_output=True, text=True)
        print(r.stdout, end='', flush=True)
        if r.stderr.strip():
            print(r.stderr[-1500:], flush=True)
        total_f += 1 if r.returncode else 0
    print('\nTAMANHOS_COM_FALHA', total_f, flush=True)
    sys.exit(1 if total_f else 0)
