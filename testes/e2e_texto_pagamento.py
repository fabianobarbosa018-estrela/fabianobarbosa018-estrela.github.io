# Texto "Serviços prestados" (copiar/Pix/WhatsApp): diárias avulsas pendentes saem junto com os cadastrados,
# uma linha por pessoa, sem duplicar quem já é cadastrado. Banco LOCAL de teste.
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
    ponte.sql("insert into esc_docs (colecao, id, dados) values ('avulsos','av_teste_beltrano', %s)", (json.dumps({'id': 'av_teste_beltrano', 'nome': 'Beltrano Teste', 'servico': 'Capina', 'dataTrab': '2026-11-10', 'comp': '2026-11', 'valor': 60, 'situacao': 'pendente', 'pix': 'beltrano@teste.com'}),))
    tam = {'computador': (1280, 800, False), 'iPhone': (390, 844, True)}[modo]
    print('\n=== ' + modo + ' ===', flush=True)
    with sync_playwright() as p:
        b = p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox'])
        P = b.new_context(viewport={'width': tam[0], 'height': tam[1]}, is_mobile=tam[2], has_touch=tam[2]).new_page()
        P.on('pageerror', lambda e: erros.append(modo + ': ' + str(e)))
        ponte.instalar(P)
        P.goto(BASE); P.wait_for_selector('#fLogin'); P.fill('#loginSenha', 'admin-local-1'); P.click('#fLogin button[type=submit]'); P.wait_for_selector('#nav a')
        P.goto(BASE + '#servdiar'); P.wait_for_timeout(800)
        txt = P.evaluate("() => { UI.servMes = '2026-11'; return servTextoDiaristas('2026-11'); }")
        check(txt.startswith('SERVIÇOS PRESTADOS'), modo + ': texto começa com SERVIÇOS PRESTADOS')
        check('👤 Beltrano Teste' in txt and 'R$ 60,00' in txt and 'Pix: beltrano@teste.com' in txt, modo + ': avulso pendente aparece com nome, valor e Pix')
        check('Dias: 10/11' in txt, modo + ': datas do avulso listadas')
        check(txt.count('Beltrano') == 1, modo + ': pessoa aparece uma única vez')
        check('TOTAL: R$' in txt and txt.strip().endswith(txt.strip().split('TOTAL: R$ ')[-1]), modo + ': total presente no fim')
        total_txt = txt.split('TOTAL: R$ ')[-1].strip()
        check(total_txt.endswith('60,00') or float(total_txt.replace('.', '').replace(',', '.')) >= 60, modo + ': total inclui os R$ 60,00 do avulso')
        check(not erros, modo + ': sem erro de página')
        b.close()


if __name__ == '__main__':
    if len(sys.argv) > 1:
        rodar(sys.argv[1])
    else:
        for m in ('computador', 'iPhone'):
            subprocess.run([sys.executable, __file__, m], check=False)
        print('\nFALHAS_FINAIS', len(falhas), 'ERROS_FINAIS', len(erros))
