# Teste da aba Crachás e PIN (banco LOCAL). Requer escalas/ servida em http://127.0.0.1:8765.
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from playwright.sync_api import sync_playwright
from ponte_local import Ponte, preparar_banco

BASE = "http://127.0.0.1:8765/index.html"
falhas = []

def check(cond, msg):
    print(('ok: ' if cond else 'FALHA: ') + msg, flush=True)
    if not cond:
        falhas.append(msg)

preparar_banco('e2e')
ponte = Ponte('e2e')
erros = []
with sync_playwright() as p:
    b = p.chromium.launch()
    pg = b.new_page(viewport={'width': 1280, 'height': 800})
    ponte.instalar(pg)
    pg.on('pageerror', lambda e: erros.append(str(e)))
    pg.goto(BASE); pg.wait_for_selector('#fLogin'); pg.fill('#loginSenha', 'admin-local-1'); pg.click('#fLogin button[type=submit]'); pg.wait_for_selector('#nav a')
    pg.goto(BASE + '#ponto'); pg.wait_for_timeout(1500)
    pg.locator('[data-act="pontoAba"][data-aba="crachas"]').first.click(); pg.wait_for_timeout(900)
    check(pg.locator('[data-act="pontoGerarPins"]').count() == 1, 'aba Crachás mostra botão de gerar PIN')
    pg.locator('[data-act="pontoGerarPins"]').click(); pg.wait_for_timeout(1500)
    check(pg.locator('[data-act="pontoVerPin"]').count() >= 1, 'após gerar, funcionários têm "Ver PIN"')
    pg.locator('[data-act="pontoVerPin"]').first.click(); pg.wait_for_timeout(1200)
    texto = pg.locator('#modals .mbg').last.inner_text()
    import re
    check(re.search(r'\b\d{4}\b', texto) is not None, 'Ver PIN mostra um PIN de 4 dígitos')
    pg.locator('#modals .mbg [data-av="cancelar"]').last.click(); pg.wait_for_timeout(400)
    pg.locator('[data-act="pontoCrImprimir"]').first.click(); pg.wait_for_timeout(1500)
    check(pg.locator('#crachaImp .cracha').count() == 1, 'imprimir individual monta 1 crachá na folha')
    if pg.locator('#crFechar').count(): pg.locator('#crFechar').click(); pg.wait_for_timeout(300)
    pg.locator('[data-act="pontoAba"][data-aba="crachas"]').first.click(); pg.wait_for_timeout(600)
    pg.locator('[data-act="pontoCrImprimirTodos"]').click(); pg.wait_for_timeout(2000)
    n = pg.locator('#crachaImp .cracha').count()
    check(n >= 2, 'imprimir todos monta vários crachás (%d)' % n)
    check(not erros, 'sem erros de página %s' % erros[:2])
    b.close()
print('FALHAS', len(falhas), flush=True)
sys.exit(1 if falhas else 0)
