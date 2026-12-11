# Ponto v2 (Fase 1): tela de bater ponto sem lista de nomes; PIN pessoal de 8 dígitos identifica o funcionário;
# batidas com rótulo (entrada, café, almoço, expediente); anti-duplicidade de 2 min; retorno automático em 5 s;
# limite global de tentativas; administrador define PIN de 8 dígitos e vê as batidas com os nomes.
# Banco LOCAL de teste (computador e iPhone, em subprocessos). Requer escalas/ servida em http://127.0.0.1:8765.
import os, sys, subprocess
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from playwright.sync_api import sync_playwright
from ponte_local import Ponte, preparar_banco

BASE = "http://127.0.0.1:8765/index.html"
falhas, erros = [], []
PIN = "1234"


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

        # PIN certo: abre a tela do funcionário, sem precisar de botão
        teclar(F, PIN); F.wait_for_selector('[data-rot="entrada"]', timeout=10000)
        check('Total trabalhado hoje' in F.inner_text('body'), modo + ': PIN certo abre a tela de bater ponto')
        check(F.locator('.k-proxima').count() == 1 and 'Entrada' in F.locator('.k-proxima').inner_text(), modo + ': próxima batida (Entrada) destacada')
        F.locator('[data-rot="entrada"]').click(); F.wait_for_selector('text=Ponto registrado', timeout=10000)
        check(ponte.sql("select rotulo||'/'||tipo from esc_ponto_marcacoes where funcionario_id=%s order by id", (fid,))[0][0] == 'entrada/entrada', modo + ': batida Entrada gravada com rótulo e tipo')
        check(F.locator('text=Imprimir comprovante').count() == 1, modo + ': confirmação com comprovante')
        check('Registro nº' in F.inner_text('body'), modo + ': comprovante mostra o número do registro (NSR)')
        check(ponte.sql("select nsr is not null from esc_ponto_marcacoes where funcionario_id=%s order by id limit 1", (fid,))[0][0] is True, modo + ': batida gravada com NSR')

        # Volta sozinha em 5 s para a tela inicial
        F.wait_for_selector('.k-teclado', timeout=8000)
        check('Digite seu PIN' in F.inner_text('body'), modo + ': volta automaticamente à tela inicial')

        # Duplicidade acidental: mesma batida em até 2 minutos é recusada
        teclar(F, PIN); F.wait_for_selector('[data-rot="entrada"]', timeout=10000)
        F.locator('[data-rot="entrada"]').click(); F.wait_for_timeout(900)
        check('Você já registrou' in F.inner_text('body'), modo + ': repetir a mesma batida em 2 min é recusado')
        check(ponte.sql("select count(*) from esc_ponto_marcacoes where funcionario_id=%s", (fid,))[0][0] == 1, modo + ': duplicada não grava nada')

        # Outras batidas: pode registrar fora da ordem prevista (aqui: café antes do almoço)
        F.locator('[data-rot="cafe_saida"]').click(); F.wait_for_selector('text=Ponto registrado', timeout=10000)
        check(ponte.sql("select rotulo||'/'||tipo from esc_ponto_marcacoes where funcionario_id=%s order by id desc limit 1", (fid,))[0][0] == 'cafe_saida/saida', modo + ': saída para o café gravada como saída')
        F.wait_for_selector('.k-teclado', timeout=8000)

        # Tela individual mostra histórico e total
        teclar(F, PIN); F.wait_for_selector('[data-rot="entrada"]', timeout=10000)
        check(F.locator('.k-lin').count() == 2, modo + ': histórico do dia mostra as duas batidas')
        check(F.locator('.k-feito').count() == 2, modo + ': batidas feitas aparecem marcadas')
        F.locator('#kSair').click(); F.wait_for_selector('.k-teclado')

        # Pedido de correção pelo funcionário (não altera nada ainda)
        teclar(F, PIN); F.wait_for_selector('[data-rot="entrada"]', timeout=10000)
        F.locator('#kCorrigir').click(); F.wait_for_selector('#cJust')
        F.select_option('#cRot', 'almoco_volta'); F.fill('#cJust', 'Esqueci de bater a volta do almoço')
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
        corpo_adm = A.inner_text('body')
        check('E1' in corpo_adm and 'S1' in corpo_adm and 'Totais' in corpo_adm, modo + ': espelho mostra a tabela mensal com batidas numeradas e totais')
        check(A.locator('#pontoEspelho table tbody tr').count() >= 28, modo + ': espelho lista todos os dias do mês')
        A.locator('[data-act="pontoJornada"][data-id="%s"]' % fid).first.click(); A.wait_for_selector('#jEnt')
        A.fill('#jEnt', '09:00'); A.fill('#jSai', '18:00'); A.fill('#jInt', '60')
        A.locator('#modals .mbg').last.locator('[data-av="ok"]').click(); A.wait_for_timeout(900)
        check(ponte.sql("select carga_min from esc_ponto_jornadas where funcionario_id=%s", (fid,))[0][0] == 480, modo + ': jornada 09h-18h com 1h de intervalo gera carga de 8h')
        check('Jornada prevista' in A.inner_text('body') and '09:00' in A.inner_text('body'), modo + ': espelho mostra a jornada prevista')
        check(ponte.sql("select count(*) from esc_ponto_auditoria where acao='jornada_salva' and alvo=%s", (fid,))[0][0] >= 1, modo + ': alteração de jornada fica na auditoria')
        A.locator('[data-act="pontoAba"][data-aba="corr"]').click(); A.wait_for_timeout(900)
        check('Esqueci de bater a volta do almoço' in A.inner_text('body'), modo + ': administrador vê o pedido de correção')
        A.locator('[data-act="pontoDecidir"][data-aprovar="1"]').first.click(); A.wait_for_selector('#motivoDec')
        A.locator('#modals .mbg').last.locator('[data-av="ok"]').click(); A.wait_for_timeout(900)
        check(ponte.sql("select status from esc_ponto_correcoes where funcionario_id=%s", (fid,))[0][0] == 'aprovada', modo + ': pedido aprovado')
        check(ponte.sql("select count(*) from esc_ponto_marcacoes where funcionario_id=%s and origem='correcao'", (fid,))[0][0] == 1, modo + ': aprovação cria nova marcação de correção')
        check(ponte.sql("select count(*) from esc_ponto_marcacoes where funcionario_id=%s and origem='batida'", (fid,))[0][0] == 2, modo + ': batidas originais continuam as mesmas')
        A.locator('[data-act="pontoAba"][data-aba="aud"]').click(); A.wait_for_timeout(900)
        corpo_aud = A.inner_text('body')
        check('correcao aprovada' in corpo_aud and 'correcao solicitada' in corpo_aud, modo + ': auditoria registra pedido e aprovação')
        A.locator('[data-act="pontoAba"][data-aba="pres"]').click(); A.wait_for_timeout(900)
        check('Presentes' in A.inner_text('body') and 'Ausentes' in A.inner_text('body'), modo + ': presença em tempo real aparece')
        A.locator('[data-act="pontoAba"][data-aba="marc"]').click(); A.wait_for_timeout(600)
        check(sem_rolagem(A), modo + ': aba Ponto sem rolagem horizontal')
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
