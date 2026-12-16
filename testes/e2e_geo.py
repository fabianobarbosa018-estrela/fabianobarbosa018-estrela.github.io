# Teste da batida por geolocalização (banco LOCAL). Requer escalas/ em http://127.0.0.1:8765.
# Aparelhos emulados (Chromium): iPhone 13, Pixel 7 e iPad. Não substitui teste em aparelho real.
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from playwright.sync_api import sync_playwright
from ponte_local import Ponte, preparar_banco

BASE = "http://127.0.0.1:8765/index.html"
HOTEL = (-7.88489, -35.16878)
FORA = (-7.9100, -35.1700)          # ~3 km ao sul do hotel
PIN = "4826"
falhas, erros = [], []

def check(cond, msg):
    print(('ok: ' if cond else 'FALHA: ') + msg, flush=True)
    if not cond:
        falhas.append(msg)

def teclar(P, pin):
    for d in pin:
        P.locator('[data-n="%s"]' % d).click()

preparar_banco('e2e')
ponte = Ponte('e2e')

def entrar_admin(A):
    A.fill('#loginSenha', 'admin-local-1'); A.click('#fLogin button[type=submit]'); A.wait_for_selector('#nav a', timeout=20000)

def ir_ponto(A):
    A.goto('about:blank')
    A.goto(BASE + '#ponto')
    A.wait_for_selector('#fLogin, #nav a', timeout=20000)
    if A.locator('#fLogin').count():
        entrar_admin(A)
        A.goto('about:blank'); A.goto(BASE + '#ponto')
        A.wait_for_selector('#nav a', timeout=20000)
    A.wait_for_selector('select[data-act="pontoFiltroFunc"]', timeout=20000)
    A.wait_for_timeout(300)

ids = [r[0] for r in ponte.sql("select id from esc_docs where colecao='funcionarios' and not apagado and coalesce(dados->>'ativo','true')='true' order by dados->>'nome' limit 6")]
assert len(ids) >= 4, 'poucos funcionários para o teste'

with sync_playwright() as p:
    b = p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox'])

    # 1) Administração: define PIN, ativa a área e confere o mapa
    A = b.new_context(viewport={'width': 1280, 'height': 800}).new_page()
    A.on('pageerror', lambda e: erros.append('admin: ' + str(e) + ' @ ' + str(getattr(e, 'stack', ''))[:400]))
    ponte.instalar(A)
    A.goto(BASE); A.wait_for_selector('#fLogin'); A.fill('#loginSenha', 'admin-local-1'); A.click('#fLogin button[type=submit]'); A.wait_for_selector('#nav a')
    ir_ponto(A)
    A.locator('[data-act="pontoAba"][data-aba="geo"]').first.click()
    A.wait_for_selector('#geoMapa.leaflet-container', timeout=20000)
    try:
        A.wait_for_function("document.querySelectorAll('#geoMapa path.leaflet-interactive').length > 0", timeout=10000)
    except Exception:
        pass
    check(A.locator('#geoMapa path.leaflet-interactive').count() >= 1, 'aba Geolocalização mostra o mapa com o contorno da área')
    A.locator('#geoAtivo').check()
    A.locator('[data-act="pontoGeoSalvar"]').click(); A.wait_for_timeout(1200)
    row = ponte.sql("select ativo, jsonb_array_length(poligono) from esc_ponto_geo_config where id=1")[0]
    check(row[0] is True and row[1] >= 3, 'área salva e ativada no banco (%s vértices)' % row[1])

    # Para cada aparelho, funcionário diferente e PIN diferente (PIN único por funcionário)
    PINS = {ids[0]: '4826', ids[1]: '5111', ids[2]: '6222', ids[3]: '7333'}
    for fid, pin in PINS.items():
        ir_ponto(A)
        A.select_option('select[data-act="pontoFiltroFunc"]', fid); A.wait_for_timeout(400)
        A.locator('button[data-act="pontoSecFunc"][data-sec="pin"]').click(); A.wait_for_timeout(300)
        A.locator('[data-act="pontoDefinir"][data-id="%s"]' % fid).first.click(); A.wait_for_selector('#pinNovo')
        A.fill('#pinNovo', pin); A.locator('#modals .mbg').last.locator('[data-av="ok"]').click(); A.wait_for_timeout(500)

    def batida(nome_device, device, fid, pin, geo_ctx, esperar_local=None):
        ctx_kwargs = dict(p.devices[device]) if device else {}
        ctx_kwargs.update(geo_ctx)
        C = b.new_context(**ctx_kwargs)
        P = C.new_page()
        P.on('pageerror', lambda e: erros.append(nome_device + ': ' + str(e)))
        ponte.instalar(P)
        P.goto(BASE + '#bater'); P.wait_for_selector('.k-teclado', timeout=20000)
        teclar(P, pin); P.wait_for_timeout(300)
        P.wait_for_timeout(2500)
        if esperar_local:
            P.wait_for_selector(esperar_local, timeout=30000)
        return C, P

    def ultima(fid):
        return ponte.sql("select g.situacao, g.status, g.lat is not null, g.precisao_m, g.alertas from esc_ponto_geo_marcacoes g join esc_ponto_marcacoes m on m.nsr = g.nsr where m.funcionario_id=%s order by g.nsr desc limit 1", (fid,))[0]

    # 2) iPhone dentro da área
    ctx = {'geolocation': {'latitude': HOTEL[0], 'longitude': HOTEL[1], 'accuracy': 12}, 'permissions': ['geolocation'], }
    C1, P1 = batida('iPhone', 'iPhone 13', ids[0], '4826', ctx)
    check('Ponto registrado' in P1.inner_text('body'), 'iPhone dentro: ponto registrado')
    sit = ultima(ids[0])
    check(sit[0] == 'dentro' and sit[1] is None and sit[2] is True and sit[3] == 12, 'iPhone dentro: marcação com localização, sem pendência (%s)' % (sit,))

    # 3) Pixel fora da área: registra, mas vai para conferência
    ctx = {'geolocation': {'latitude': FORA[0], 'longitude': FORA[1], 'accuracy': 15}, 'permissions': ['geolocation'], }
    C2, P2 = batida('Android', 'Pixel 7', ids[1], '5111', ctx)
    check('fora da área' in P2.inner_text('body'), 'Android fora: aviso de conferência na tela')
    sit = ultima(ids[1])
    check(sit[0] == 'fora' and sit[1] == 'pendente', 'Android fora: marcação registrada e pendente (%s)' % (sit,))

    # 4) iPad com permissão negada: oferece registrar sem localização
    C3, P3 = batida('iPad', 'iPad (gen 7)', ids[2], '6222', {}, esperar_local='#kSemGeo')
    check('Localização indisponível' in P3.inner_text('body') and P3.locator('#kSemGeo').count() == 1, 'iPad sem permissão: mostra a alternativa')
    P3.locator('#kSemGeo').click(); P3.wait_for_timeout(2000)
    sit = ultima(ids[2])
    check(sit[0] == 'indisponivel' and sit[1] == 'pendente' and sit[2] is False, 'iPad sem localização: registrado e pendente (%s)' % (sit,))

    # 5) Precisão zero (sinal suspeito): registra, marcado para conferência
    ctx = {'geolocation': {'latitude': HOTEL[0], 'longitude': HOTEL[1], 'accuracy': 0}, 'permissions': ['geolocation'], }
    C4, P4 = batida('iPhone2', 'iPhone 13', ids[3], '7333', ctx)
    sit = ultima(ids[3])
    check(sit[1] == 'pendente' and 'precisao_zero' in (sit[4] or []), 'precisão zero vai para conferência (%s)' % (sit,))

    # 6) Conferência na administração: lista pendentes e aprova uma
    ir_ponto(A)
    A.locator('[data-act="pontoAba"][data-aba="georev"]').first.click()
    A.wait_for_selector('[data-act="pontoGeoRevisar"]', timeout=15000)
    check(A.locator('[data-act="pontoGeoRevisar"][data-dec="aprovada"]').count() >= 2, 'conferência lista as marcações pendentes')
    A.locator('[data-act="pontoGeoRevisar"][data-dec="aprovada"]').first.click(); A.wait_for_timeout(500)
    A.locator('#modals .mbg [data-av="ok"]').last.click(); A.wait_for_timeout(1200)
    check(ponte.sql("select count(*) from esc_ponto_geo_marcacoes where status='aprovada'")[0][0] == 1, 'aprovação grava na marcação, sem apagar nada')
    check(ponte.sql("select count(*) from esc_ponto_marcacoes")[0][0] >= 4, 'nenhuma batida foi apagada')

    # 7) Área desativada: não pede localização e registra como antes
    ir_ponto(A)
    A.locator('[data-act="pontoAba"][data-aba="geo"]').first.click()
    A.wait_for_selector('#geoMapa.leaflet-container', timeout=20000)
    A.locator('#geoAtivo').uncheck(); A.locator('[data-act="pontoGeoSalvar"]').click(); A.wait_for_timeout(1200)
    check(ponte.sql("select ativo from esc_ponto_geo_config where id=1")[0][0] is False, 'área desativada no banco')
    fid5 = ids[0]
    # O quiosque só aceita nova batida do mesmo PIN depois de 2 minutos (regra anti-repetição): espera
    import time; time.sleep(125)
    C5, P5 = batida('iPhone3', 'iPhone 13', fid5, '4826', {})
    P5.wait_for_timeout(1500)
    if 'Ponto registrado' not in P5.inner_text('body'): print('DEBUG P5:', P5.inner_text('body')[:300].replace(chr(10),' | '), flush=True)
    check('Ponto registrado' in P5.inner_text('body') and 'Localização indisponível' not in P5.inner_text('body'), 'área desativada: registra sem pedir localização')

    for c in (C1, C2, C3, C4, C5):
        c.close()
    b.close()

check(not erros, 'sem erros de página %s' % erros[:3])
print('FALHAS', len(falhas), flush=True)
sys.exit(1 if falhas else 0)
