# Relatório de pagamentos: só o que foi efetivamente pago, na competência do lançamento.
# Saldo de novembro pago em 04/12 fica em novembro; dezembro não recebe nada de novembro.
# Desfazer tira do relatório; pagar põe. Sem botões de baixa. Encerramento bloqueia (servidor e tela).
# Banco LOCAL de teste. Computador (1280px) e iPhone (390px), cada um com banco limpo, em subprocessos.
import os, sys, subprocess
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from playwright.sync_api import sync_playwright
from ponte_local import Ponte, preparar_banco

BASE = "http://127.0.0.1:8765/index.html"
falhas, erros = [], []


def check(cond, msg):
    print(('ok: ' if cond else 'FALHA: ') + msg, flush=True)
    if not cond:
        falhas.append(msg)


def seed(ponte):
    ponte.sql("""insert into esc_docs(colecao,id,dados) values
      ('prestadores','pr_zeta','{"nome":"zeta teste","ativo":true,"ordem":30,"valor":1000,"funcao":"Campo","modalidade":"mensal"}'),
      ('prestadores','pr_alfa','{"nome":"Alfa Teste","ativo":true,"ordem":31,"valor":1621,"funcao":"Cozinha","modalidade":"mensal"}'),
      ('servicos','2026-11__pr_zeta','{"mes":"2026-11","pid":"pr_zeta","dias":{},"pagos":{"15":{"pago":true,"valorPago":400,"pagoEm":"2026-11-20"},"fim":{"pago":false}},"adiant":[],"extras":[],"descontos":[]}'),
      ('servicos','2026-11__pr_alfa','{"mes":"2026-11","pid":"pr_alfa","dias":{},"pagos":{"15":{"pago":true,"valorPago":1621,"pagoEm":"2026-11-20"},"fim":{"pago":true,"valorPago":972.6,"pagoEm":"2026-12-05"}},"adiant":[],"extras":[],"descontos":[]}'),
      ('servicos','2026-12__pr_zeta','{"mes":"2026-12","pid":"pr_zeta","dias":{},"pagos":{"15":{"pago":true,"valorPago":700,"pagoEm":"2026-12-04"},"fim":{"pago":false}},"adiant":[],"extras":[],"descontos":[]}'),
      ('servicos','2026-12__pr_alfa','{"mes":"2026-12","pid":"pr_alfa","dias":{},"pagos":{"15":{"pago":true,"valorPago":1621,"pagoEm":"2026-12-04"},"fim":{"pago":false}},"adiant":[],"extras":[],"descontos":[]}')
    """)


def rodar(modo):
    preparar_banco('e2e'); ponte = Ponte('e2e'); seed(ponte)
    tam = {'computador': (1280, 800, False), 'iPhone': (390, 844, True)}[modo]
    print('\n=== ' + modo + ' ===', flush=True)
    with sync_playwright() as p:
        b = p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox'])
        P = b.new_context(viewport={'width': tam[0], 'height': tam[1]}, is_mobile=tam[2], has_touch=tam[2]).new_page()
        P.on('pageerror', lambda e: erros.append(modo + ': ' + str(e)))
        ponte.instalar(P)
        P.goto(BASE); P.wait_for_selector('#fLogin'); P.fill('#loginSenha', 'admin-local-1'); P.click('#fLogin button[type=submit]'); P.wait_for_selector('#nav a')
        P.goto(BASE + '#relatorios'); P.wait_for_timeout(900)
        P.evaluate("() => { UI.mdl = {rel: {mes: '2026-11', cat: 'todas'}}; render(); }"); P.wait_for_timeout(500)

        # 1) Tela: só totais pagos + detalhamento; sem botões de baixa nem previsões
        check(P.locator('.rl-kpis').first.locator('.rl-kpi').count() == 5, modo + ': painel com 4 totais pagos')
        check(P.locator('[data-act="mdlVtQ"], [data-act="mdlVtPag"]').count() == 0, modo + ': sem botões de baixa na aba Relatórios')
        check(P.locator('[data-act="mdlVisao"]').count() == 0 and 'Pendências' not in P.locator('.rl').inner_text(), modo + ': sem pendências/previsões na aba Relatórios')

        # 2) Competência: novembro = pagamentos de novembro + saldo de novembro pago em 04/12 (dentro de novembro)
        z_nov = P.evaluate("() => relTeste.dados('2026-11', {}).todos.filter(r => r.pid === 'p:pr_zeta').map(r => [r.valor, r.data])")
        check(sorted(z_nov) == sorted([[400, '2026-11-20'], [600, '2026-12-04']]),
              modo + ': novembro da Zeta = 400 (20/11) + 600 de saldo pago em 04/12 %s' % z_nov)
        # 3) Dezembro não recebe o saldo de novembro
        z_dez = P.evaluate("() => relTeste.dados('2026-12', {}).todos.filter(r => r.pid === 'p:pr_zeta').map(r => [r.valor, r.data])")
        check(z_dez == [[100, '2026-12-04']] or (len(z_dez) == 1 and abs(z_dez[0][0] - 100) < 0.01),
              modo + ': dezembro da Zeta = só 100 de dezembro (sem os 600 de novembro) %s' % z_dez)
        alfa_nov = P.evaluate("() => relTeste.dados('2026-11', {}).todos.filter(r => r.pid === 'p:pr_alfa').map(r => r.valor).reduce((a, b) => a + b, 0)")
        check(abs(alfa_nov - 2593.6) < 0.01, modo + ': Alfa em novembro = 1.621 + 972,60 pagos (inclui o do dia 05 de dezembro) %s' % alfa_nov)

        # 4) Não paga = não aparece. Desfazer tira; pagar põe (a tela recalcula)
        P.evaluate("() => { S.servicos['2026-11__pr_zeta'].pagos['15'].pago = false; Object.keys(_servMemo).forEach(k => delete _servMemo[k]); render(); }"); P.wait_for_timeout(400)
        t_desf = P.evaluate("() => relTeste.dados('2026-11', {}).todos.filter(r => r.pid === 'p:pr_zeta').map(r => r.valor)")
        # o saldo de novembro fica maior e os 700 pagos em dezembro passam a quitar novembro; os 400 saem
        check(t_desf == [700], modo + ': ao desfazer o pagamento de 20/11, os 400 saem do relatório de novembro %s' % t_desf)
        P.evaluate("() => { S.servicos['2026-11__pr_zeta'].pagos['15'].pago = true; Object.keys(_servMemo).forEach(k => delete _servMemo[k]); render(); }"); P.wait_for_timeout(300)

        # 5) Mês sem pagamento: relatório zerado
        check(P.evaluate("() => relTeste.dados('2026-10', {}).todos.length") == 0, modo + ': mês sem pagamento fica zerado (outubro não existe no sistema)')

        # 6) Encerramento: bloqueia alterações no servidor e mantém o histórico
        P.evaluate("() => { UI.mdl = {rel: {mes: '2026-11', cat: 'todas'}}; render(); }"); P.wait_for_timeout(400)
        P.locator('[data-act="mdlEncerrar"]').first.click(); P.wait_for_selector('.mbg .mf button.pri')
        P.locator('.mbg .mf button.pri').first.click(); P.wait_for_timeout(1200)
        print('   aviso após encerrar:', P.locator('.toast').all_inner_texts(), P.locator('.mbg').all_inner_texts()[:1], flush=True)
        st = ponte.sql("select dados->>'status', jsonb_array_length(dados->'snapshot') from esc_docs where colecao='competencias' and id='2026-11'")
        check(bool(st) and st[0][0] == 'encerrado', modo + ': novembro encerrado %s' % (st,))
        rec = P.evaluate("async () => { try { await Nuvem.rpc('esc_salvar', {p_colecao: 'servicos', p_id: '2026-11__pr_zeta', p_dados: {mes: '2026-11', pid: 'pr_zeta', dias: {}, pagos: {}, adiant: [], extras: [], descontos: []}}); return 'gravou'; } catch (e) { return String(e.message || e); } }")
        check('MES_ENCERRADO' in rec, modo + ': servidor recusa alteração em serviço de mês encerrado')
        P.locator('[data-act="mdlReabrir"]').first.click(); P.wait_for_selector('.mbg .mf button.danger')
        P.locator('.mbg .mf button.danger').first.click(); P.wait_for_timeout(1500)
        st2 = ponte.sql("select dados->>'status', jsonb_array_length(dados->'historico') from esc_docs where colecao='competencias' and id='2026-11'")
        check(st2 and st2[0][0] == 'aberto' and st2[0][1] == 1, modo + ': administrador reabre e o histórico permanece %s' % (st2,))

        # 7) PDFs (resumido e detalhado) gerados com a mesma regra
        for m in ['resumido', 'detalhado']:
            r = P.evaluate("""async (m) => { try { await carregarScript('libs/jspdf.umd.min.js'); await carregarScript('libs/jspdf.plugin.autotable.min.js');
                const doc = await relTeste.gerarPDF('2026-11', m); return {ok: true, pags: doc.internal.getNumberOfPages()}; }
                catch (e) { return {ok: false, erro: String(e)}; } }""", m)
            check(r.get('ok') and r.get('pags', 0) >= 1, modo + ': PDF %s gerado %s' % (m, r))

        # 8) Sem rolagem lateral
        largura = P.evaluate("() => document.documentElement.scrollWidth - window.innerWidth")
        check(largura <= 1, modo + ': sem rolagem horizontal (excesso %spx)' % largura)
        b.close()


if len(sys.argv) > 1:
    rodar(sys.argv[1])
    print('\nFALHAS_FINAIS', len(falhas), 'ERROS_FINAIS', len(erros), flush=True)
    sys.exit(1 if falhas or erros else 0)
rc = 0
for modo in ['computador', 'iPhone']:
    rc |= subprocess.run([sys.executable, __file__, modo]).returncode
sys.exit(rc)
