# Teste de fumaça da aba Vale-transporte com o ponto ligado (banco local de teste).
# Confere: a tela abre sem erro de página, lê o ponto (aviso de conferência) e mostra o VT do mês.
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from playwright.sync_api import sync_playwright
from ponte_local import Ponte, preparar_banco

BASE = "http://127.0.0.1:8765/index.html"
falhas, erros = [], []
def check(cond, msg):
    print(('ok: ' if cond else 'FALHA: ') + msg, flush=True)
    if not cond: falhas.append(msg)

preparar_banco('e2e'); ponte = Ponte('e2e')
with sync_playwright() as p:
    b = p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox'])
    A = b.new_context(viewport={'width': 1280, 'height': 800}).new_page()
    A.on('pageerror', lambda e: erros.append(str(e)))
    ponte.instalar(A)
    A.goto(BASE); A.wait_for_selector('#fLogin'); A.fill('#loginSenha', 'admin-local-1'); A.click('#fLogin button[type=submit]'); A.wait_for_selector('#nav a')
    A.goto(BASE + '#vt'); A.wait_for_timeout(2500)
    corpo = A.inner_text('body')
    check('Vale-transporte' in corpo, 'aba Vale-transporte abre')
    check('Conferindo as batidas' not in corpo, 'a conferência com o ponto termina (não fica carregando)')
    check('desligada' in corpo, 'sem data de início, a conferência fica desligada e o VT usa só a escala')
    check(ponte.sql("select count(*) from esc_ponto_config where chave='vt_inicio'")[0][0] == 0, 'nada é ativado sozinho')
    A.fill('#vtInicioPonto', '2026-11-01'); A.locator('button', has_text='Ativar conferência').click(); A.wait_for_timeout(1500)
    corpo = A.inner_text('body')
    check('Conferência ativa desde 01/11/2026' in corpo, 'ativar com a data mostra a conferência ligada')
    check(ponte.sql("select valor from esc_ponto_config where chave='vt_inicio'")[0][0] == '2026-11-01', 'data de início gravada')
    check(ponte.sql("select count(*) from esc_ponto_auditoria where acao='vt_inicio_definido'")[0][0] >= 1, 'ativação fica na auditoria')
    A.locator('.vtPilotoChk').nth(0).uncheck(); A.locator('button', has_text='Salvar').click(); A.wait_for_timeout(1500)
    corpo = A.inner_text('body')
    check('só para' in corpo, 'desmarcar um funcionário limita a conferência a quem está marcado')
    check(ponte.sql("select valor from esc_ponto_config where chave='vt_piloto'")[0][0] != '', 'lista de funcionários gravada')
    check(not erros, 'sem erro de página na aba (' + ('; '.join(erros) if erros else 'nenhum') + ')')
    b.close()
print('FALHAS', len(falhas), 'ERROS', len(erros))
sys.exit(1 if falhas or erros else 0)
