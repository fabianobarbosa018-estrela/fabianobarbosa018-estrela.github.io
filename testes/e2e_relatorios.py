# Relatórios: totais iguais às abas de serviços, agrupamento por pessoa em ordem alfabética,
# filtros (pessoa, situação), subtotais batendo com o total geral, PDF resumido e detalhado gerados,
# sem rolagem lateral. Banco LOCAL de teste. Roda no computador (1280px) e no iPhone (390px), cada um com banco limpo.
import os, sys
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
    ponte.sql("""insert into esc_docs(colecao,id,dados) values
      ('prestadores','pr_zeta','{"nome":"zeta teste","ativo":true,"ordem":30,"valor":1000,"funcao":"Campo","modalidade":"mensal"}'),
      ('prestadores','pr_alfa','{"nome":"Alfa Teste","ativo":true,"ordem":31,"valor":1621,"funcao":"Cozinha","modalidade":"mensal"}'),
      ('servicos','2026-11__pr_zeta','{"mes":"2026-11","pid":"pr_zeta","dias":{},"pagos":{"15":{"pago":true,"valorPago":400},"fim":{"pago":false}},"adiant":[],"extras":[],"descontos":[]}'),
      ('servicos','2026-11__pr_alfa','{"mes":"2026-11","pid":"pr_alfa","dias":{},"pagos":{"15":{"pago":true,"valorPago":1621},"fim":{"pago":true,"valorPago":972.6}},"adiant":[],"extras":[],"descontos":[]}'),
      ('servicos','2026-12__pr_zeta','{"mes":"2026-12","pid":"pr_zeta","dias":{},"pagos":{"15":{"pago":true,"valorPago":700},"fim":{"pago":false}},"adiant":[],"extras":[],"descontos":[]}'),
      ('servicos','2026-12__pr_alfa','{"mes":"2026-12","pid":"pr_alfa","dias":{},"pagos":{"15":{"pago":true,"valorPago":1621},"fim":{"pago":false}},"adiant":[],"extras":[],"descontos":[]}')
    """)


def rodar(modo):
    preparar_banco('e2e'); ponte = Ponte('e2e'); seed(ponte)
    tam = {'computador': (1280, 800, False), 'iPhone': (390, 844, True)}[modo]
    print('\n=== ' + modo + ' ===')
    with sync_playwright() as p:
        b = p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox'])
        P = b.new_context(viewport={'width': tam[0], 'height': tam[1]}, is_mobile=tam[2], has_touch=tam[2]).new_page()
        P.on('pageerror', lambda e: erros.append(modo + ': ' + str(e)))
        ponte.instalar(P)
        P.goto(BASE); P.wait_for_selector('#fLogin'); P.fill('#loginSenha', 'admin-local-1'); P.click('#fLogin button[type=submit]'); P.wait_for_selector('#nav a')
        P.goto(BASE + '#relatorios'); P.wait_for_timeout(900)
        P.evaluate("() => { UI.mdl = {rel: {mes: '2026-11', cat: 'geral', pessoa: '', setor: '', periodo: 'mes', situacao: 'todas'}}; render(); }")
        P.wait_for_timeout(500)

        # 1) Tela e totais: mesmos números das abas (servCalc)
        check(P.locator('.rl-kpis').first.locator('.rl-kpi').count() == 4, modo + ': painel com 4 totais (previsto, pago, pendente, pago a maior)')
        esperado = P.evaluate("""() => { let prev=0, pago=0, pend=0, maior=0;
            servPrestadores().forEach(p => { const c = servCalc('2026-11', p.id); prev += c.liquido; pago += c.pago; pend += c.pendente; maior += c.aMaior; });
            // VT: cada quinzena entra separada, como no relatório (pendente e pago a maior por quinzena)
            vtModelo('2026-11').linhas.forEach(l => ['q1','q2'].forEach(q => { const v = l[q].valor || 0, pg = l.pago[q] || 0;
                prev += v; pago += pg; pend += Math.max(0, v - pg); maior += Math.max(0, pg - v); }));
            return [prev, pago, pend, maior].map(v => Math.round(v*100)/100); }""")
        g = P.evaluate("() => { const d = relTeste.dados('2026-11', {}); return [d.geral.previsto, d.geral.pago, d.geral.pendente, d.geral.maior]; }")
        check(all(abs(a - b) < 0.01 for a, b in zip(esperado, g)), modo + ': totais do relatório = totais das abas')
        check(abs(g[3] - 972.6) < 0.01, modo + ': pago a maior R$ 972,60 separado do pendente')

        # 2) Agrupamento: pessoas em ordem alfabética (sem diferenciar maiúsculas), cada uma com subtotal
        nomes = P.evaluate("() => relTeste.dados('2026-11', {}).grupos.filter(g => g.cat === 'servicos')[0].pessoas.map(p => p.nome)")
        check(nomes == sorted(nomes, key=lambda s: s.lower()) and len(nomes) >= 2, modo + ': nomes em ordem alfabética %s' % nomes)
        check(P.locator('.rl-tot', has_text='Subtotal Serviços prestados').count() == 1, modo + ': subtotal da categoria aparece')
        check(P.locator('.rl-geral').count() == 1 and P.locator('.rl-ok', has_text='Subtotais conferidos').count() == 1, modo + ': total geral com conferência ok')

        # 3) Conferência: subtotais batem com o total geral (sem erros)
        check(P.evaluate("() => relTeste.dados('2026-11', {}).erros.length") == 0, modo + ': subtotais batem com o total geral')

        # 4) Filtros: pessoa e situação
        f_alfa = P.evaluate("() => { const d = relTeste.dados('2026-11', {pessoa: 'p:pr_alfa'}); return d.escopo.map(r => r.pid); }")
        check(f_alfa and set(f_alfa) == {'p:pr_alfa'}, modo + ': filtro por pessoa mostra só a pessoa escolhida')
        maiores = P.evaluate("() => relTeste.dados('2026-11', {situacao: 'maior'}).escopo.map(r => r.pid)")
        check(set(maiores) == {'p:pr_alfa'}, modo + ': filtro "Pago a maior" mostra só quem pagou a mais')
        pend = P.evaluate("() => relTeste.dados('2026-11', {situacao: 'pendente'}).escopo.map(r => r.pid)")
        check('p:pr_zeta' in pend, modo + ': filtro "Com saldo pendente" inclui quem deve')
        q1 = P.evaluate("() => relTeste.dados('2026-11', {periodo: '15'}).escopo.length")
        check(q1 >= 1, modo + ': período 1ª quinzena traz os lotes do dia 15')

        # 5) Trocar de categoria e filtrar pela tela
        P.locator('.rl-tab', has_text='Diaristas').click(); P.wait_for_timeout(400)
        check(P.locator('.rl-tab.on', has_text='Diaristas').count() == 1, modo + ': aba Diaristas selecionada')
        P.locator('.rl-tab', has_text='Relatório geral').click(); P.wait_for_timeout(400)

        # 6) PDFs gerados (resumido e detalhado) sem erro
        for m in ['resumido', 'detalhado']:
            r = P.evaluate("""async (m) => { try { await carregarScript('libs/jspdf.umd.min.js'); await carregarScript('libs/jspdf.plugin.autotable.min.js');
                const doc = await relTeste.gerarPDF('2026-11', m); return {ok: true, pags: doc.internal.getNumberOfPages()}; }
                catch (e) { return {ok: false, erro: String(e)}; } }""", m)
            check(r.get('ok') and r.get('pags', 0) >= 1, modo + ': PDF %s gerado (%s página(s))' % (m, r.get('pags')))

        # 6b) Botões de pagamento de VT (quinzenas) aparecem para o administrador
        check(P.locator('[data-act="mdlVtQ"]').count() == 2, modo + ': botões "Marcar 1ª/2ª quinzena como paga" aparecem no relatório')

        # 6c) Virada do mês: a competência não mistura meses
        #  Zeta: nov deve 600 (fim não pago). Em dez paga 700 na 1ª quinzena: 600 são de novembro, 100 são de dezembro.
        z_dez = P.evaluate("() => { const d = relTeste.dados('2026-12', {pessoa: 'p:pr_zeta'}); return d.escopo.map(r => [r.previsto, r.pago, r.pendente, r.maior]); }")
        check(z_dez and abs(z_dez[0][0] - 1000) < 0.01 and abs(z_dez[0][1] - 100) < 0.01 and abs(z_dez[0][2] - 900) < 0.01,
              modo + ': dezembro mostra só a competência de dezembro (previsto 1.000, pago 100, pendente 900) %s' % z_dez)
        z_nov = P.evaluate("() => { const d = relTeste.dados('2026-11', {pessoa: 'p:pr_zeta'}); return d.escopo.map(r => [r.previsto, r.pago, r.pendente]); }")
        check(z_nov and abs(z_nov[0][0] - 1000) < 0.01 and abs(z_nov[0][2] - 600) < 0.01,
              modo + ': novembro continua com o próprio pendente de 600, sem mudar com o pagamento de dezembro %s' % z_nov)
        pdez = P.evaluate("() => relTeste.pendencias('2026-12')")
        quit = [r for r in pdez['rows'] if r['nome'] in ('Zeta Teste', 'Alfa Teste')]
        check(not quit, modo + ': pendência de novembro quitada em dezembro não aparece nas pendências de dezembro')
        zs = P.evaluate("() => { const x = relTeste.dados('2026-12', {}); return x.todas.filter(r => r.pid === 'p:pr_zeta').length; }")
        check(zs == 1, modo + ': nenhum lançamento duplicado na virada (zeta aparece uma vez em dezembro)')

        # 7) Sem rolagem lateral no corpo da página
        largura = P.evaluate("() => document.documentElement.scrollWidth - window.innerWidth")
        check(largura <= 1, modo + ': sem rolagem horizontal (excesso %spx)' % largura)
        b.close()


if len(sys.argv) > 1:
    rodar(sys.argv[1])
    print('\nFALHAS_FINAIS', len(falhas), 'ERROS_FINAIS', len(erros))
    sys.exit(1 if falhas or erros else 0)
import subprocess
rc = 0
for modo in ['computador', 'iPhone']:
    rc |= subprocess.run([sys.executable, __file__, modo]).returncode
falhas, erros = [], []
sys.exit(rc)

