# Teste dos modelos de jornada (banco LOCAL). Requer escalas/ servida em http://127.0.0.1:8765.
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
    pg.locator('[data-act="pontoAba"][data-aba="cad"]').first.click(); pg.wait_for_timeout(900)
    check(pg.locator('[data-act="pontoModelos"]').count() == 1, 'Cadastro mostra o botão Modelos de jornada')
    pg.locator('[data-act="pontoJornadaTodos"]').first.click(); pg.wait_for_timeout(700)
    check(pg.locator('#modals .mbg #tModelo').count() == 1, 'Definir jornada de todos mostra o seletor de modelo')
    pg.locator('#modals .mbg #tNomeMod').last.fill('Teste modelo A'); pg.wait_for_timeout(200)
    pg.locator('#modals .mbg [data-av="ok"]').last.click(); pg.wait_for_timeout(2000)
    check('Modelos de jornada (1)' in pg.locator('body').inner_text(), 'modelo salvo aparece no contador (1)')
    pg.locator('[data-act="pontoModelos"]').first.click(); pg.wait_for_timeout(700)
    check('Teste modelo A' in pg.locator('#modals .mbg').last.inner_text(), 'lista de modelos mostra o modelo salvo')
    pg.locator('#modals .mbg [data-md="excluir"]').last.click(); pg.wait_for_timeout(300)
    pg.locator('#modals .mbg [data-md="excluir"]').last.click(); pg.wait_for_timeout(1200)
    check('Nenhum modelo cadastrado' in pg.locator('#modals .mbg').last.inner_text(), 'modelo excluído some da lista')
    check(not erros, 'sem erros de página %s' % erros[:2])
    b.close()
print('FALHAS', len(falhas), flush=True)
sys.exit(1 if falhas else 0)
