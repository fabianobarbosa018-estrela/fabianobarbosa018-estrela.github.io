# Ponto por PIN: administrador define PIN; funcionário bate na tela pública (#bater) sem login;
# entrada/saída alternam; PIN errado não bate; 5 erros bloqueiam por 5 min; admin vê as marcações.
# Banco LOCAL de teste, computador e iPhone (subprocessos).
import os, sys, subprocess
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from playwright.sync_api import sync_playwright
from ponte_local import Ponte, preparar_banco

BASE = "http://127.0.0.1:8765/index.html"
falhas, erros = [], []


def check(cond, msg):
    print(('ok: ' if cond else 'FALHA: ') + msg, flush=True)
    if not cond:
        falhas.append(msg)


def teclar(P, pin):
    for d in pin:
        P.locator('[data-n="%s"]' % d).click()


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
        check(A.locator('[data-act="pontoDefinir"]').count() >= 1, modo + ': admin vê a aba Ponto com os funcionários')
        A.locator('[data-act="pontoDefinir"][data-id="%s"]' % fid).first.click(); A.wait_for_selector('#pinNovo')
        A.fill('#pinNovo', '12'); A.locator('#modals .mbg').last.locator('[data-av="ok"]').click(); A.wait_for_timeout(600)
        check(ponte.sql("select count(*) from esc_ponto_pins where funcionario_id=%s", (fid,))[0][0] == 0, modo + ': PIN com 2 dígitos é recusado')
        A.fill('#pinNovo', '1234'); A.locator('#modals .mbg').last.locator('[data-av="ok"]').click()
        for _ in range(40):
            if ponte.sql("select count(*) from esc_ponto_pins where funcionario_id=%s", (fid,))[0][0] == 1: break
            A.wait_for_timeout(250)
        check(ponte.sql("select count(*) from esc_ponto_pins where funcionario_id=%s", (fid,))[0][0] == 1, modo + ': PIN 1234 salvo')
        check(ponte.sql("select hash <> '1234' from esc_ponto_pins where funcionario_id=%s", (fid,))[0][0] is True, modo + ': PIN não fica em texto puro no banco')

        F = b.new_context(viewport={'width': tam[0], 'height': tam[1]}, is_mobile=tam[2], has_touch=tam[2]).new_page()
        F.on('pageerror', lambda e: erros.append(modo + ' ponto: ' + str(e)))
        ponte.instalar(F)
        F.goto(BASE + '#bater'); F.wait_for_selector('[data-pf]', timeout=15000)
        check(F.locator('[data-pf]').count() >= 1, modo + ': tela de bater ponto lista o funcionário sem login')
        F.locator('[data-pf="%s"]' % fid).click(); F.wait_for_selector('[data-n]')
        teclar(F, '9999'); F.locator('#pOk').click(); F.wait_for_timeout(900)
        check('incorreto' in F.inner_text('body'), modo + ': PIN errado não bate o ponto')
        check(ponte.sql("select count(*) from esc_ponto_marcacoes where funcionario_id=%s", (fid,))[0][0] == 0, modo + ': nenhuma marcação com PIN errado')
        for _ in range(4): F.locator('[data-apagar]').click()
        teclar(F, '1234'); F.locator('#pOk').click(); F.wait_for_timeout(1200)
        check('Entrada registrada' in F.inner_text('body'), modo + ': PIN certo registra entrada')
        F.locator('#pNovo').click(); F.wait_for_selector('[data-pf]')
        F.locator('[data-pf="%s"]' % fid).click(); F.wait_for_selector('[data-n]')
        teclar(F, '1234'); F.locator('#pOk').click(); F.wait_for_timeout(1200)
        check('Saída registrada' in F.inner_text('body'), modo + ': segunda marcação do dia registra saída')
        tipos = [r[0] for r in ponte.sql("select tipo from esc_ponto_marcacoes where funcionario_id=%s order by registrado_em", (fid,))]
        check(tipos == ['entrada', 'saida'], modo + ': entrada e saída alternam no servidor (%s)' % (tipos,))

        F.locator('#pNovo').click(); F.wait_for_selector('[data-pf]')
        F.locator('[data-pf="%s"]' % fid).click(); F.wait_for_selector('[data-n]')
        for _ in range(5):
            teclar(F, '0000'); F.locator('#pOk').click(); F.wait_for_timeout(500)
            for _k in range(4): F.locator('[data-apagar]').click()
        check(ponte.sql("select bloqueado_ate is not null from esc_ponto_pins where funcionario_id=%s", (fid,))[0][0] is True, modo + ': 5 erros gravam bloqueio no servidor')
        teclar(F, '1234'); F.locator('#pOk').click(); F.wait_for_timeout(800)
        check('Muitas tentativas' in F.inner_text('body'), modo + ': PIN certo fica bloqueado durante o bloqueio')
        ponte.sql("update esc_ponto_pins set bloqueado_ate = null, tentativas = 0 where funcionario_id=%s", (fid,))

        A.reload(); A.wait_for_timeout(1500)
        check(A.locator('text=PIN definido').count() >= 1, modo + ': admin vê "PIN definido"')
        check(A.evaluate("document.documentElement.scrollWidth <= document.documentElement.clientWidth"), modo + ': sem rolagem horizontal')
        check(A.locator('text=1 dia trabalhado').count() >= 1, modo + ': funcionário mostra 1 dia trabalhado')
        A.locator('details[data-det="%s"] summary' % fid).first.click(); A.wait_for_timeout(300)
        corpo = A.inner_text('body')
        check('Trabalhou' in corpo and 'entrada ' in corpo and 'saída ' in corpo, modo + ': dia a dia mostra Trabalhou com horários de entrada e saída')
        check(A.locator('text=folga').count() >= 1, modo + ': resumo mostra folgas')
        A.evaluate('render()'); A.wait_for_timeout(500)
        check(A.locator('details[data-det="%s"][open]' % fid).count() == 1, modo + ': dia a dia continua aberto após redesenhar')
        check(A.evaluate("document.documentElement.scrollWidth <= document.documentElement.clientWidth"), modo + ': dia a dia sem rolagem horizontal')
        check(not erros, modo + ': sem erro de página')
        b.close()


if __name__ == '__main__':
    if len(sys.argv) > 1:
        rodar(sys.argv[1])
    else:
        for m in ('computador', 'iPhone'):
            subprocess.run([sys.executable, __file__, m], check=False)
        print('\nFALHAS_FINAIS', len(falhas), 'ERROS_FINAIS', len(erros))
