# Baixas de pagamento (Serviços prestados e VT): "Já pago", "Pagar diferença", "Desfazer",
# lançamento de diárias, pagamento em lote e VT. Banco LOCAL de teste (testes/banco_local),
# nunca a produção. Roda no computador (1280px) e no iPhone (390px).
import os, sys, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from playwright.sync_api import sync_playwright
from ponte_local import Ponte, preparar_banco

BASE = "http://127.0.0.1:8765/index.html"
falhas, erros = [], []


def check(cond, msg):
    print(('ok: ' if cond else 'FALHA: ') + msg)
    if not cond:
        falhas.append(msg)


def run(modo):
    preparar_banco('e2e'); ponte = Ponte('e2e')
    doc = lambda c, i: (ponte.sql("select dados from esc_docs where colecao=%s and id=%s and not apagado", (c, i)) or [[None]])[0][0]
    fim = lambda pid: (doc('servicos', '2026-11__' + pid) or {}).get('pagos', {}).get('fim')
    auditoria_pag = lambda pid: ponte.sql("select count(*) from esc_docs where colecao='auditoria' and dados->>'texto' ilike %s", ('Pago: %' + pid_nome(pid) + '%',))[0][0]
    pid_nome = lambda pid: {'pr_m1': 'Pedro Mensal', 'pr_c1': 'rita combinado', 'pr_d1': 'joão diarista'}[pid]

    def rodar(tam, nome):
        largura, altura, movel = tam
        print('\n=== ' + nome + ' ===')
        with sync_playwright() as p:
            b = p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox'])
            ctx = b.new_context(viewport={'width': largura, 'height': altura}, is_mobile=movel, has_touch=movel)
            P = ctx.new_page()
            P.on('pageerror', lambda e: erros.append(nome + ': ' + str(e)))
            ponte.instalar(P)
            P.goto(BASE); P.wait_for_selector('#fLogin'); P.fill('#loginSenha', 'admin-local-1'); P.click('#fLogin button[type=submit]'); P.wait_for_selector('#nav a')
            P.goto(BASE + '#servprest'); P.wait_for_timeout(1000)
            P.evaluate("() => { UI.servMes = '2026-11'; UI.servPer = 'fim'; render(); }"); P.wait_for_timeout(700)

            # 1) Já pago -> confirmar -> grava valor, data e responsável; mostra confirmação
            P.evaluate("() => { const d = JSON.parse(JSON.stringify(S.servicos['2026-11__pr_m1'] || {})); d.pagos = d.pagos || {}; delete d.pagos.fim; Store.set('servicos','2026-11__pr_m1', d).catch(()=>{}); }")
            P.wait_for_timeout(500)
            P.evaluate("() => { render(); }"); P.wait_for_timeout(400)
            ja = P.locator('[data-act="servPagar"][data-pid="pr_m1"][data-lote="fim"]')
            check(ja.count() == 1 and ja.first.inner_text().strip() == 'Já pago', nome + ': botão "Já pago" aparece no lote fim')
            ja.first.click(); P.wait_for_selector('.mbg .mf button.pri'); P.locator('.mbg .mf button.pri').first.click()
            P.wait_for_selector('.toast', timeout=5000)
            x = fim('pr_m1') or {}
            check(x.get('pago') is True and x.get('valorPago') == 900 and x.get('pagoPor') == 'Administrador' and x.get('pagoEm'),
                  nome + ': baixa gravada (pago, R$ 900,00, responsável e data): %s' % (x,))
            check('Pagamento registrado' in P.locator('.toast').first.inner_text(), nome + ': mensagem de confirmação exibida')
            P.wait_for_timeout(400)
            check(P.locator('[data-act="servPagar"][data-pid="pr_m1"][data-lote="fim"]', has_text='Desfazer').count() >= 1, nome + ': cartão mostra "Desfazer" depois da baixa')

            # 2) Recarregar a página: a baixa continua
            P.reload(); P.wait_for_selector('#nav a', timeout=20000); P.goto(BASE + '#servprest'); P.wait_for_timeout(900)
            P.evaluate("() => { UI.servMes = '2026-11'; UI.servPer = 'fim'; render(); }"); P.wait_for_timeout(600)
            check(fim('pr_m1').get('pago') is True, nome + ': após atualizar a página a baixa continua registrada')

            # 3) Clique duplo em "Já pago" não grava duas vezes
            P.evaluate("() => { const d = JSON.parse(JSON.stringify(S.servicos['2026-11__pr_c1'] || {})); d.pagos = d.pagos || {}; delete d.pagos.fim; Store.set('servicos','2026-11__pr_c1', d).catch(()=>{}); }")
            P.wait_for_timeout(500); P.evaluate("() => render()"); P.wait_for_timeout(400)
            antes = auditoria_pag('pr_c1')
            btn = P.locator('[data-act="servPagar"][data-pid="pr_c1"][data-lote="fim"]').first
            btn.click(); P.wait_for_selector('.mbg .mf button.pri')
            P.locator('.mbg .mf button.pri').first.dblclick(); P.wait_for_timeout(1500)
            check(P.locator('.mbg').count() == 0, nome + ': clique duplo na confirmação fecha a janela sem abrir outra')
            check((auditoria_pag('pr_c1') - antes) == 1 and fim('pr_c1').get('pago') is True,
                  nome + ': clique duplo registra uma única baixa (lançamentos no histórico: %s)' % (auditoria_pag('pr_c1') - antes))

            # 4) Desfazer
            P.evaluate("() => render()"); P.wait_for_timeout(400)
            P.locator('[data-act="servPagar"][data-pid="pr_c1"][data-lote="fim"]', has_text='Desfazer').first.click()
            P.wait_for_selector('.mbg .mf button.pri'); P.locator('.mbg .mf button.pri').first.click(); P.wait_for_timeout(1200)
            check(not fim('pr_c1').get('pago'), nome + ': "Desfazer" tira a baixa')

            # 5) Pagar diferença: lote pago a menos -> botão aparece e quita a diferença
            ponte.sql("update esc_docs set dados = jsonb_set(dados, '{pagos,fim}', '{\"pago\": true, \"valorPago\": 800}'::jsonb) where colecao='servicos' and id='2026-11__pr_m1'")
            P.reload(); P.wait_for_selector('#nav a', timeout=20000); P.goto(BASE + '#servprest'); P.wait_for_timeout(900)
            P.evaluate("() => { UI.servMes = '2026-11'; UI.servPer = 'fim'; render(); }"); P.wait_for_timeout(600)
            dif = P.locator('[data-act="servPagarDif"][data-pid="pr_m1"][data-lote="fim"]')
            check(dif.count() == 1 and 'R$ 100,00' in dif.first.inner_text(), nome + ': botão "Pagar diferença R$ 100,00" aparece')
            dif.first.click(); P.wait_for_selector('.mbg .mf button.pri'); P.locator('.mbg .mf button.pri').first.click(); P.wait_for_timeout(1500)
            check(fim('pr_m1').get('valorPago') == 900, nome + ': diferença quitada (valor pago R$ 900,00)')

            # 6) Lançar pagamento de diarista (a janela não pode quebrar)
            P.evaluate("() => servDiaPagar('2026-11', 'pr_d1')"); P.wait_for_selector('#diaValor', timeout=5000)
            P.fill('#diaValor', '80'); P.locator('[data-act="servDiaSalvar"]').first.click(); P.wait_for_timeout(1500)
            lst = (doc('servicos', '2026-11__pr_d1') or {}).get('pagosDia') or []
            check(any(float(i.get('valor', 0)) == 80 and i.get('status') == 'pendente' for i in lst), nome + ': lançamento de diarista salvo aguardando assinatura')

            # 7) Sem permissão de gravação: aparece aviso (não some em silêncio)
            P.evaluate("() => { S.somenteLeitura = true; render(); }"); P.wait_for_timeout(300)
            P.locator('[data-act="servPagar"][data-pid="pr_c1"][data-lote="fim"]').first.click(); P.wait_for_selector('.mbg .mf button.pri')
            P.locator('.mbg .mf button.pri').first.click(); P.wait_for_timeout(500)
            check(P.locator('.toast').count() >= 1 and 'Sem conexão' in P.locator('.toast').first.inner_text() or 'somente leitura' in P.locator('body').inner_text(),
                  nome + ': falha ao gravar mostra aviso')
            P.evaluate("() => { S.somenteLeitura = false; }")

            # 8) VT: pagamento de uma pessoa e pagamento em lote da quinzena
            P.reload(); P.wait_for_selector('#nav a', timeout=20000); P.goto(BASE + '#vt'); P.wait_for_timeout(1200)
            P.evaluate("() => { UI.vtMes = '2026-11'; render(); }"); P.wait_for_timeout(700)
            P.locator('[data-act="vtPag"]').first.click(); P.wait_for_selector('.mbg', timeout=8000)
            P.select_option('#pgQ', 'q1')
            P.fill('#pgV', '50'); P.locator('.mbg .mf button.pri').first.click(); P.wait_for_timeout(1500)
            vtp = (ponte.sql("select dados->'pagamentos'->'f1'->'q1' from esc_docs where colecao='vt' and id='2026-11'") or [[None]])[0][0] or {}
            check(vtp.get('valor') == 50 and vtp.get('pagoPor') == 'Administrador', nome + ': VT registra pagamento com valor e responsável')
            P.evaluate("() => vtPagarTodos('q1')"); P.wait_for_selector('.mbg .mf button.pri', timeout=5000)
            P.locator('.mbg .mf button.pri').first.click(); P.wait_for_timeout(1200)
            vt2 = (ponte.sql("select dados->'pagamentos'->'f1'->'q1' from esc_docs where colecao='vt' and id='2026-11'") or [[None]])[0][0] or {}
            check(vt2.get('valor') == 86 and vt2.get('pagoPor') == 'Administrador', nome + ': "Marcar como paga" do VT grava o valor total da quinzena')

            # 9) Largura da tela: sem rolagem lateral
            over = P.evaluate('document.documentElement.scrollWidth - document.documentElement.clientWidth')
            check(over <= 2, nome + ': tela de Serviços cabe na largura (%s)' % over)
            b.close()

    rodar({'computador': (1280, 800, False), 'iPhone': (390, 844, True)}[modo], modo)
    check(not erros, 'sem erros de página: %s' % erros[:3])
    print('\nFALHAS: %d' % len(falhas))
    return 1 if falhas else 0


if __name__ == '__main__':
    import subprocess
    if len(sys.argv) > 1:
        sys.exit(run(sys.argv[1]))
    # cada tamanho de tela começa com o banco de teste limpo
    codigos = [subprocess.call([sys.executable, __file__, m]) for m in ('computador', 'iPhone')]
    print('\nRESULTADO GERAL:', 'APROVADO' if not any(codigos) else 'COM FALHAS')
    sys.exit(1 if any(codigos) else 0)
