# Página só de bater ponto (escalas/bater.html), instalável na tela inicial. Banco LOCAL de teste.
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from playwright.sync_api import sync_playwright
from ponte_local import Ponte, preparar_banco

URL = "http://127.0.0.1:8765/bater.html"
falhas, erros = [], []

def check(cond, msg):
    print(('ok: ' if cond else 'FALHA: ') + msg, flush=True)
    if not cond:
        falhas.append(msg)

preparar_banco('e2e')
ponte = Ponte('e2e')
# funcionário com aniversário neste mês (fuso de Recife) para checar o aviso de aniversariantes
from datetime import datetime, timedelta, timezone
_hoje = datetime.now(timezone(timedelta(hours=-3)))
_fid, _nome = ponte.sql("select id, split_part(dados->>'nome', ' ', 1) from esc_docs where colecao='funcionarios' order by id limit 1")[0]
ponte.sql("update esc_docs set dados = jsonb_set(dados, '{nascimento}', to_jsonb(%s::text)) where id = %s",
          (_hoje.replace(year=1990, day=min(_hoje.day, 28)).strftime('%Y-%m-%d'), _fid))
with sync_playwright() as p:
    b = p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox'])
    P = b.new_context(viewport={'width': 800, 'height': 1280}, is_mobile=True, has_touch=True).new_page()
    P.on('pageerror', lambda e: erros.append(str(e)))
    ponte.instalar(P)
    P.goto(URL); P.wait_for_selector('.k-teclado', timeout=20000)
    txt = P.inner_text('body')
    check(P.locator('.k-teclado').count() == 1, 'abre direto no teclado do PIN')
    check(P.locator('#nav').count() == 0 and 'Painel' not in txt and 'Escala' not in txt, 'não mostra nada do sistema de gestão')
    P.wait_for_timeout(1500)
    aniv = P.inner_text('#kAniv') if P.locator('#kAniv').count() else ''
    check(_nome in aniv and 'Aniversariantes' in aniv, 'aviso de aniversariantes do mês aparece na tela (%s)' % _nome)
    check('(dia' in aniv and '1990' not in aniv, 'aviso mostra só nome e dia, sem ano de nascimento')
    for d in '9999':
        P.locator('[data-n="%s"]' % d).click()
    P.wait_for_timeout(2500)
    check(P.locator('#kAviso').count() == 1 and P.inner_text('#kAviso').strip() != '', 'PIN inexistente: mostra aviso vindo do banco')
    check(P.locator('[data-n]').count() == 10, 'teclado com os 10 dígitos')
    check(not erros, 'sem erros de página %s' % erros[:2])
    b.close()

print('FALHAS', len(falhas), flush=True)
sys.exit(1 if falhas else 0)
