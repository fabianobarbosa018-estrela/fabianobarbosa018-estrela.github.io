# Saldos e pagamentos: valor proporcional (início no meio do mês), pagamento do fim quitando o saldo real,
# aviso antes de pagar acima do devido, "pago a maior" separado do pendente, e nenhum excesso escondendo falta.
# Banco LOCAL de teste. Roda no computador (1280px) e no iPhone (390px), cada um com banco limpo.
import os, re, sys, subprocess
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from playwright.sync_api import sync_playwright
from ponte_local import Ponte, preparar_banco

BASE = "http://127.0.0.1:8765/index.html"
falhas, erros = [], []


def check(cond, msg):
    print(('ok: ' if cond else 'FALHA: ') + msg)
    if not cond:
        falhas.append(msg)


def seed(ponte):
    # Prop (início dia 3 = 28 dias): 1621 × 28/30 = 1512,93. Dia 15 pago em 648,40.
    ponte.sql("""insert into esc_docs(colecao,id,dados) values
      ('prestadores','pr_prop', '{"nome":"Prop Teste","ativo":true,"ordem":20,"valor":1621,"funcao":"Campo","modalidade":"mensal"}'),
      ('prestadores','pr_over','{"nome":"Over Teste","ativo":true,"ordem":21,"valor":1621,"funcao":"Campo","modalidade":"mensal"}'),
      ('prestadores','pr_ok',  '{"nome":"Ok Teste","ativo":true,"ordem":22,"valor":1000,"funcao":"Campo","modalidade":"mensal"}'),
      ('servicos','2026-11__pr_prop','{"mes":"2026-11","pid":"pr_prop","dias":{},"valor":1621,"inicioDia":3,"pagos":{"15":{"pct":44.44,"pago":true,"pagoEm":"2026-11-20","valorPago":648.4},"fim":{"pct":55.56}},"adiant":[],"extras":[],"descontos":[]}'),
      ('servicos','2026-11__pr_over','{"mes":"2026-11","pid":"pr_over","dias":{},"pagos":{"15":{"pago":true,"valorPago":1621},"fim":{"pago":true,"valorPago":972.6}},"adiant":[],"extras":[],"descontos":[]}'),
      ('servicos','2026-11__pr_ok','{"mes":"2026-11","pid":"pr_ok","dias":{},"pagos":{"fim":{"pago":true,"valorPago":700}},"adiant":[],"extras":[],"descontos":[]}')
    """)


def rodar(modo):
    preparar_banco('e2e'); ponte = Ponte('e2e'); seed(ponte)
    fim = lambda pid: (ponte.sql("select dados->'pagos'->'fim' from esc_docs where colecao='servicos' and id=%s", ('2026-11__' + pid,)) or [[None]])[0][0]
    tam = {'computador': (1280, 800, False), 'iPhone': (390, 844, True)}[modo]
    print('\n=== ' + modo + ' ===')
    with sync_playwright() as p:
        b = p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox'])
        P = b.new_context(viewport={'width': tam[0], 'height': tam[1]}, is_mobile=tam[2], has_touch=tam[2]).new_page()
        P.on('pageerror', lambda e: erros.append(modo + ': ' + str(e)))
        ponte.instalar(P)
        P.goto(BASE); P.wait_for_selector('#fLogin'); P.fill('#loginSenha', 'admin-local-1'); P.click('#fLogin button[type=submit]'); P.wait_for_selector('#nav a')
        P.goto(BASE + '#servprest'); P.wait_for_timeout(1000)
        P.evaluate("() => { UI.servMes = '2026-11'; UI.servPer = 'fim'; render(); }"); P.wait_for_timeout(700)
        calc = lambda pid: P.evaluate("(pid) => { const c = servCalc('2026-11', pid); return {liq: c.liquido, pago: c.pago, saldo: c.saldo, pend: c.pendente, maior: c.aMaior, sit: c.situacao}; }", pid)

        # 1) Valor proporcional: 28 dias, saldo real restante após o dia 15
        c = calc('pr_prop')
        check(abs(c['liq'] - 1512.93) < 0.01, modo + ': proporcional de 28 dias = R$ 1.512,93 (sistema: %s)' % c['liq'])
        check(abs(c['saldo'] - 864.53) < 0.01 and c['sit'] == 'pendente', modo + ': saldo real restante = R$ 864,53 (sistema: %s)' % c['saldo'])

        # 2) "Já pago" no fim quita o saldo real restante, incluindo a diferença do dia 15
        card = P.locator('[data-act="servPagar"][data-pid="pr_prop"][data-lote="fim"]')
        check(card.count() == 1, modo + ': botão "Já pago" do fim do proporcional aparece')
        card.first.click(); P.wait_for_selector('.mbg .mf button.pri')
        corpo = P.locator('.mbg .mbd').inner_text()
        check('864,53' in corpo and '23,95' in corpo, modo + ': confirmação mostra R$ 864,53 e a diferença de R$ 23,95 do dia 15')
        P.locator('.mbg .mf button.pri').first.click(); P.wait_for_timeout(1500)
        c = calc('pr_prop')
        check(abs(c['pago'] - 1512.93) < 0.01 and abs(c['saldo']) < 0.01 and c['sit'] == 'pago', modo + ': após pagar, saldo zerado e situação "Pago"')
        check(abs(float(fim('pr_prop').get('valorPago', 0)) - 864.53) < 0.01, modo + ': baixa do fim gravou R$ 864,53')

        # 3) Pago a maior: aparece separado, não como saldo pendente
        c = calc('pr_over')
        check(abs(c['maior'] - 972.6) < 0.01 and c['sit'] == 'pago_a_maior' and c['pend'] == 0, modo + ': pago a maior R$ 972,60 (sistema: %s)' % c['maior'])
        P.evaluate("() => { UI.servMes = '2026-11'; UI.servPer = 'fim'; render(); }"); P.wait_for_timeout(600)
        kpis = P.locator('.svc-kpi').all_inner_texts()
        maior_kpi = [t for t in kpis if 'Pago a maior' in t]
        check(bool(maior_kpi) and '972,60' in maior_kpi[0], modo + ': painel mostra "Pago a maior R$ 972,60"')
        check(P.locator('.svc-card', has_text='Over Teste').locator('text=Pago a maior').count() >= 1, modo + ': cartão do prestador mostra "Pago a maior"')

        # 4) Pendente e pago a maior não se abatem entre prestadores
        pend_kpi = [t for t in kpis if 'Saldo pendente' in t][0]
        esperado = P.evaluate("() => { let s = 0; servPrestadoresGrupo().forEach(p => { s += servCalc('2026-11', p.id).pendente; }); return s; }")
        valor_tela = float(re.search(r'R\$ ([\d\.]+,\d\d)', pend_kpi).group(1).replace('.', '').replace(',', '.'))
        check(abs(valor_tela - esperado) < 0.02, modo + ': saldo pendente do painel = soma dos pendentes (%.2f), sem abater o pago a maior' % esperado)

        # 5) Aviso antes de pagar acima do devido (Ok: fim já pago em 700; dia 15 de 400 passaria do devido)
        P.evaluate("() => { UI.servPer = '15'; render(); }"); P.wait_for_timeout(600)
        P.locator('[data-act="servPagar"][data-pid="pr_ok"][data-lote="15"]').first.click(); P.wait_for_selector('.mbg .mf button.pri')
        P.locator('.mbg .mf button.pri').first.click(); P.wait_for_timeout(800)
        check(P.locator('.mbg', has_text='Pagamento acima do saldo devido').count() == 1, modo + ': aviso aparece antes de confirmar pagamento acima do devido')
        P.locator('.mbg .mf button').first.click(); P.wait_for_timeout(600)
        dia15 = (ponte.sql("select dados->'pagos'->'15' from esc_docs where colecao='servicos' and id='2026-11__pr_ok'") or [[None]])[0][0]
        check(not (dia15 and dia15.get('pago')), modo + ': cancelar o aviso não grava nada')
        P.locator('[data-act="servPagar"][data-pid="pr_ok"][data-lote="15"]').first.click(); P.wait_for_selector('.mbg .mf button.pri')
        P.locator('.mbg .mf button.pri').first.click(); P.wait_for_selector('.mbg .mf button.danger', timeout=5000)
        P.locator('.mbg .mf button.danger').first.click(); P.wait_for_timeout(1200)
        dia15 = (ponte.sql("select dados->'pagos'->'15' from esc_docs where colecao='servicos' and id='2026-11__pr_ok'") or [[None]])[0][0]
        check(dia15 and dia15.get('pago') is True, modo + ': confirmar mesmo assim grava o pagamento')

        over = P.evaluate('document.documentElement.scrollWidth - document.documentElement.clientWidth')
        check(over <= 2, modo + ': tela cabe na largura (%s)' % over)
        b.close()


if __name__ == '__main__':
    if len(sys.argv) > 1:
        rodar(sys.argv[1])
        print('\nFALHAS: %d' % len(falhas))
        if erros: print('erros de página:', erros[:3])
        sys.exit(1 if falhas or erros else 0)
    codigos = [subprocess.call([sys.executable, __file__, m]) for m in ('computador', 'iPhone')]
    print('\nRESULTADO GERAL:', 'APROVADO' if not any(codigos) else 'COM FALHAS')
    sys.exit(1 if any(codigos) else 0)
