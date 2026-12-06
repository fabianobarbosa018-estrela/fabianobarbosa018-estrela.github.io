# Diarista (cadastrado): "Já foi pago (sem recibo)" registra o valor como pago na data informada;
# lançamentos pendentes continuam em aberto. Banco LOCAL de teste, computador e iPhone.
import os, sys, subprocess, json
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from playwright.sync_api import sync_playwright
from ponte_local import Ponte, preparar_banco

BASE = "http://127.0.0.1:8765/index.html"
falhas, erros = [], []


def check(cond, msg):
    print(('ok: ' if cond else 'FALHA: ') + msg, flush=True)
    if not cond:
        falhas.append(msg)


def rodar(modo):
    preparar_banco('e2e'); ponte = Ponte('e2e')
    tam = {'computador': (1280, 800, False), 'iPhone': (390, 844, True)}[modo]
    print('\n=== ' + modo + ' ===', flush=True)
    with sync_playwright() as p:
        b = p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox'])
        P = b.new_context(viewport={'width': tam[0], 'height': tam[1]}, is_mobile=tam[2], has_touch=tam[2]).new_page()
        P.on('pageerror', lambda e: erros.append(modo + ': ' + str(e)))
        ponte.instalar(P)
        P.goto(BASE); P.wait_for_selector('#fLogin'); P.fill('#loginSenha', 'admin-local-1'); P.click('#fLogin button[type=submit]'); P.wait_for_selector('#nav a')
        P.goto(BASE + '#servdiar'); P.wait_for_timeout(800)
        pid = P.evaluate("() => { const p = (S.prestadores||[]).find(x => (x.modalidade||'diaria') === 'diaria'); return p ? p.id : null; }")
        check(bool(pid), modo + ': há um diarista cadastrado no banco de teste')
        P.evaluate("""async (pid) => {
            UI.servMes = '2026-11'; UI.servGrupo = 'diaria';
            await servSalvar('2026-11', pid, { pagosDia: [{ id: 'pend1', valor: 300, data: '2026-11-03', status: 'pendente' }] });
            render();
        }""", pid)
        P.wait_for_timeout(800)
        P.evaluate("(pid) => servDiaPagar('2026-11', pid)", pid); P.wait_for_timeout(300)
        P.fill('#diaValor', '150'); P.fill('#diaData', '2026-12-05')
        P.locator('[data-act="servDiaJaPago"]').click(); P.wait_for_timeout(400)
        P.locator('#modals .mbg').last.locator('.mf button.pri').click(); P.wait_for_timeout(1500)
        lista = ponte.sql("select dados->'pagosDia' from esc_docs where colecao='servicos' and id = %s and not apagado", ('2026-11__' + pid,))
        dias = lista[0][0] if lista and lista[0] and lista[0][0] else []
        if isinstance(dias, str): dias = json.loads(dias)
        ja = [x for x in dias if x.get('status') == 'pago' and x.get('jaPago')]
        check(len(ja) == 1 and abs(float(ja[0]['valor']) - 150) < 0.01 and ja[0]['data'] == '2026-12-05', modo + ': registra R$ 150 como pago em 05/12, sem recibo')
        check(any(x.get('id') == 'pend1' and x.get('status') == 'pendente' for x in dias), modo + ': lançamento pendente anterior continua em aberto')
        check(not erros, modo + ': sem erro de página')
        b.close()


if __name__ == '__main__':
    if len(sys.argv) > 1:
        rodar(sys.argv[1])
    else:
        for m in ('computador', 'iPhone'):
            subprocess.run([sys.executable, __file__, m], check=False)
        print('\nFALHAS_FINAIS', len(falhas), 'ERROS_FINAIS', len(erros))
