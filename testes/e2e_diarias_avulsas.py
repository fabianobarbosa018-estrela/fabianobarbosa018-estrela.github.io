# Diárias avulsas (aba Diaristas): lançar, dar baixa, desfazer, editar, recibo; entra no relatório só quando paga;
# não conta duas vezes; virada de mês começa zerada; mês encerrado não aceita alteração (servidor).
# Banco LOCAL de teste. Computador (1280px) e iPhone (390px) em subprocessos (banco limpo em cada um).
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
        check(P.locator('#avulsasBloco').count() == 1, modo + ': bloco "Diárias avulsas" dentro da aba Diaristas')
        check(P.locator('text=Diárias avulsas').count() >= 1 and P.locator('[data-act="avulNovo"]').count() >= 1, modo + ': botão "+ Diária avulsa" presente')

        def total(ym, cat='diariaAvulsa'):
            return P.evaluate("([ym, c]) => relTeste.dados(ym, {}).porCat[c]", [ym, cat])
        def geral(ym):
            return P.evaluate("(ym) => relTeste.dados(ym, {}).total", ym)
        base_av = total('2026-11'); base_geral = geral('2026-11')

        # 1) lançar já pago: Maria, trabalhou 10/11, pago em 04/12
        P.locator('[data-act="avulNovo"]').first.click(); P.wait_for_selector('#avNome')
        P.fill('#avNome', 'Maria Avulsa'); P.fill('#avServico', 'Limpeza da piscina'); P.fill('#avDataTrab', '2026-11-10'); P.fill('#avValor', '150')
        P.select_option('#avSit', 'pago'); P.fill('#avDataPag', '2026-12-04'); P.fill('#avObs', 'Pix da filha')
        P.locator('[data-av="salvar"]').click(); P.wait_for_timeout(500); P.locator('#modals .mbg').last.locator('.mf button.pri').click(); P.wait_for_timeout(1200)
        ids = ponte.sql("select id, dados->>'situacao', dados->>'comp', dados->>'dataPag' from esc_docs where colecao='avulsos' and not apagado")
        check(len(ids) == 1 and ids[0][1] == 'pago' and ids[0][2] == '2026-11' and ids[0][3] == '2026-12-04', modo + ': lançamento gravado como pago, competência 11, pago em 04/12 %s' % (ids,))
        av_id = ids[0][0] if ids else ''
        check(abs(total('2026-11') - base_av - 150) < 0.01, modo + ': entra no relatório de novembro, categoria Diárias avulsas (+150)')
        check(abs(geral('2026-11') - base_geral - 150) < 0.01, modo + ': total geral pago sobe 150, uma única vez')
        check(total('2026-12') == 0, modo + ': dezembro começa zerado (pagamento de 04/12 de trabalho de novembro não vai para dezembro)')
        ev = P.evaluate("(id) => relTeste.dados('2026-11', {}).todos.filter(r => r.pid.startsWith('avp:') && r.nome === 'Maria Avulsa').length")
        check(ev == 1, modo + ': o mesmo lançamento aparece uma única vez no relatório')

        # 2) pendente: não aparece no relatório; dar baixa põe; desfazer tira
        P.locator('[data-act="avulNovo"]').first.click(); P.wait_for_selector('#avNome')
        P.fill('#avNome', 'João Pendente'); P.fill('#avServico', 'Capina'); P.fill('#avDataTrab', '2026-11-12'); P.fill('#avValor', '80')
        P.locator('[data-av="salvar"]').click(); P.wait_for_timeout(800)
        pend_id = ponte.sql("select id from esc_docs where colecao='avulsos' and dados->>'nome'='João Pendente'")[0][0]
        check(abs(total('2026-11') - base_av - 150) < 0.01, modo + ': pendente não entra no relatório')
        abrir(P, '[data-act="avulBaixa"][data-id="%s"]' % pend_id).click(); P.wait_for_selector('#avBaixaData')
        P.fill('#avBaixaData', '2026-12-05'); P.locator('[data-av="ok"]').click()
        for _ in range(60):  # espera a gravação no servidor terminar (não só a tela)
            if ponte.sql("select dados->>'situacao' from esc_docs where colecao='avulsos' and id='%s'" % pend_id)[0][0] == 'pago': break
            P.wait_for_timeout(250)
        for _ in range(40):
            if abs(total('2026-11') - base_av - 230) < 0.01: break
            P.wait_for_timeout(250)
        check(abs(total('2026-11') - base_av - 230) < 0.01, modo + ': dar baixa põe o valor no relatório (+80)')
        abrir(P, '[data-act="avulDesfazer"][data-id="%s"]' % pend_id).click(); P.wait_for_selector('.mbg .mf button.danger')
        P.locator('#modals .mbg').last.locator('.mf button.danger').click(); P.wait_for_timeout(1000)
        check(abs(total('2026-11') - base_av - 150) < 0.01, modo + ': desfazer tira do relatório (volta a -80)')

        # 3) editar valor do pago: relatório reflete uma vez
        abrir(P, '[data-act="avulEditar"][data-id="%s"]' % av_id).click(); P.wait_for_selector('#avValor')
        P.fill('#avValor', '170'); P.locator('[data-av="salvar"]').click()
        for _ in range(40):
            if abs(total('2026-11') - base_av - 170) < 0.01: break
            P.wait_for_timeout(250)
        _ok = abs(total('2026-11') - base_av - 170) < 0.01
        if not _ok:
            print('DEBUG total=%s base=%s banco=%s' % (total('2026-11'), base_av, ponte.sql("select id, dados->>'valor', dados->>'situacao', dados->>'dataPag', dados->>'comp', apagado from esc_docs where colecao='avulsos' order by id")), flush=True)
            print('DEBUG erros=%s' % (erros,), flush=True)
        check(_ok, modo + ': editar valor atualiza o relatório sem duplicar (+170)')

        # 4) recibo do pago gera PDF sem erro
        abrir(P, '[data-act="avulRecibo"][data-id="%s"]' % av_id).click(); P.wait_for_timeout(1500)
        check(not erros, modo + ': recibo gerado sem erro')
        P.evaluate("() => document.querySelectorAll('#modals .mbg').forEach(m => m.remove())"); P.wait_for_timeout(300)

        # 5) encerramento: avulso de novembro não pode mais mudar (servidor)
        P.evaluate("() => { UI.rota = 'relatorios'; UI.mdl = {rel: {mes: '2026-11', cat: 'todas'}}; render(); }"); P.wait_for_timeout(600)
        P.locator('[data-act="mdlEncerrar"]').first.click(); P.wait_for_selector('.mbg .mf button.pri')
        P.locator('#modals .mbg').last.locator('.mf button.pri').click(); P.wait_for_timeout(1200)
        rec = P.evaluate("(id) => Nuvem.rpc('esc_salvar', {p_colecao: 'avulsos', p_id: id, p_dados: {nome: 'X', comp: '2026-11', situacao: 'pendente', valor: 1}}).then(() => 'gravou', e => String(e.message || e))", av_id)
        check('MES_ENCERRADO' in rec, modo + ': servidor recusa alteração em avulso de mês encerrado')

        # 6) sem rolagem lateral
        check(P.evaluate("() => document.documentElement.scrollWidth - window.innerWidth") <= 1, modo + ': sem rolagem horizontal')
        b.close()


if len(sys.argv) > 1:
    rodar(sys.argv[1])
    print('\nFALHAS_FINAIS', len(falhas), 'ERROS_FINAIS', len(erros), flush=True)
    sys.exit(1 if falhas or erros else 0)
rc = 0
for modo in ['computador', 'iPhone']:
    rc |= subprocess.run([sys.executable, __file__, modo]).returncode
sys.exit(rc)
