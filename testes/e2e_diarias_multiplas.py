# Diárias avulsas: lançar várias datas de uma vez (um lançamento por dia, sem duplicar datas repetidas).
# Banco LOCAL de teste, computador (1280px) e iPhone (390px) em subprocessos.
import os, sys, subprocess
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from playwright.sync_api import sync_playwright
from ponte_local import Ponte, preparar_banco

BASE = "http://127.0.0.1:8765/index.html"
falhas, erros = [], []


def abrir(P, sel):
    """Abre as pessoas (lista recolhida) e espera o botão ficar visível; a tela pode ser redesenhada logo após a gravação."""
    loc = P.locator(sel).first
    for _ in range(30):
        P.evaluate("() => document.querySelectorAll('#avLista details').forEach(d => d.open = true)")
        if loc.count() and loc.is_visible():
            break
        P.wait_for_timeout(200)
    return loc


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
        P.goto(BASE + '#servdiar'); P.wait_for_timeout(1000)
        P.evaluate("() => { UI.servMes = '2026-11'; UI.servGrupo = 'diaria'; render(); }"); P.wait_for_timeout(700)

        def total(ym):
            return P.evaluate("(ym) => relTeste.dados(ym, {}).porCat['diariaAvulsa']", ym)
        base_av = total('2026-11')

        P.locator('[data-act="avulNovo"]').first.click(); P.wait_for_selector('#avNome')
        P.fill('#avNome', 'Aquily'); P.fill('#avServico', 'Bar'); P.fill('#avValor', '100')
        P.fill('#avDataTrab', '2026-11-03'); P.locator('[data-av="addData"]').click()
        P.fill('#avDataTrab', '2026-11-05'); P.locator('[data-av="addData"]').click()
        P.fill('#avDataTrab', '2026-11-05'); P.locator('[data-av="addData"]').click()  # repetida: não pode duplicar
        check(P.locator('#avDatas [data-rm]').count() == 2, modo + ': datas repetidas não entram duas vezes (2 chips)')
        P.locator('#avDatas [data-rm]').first.click()
        check(P.locator('#avDatas [data-rm]').count() == 1, modo + ': remover um dia da lista funciona')
        P.fill('#avDataTrab', '2026-11-03'); P.locator('[data-av="addData"]').click()
        P.select_option('#avSit', 'pago'); P.fill('#avDataPag', '2026-12-04')
        P.locator('[data-av="salvar"]').click(); P.wait_for_timeout(500)
        P.locator('#modals .mbg').last.locator('.mf button.pri').click(); P.wait_for_timeout(1500)
        rows = ponte.sql("select dados->>'dataTrab', dados->>'comp', dados->>'situacao', (dados->>'valor')::numeric from esc_docs where colecao='avulsos' and not apagado and dados->>'nome'='Aquily' order by 1")
        check(rows == [('2026-11-03', '2026-11', 'pago', 100), ('2026-11-05', '2026-11', 'pago', 100)] or [(r[0], r[1], r[2], float(r[3])) for r in rows] == [('2026-11-03', '2026-11', 'pago', 100.0), ('2026-11-05', '2026-11', 'pago', 100.0)], modo + ': gravou um lançamento por dia, sem duplicar (%s)' % (rows,))
        check(abs(total('2026-11') - base_av - 200) < 0.01, modo + ': relatório soma 2 diárias (+200)')
        # totais por pessoa na lista (Aquily: 2 dias = R$ 200) e botão de WhatsApp
        resumo = P.locator('#avulsasBloco').inner_text()
        check('Diaristas' in resumo and 'Aquily' in resumo and 'R$ 200,00' in resumo, modo + ': lista mostra pessoa com total (Aquily, R$ 200,00)')
        check(P.locator('[data-act="avulCopiar"]').count() == 1, modo + ': botão "Copiar para WhatsApp" presente')
        # busca por nome e filtros de situação (na própria tela)
        P.fill('#avBusca', 'zzzz'); P.wait_for_timeout(200)
        check(not P.locator('#avLista details.av-p').first.is_visible(), modo + ': busca sem resultado esconde a pessoa')
        P.fill('#avBusca', 'aquil'); P.wait_for_timeout(200)
        check(P.locator('#avLista details.av-p').first.is_visible(), modo + ': busca por parte do nome mostra a pessoa (sem acento/maiúscula)')
        P.fill('#avBusca', ''); P.wait_for_timeout(200)
        P.locator('[data-act="avulFiltro"][data-id="pend"]').first.click(); P.wait_for_timeout(700)
        check(P.locator('#avLista details.av-p').count() == 0, modo + ': filtro Pendentes esconde quem está totalmente pago')
        P.locator('[data-act="avulFiltro"][data-id="pago"]').first.click(); P.wait_for_timeout(700)
        check(P.locator('#avLista details.av-p').count() == 1, modo + ': filtro Pagos mostra Aquily (2 dias pagos)')
        P.locator('[data-act="avulFiltro"][data-id="todos"]').first.click(); P.wait_for_timeout(700)
        # excluir um dos lançamentos por engano: sai do relatório (-100) e some do banco
        id_excl = ponte.sql("select id from esc_docs where colecao='avulsos' and not apagado and dados->>'nome'='Aquily' and dados->>'dataTrab'='2026-11-05'")[0][0]
        P.wait_for_timeout(400)
        abrir(P, '[data-act="avulExcluir"][data-id="%s"]' % id_excl).click(); P.wait_for_selector('#modals .mbg .mf button.danger')
        P.locator('#modals .mbg').last.locator('.mf button.danger').click(); P.wait_for_timeout(1200)
        apagados = ponte.sql("select apagado from esc_docs where id=%s", None) if False else ponte.sql("select apagado from esc_docs where colecao='avulsos' and id='%s'" % id_excl)
        check(apagados and apagados[0][0] is True, modo + ': excluir marca o lançamento como apagado no servidor')
        check(abs(total('2026-11') - base_av - 100) < 0.01, modo + ': excluir tira o valor do relatório (sobra +100)')
        check(not erros, modo + ': sem erro de página')
        b.close()


if __name__ == '__main__':
    if len(sys.argv) > 1:
        rodar(sys.argv[1])
    else:
        for m in ('computador', 'iPhone'):
            subprocess.run([sys.executable, __file__, m], check=False)
        print('\nFALHAS_FINAIS', len(falhas), 'ERROS_FINAIS', len(erros))
