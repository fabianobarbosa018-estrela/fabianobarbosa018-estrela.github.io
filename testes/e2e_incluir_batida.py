# Batida esquecida incluída pelo administrador (banco LOCAL de teste; função ponto_incluir_batida).
# Confere: a batida entra com origem 'admin', motivo e auditoria; batidas existentes não mudam;
# recusa motivo vazio, rótulo antigo, dia futuro e mês fechado. Requer o banco local (preparar.sh e2e).
import os, sys
from datetime import timedelta
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from ponte_local import Ponte, preparar_banco

falhas = []


def check(ok, msg):
    print(('ok:   ' if ok else 'FALHA: ') + msg)
    if not ok:
        falhas.append(msg)


preparar_banco('e2e')
p = Ponte('e2e')
st, r = p.chamar('esc_login_admin', {'p_senha': 'admin-local-1'})
tok = r['token']
fid = p.sql("select id from esc_docs where colecao='funcionarios' and not apagado and dados->>'ativo'='true' order by id limit 1")[0][0]
hoje = p.sql("select (now() at time zone 'America/Recife')::date")[0][0]
ontem = hoje - timedelta(days=1)

# uma batida já existente (de funcionário) para conferir que não muda
p.sql("insert into esc_ponto_marcacoes (funcionario_id, tipo, rotulo, registrado_em, dia, origem) values (%s, 'entrada', 'entrada', (%s + time '07:00') at time zone 'America/Recife', %s, 'batida')", (fid, ontem, ontem))
antes = p.sql("select id, rotulo, tipo, registrado_em, origem from esc_ponto_marcacoes where funcionario_id=%s order by id", (fid,))

base = {'p_token': tok, 'p_funcionario': fid}
st, r = p.chamar('ponto_incluir_batida', dict(base, p_dia=str(ontem), p_hora='17:02', p_rotulo='expediente_saida', p_motivo='Esqueceu de bater a saída'))
check(st == 200 and r and r.get('ok') is True, 'inclusão de saída de dia passado é aceita')
novas = p.sql("select rotulo, tipo, origem, to_char(registrado_em at time zone 'America/Recife','HH24:MI'), dia from esc_ponto_marcacoes where funcionario_id=%s and origem='admin'", (fid,))
check(len(novas) == 1 and novas[0][:3] == ('expediente_saida', 'saida', 'admin') and novas[0][3] == '17:02' and str(novas[0][4]) == str(ontem),
      'marcação incluída: saída, origem admin, 17:02, no dia certo')
aud = p.sql("select count(*) from esc_ponto_auditoria where acao='batida_incluida' and alvo=%s and detalhe->>'motivo'='Esqueceu de bater a saída'", (fid,))[0][0]
check(aud == 1, 'inclusão fica na auditoria com o motivo')
depois = p.sql("select id, rotulo, tipo, registrado_em, origem from esc_ponto_marcacoes where funcionario_id=%s and origem<>'admin' order by id", (fid,))
check(depois == [x for x in antes], 'batidas que já existiam não mudaram')

st, r = p.chamar('ponto_incluir_batida', dict(base, p_dia=str(ontem), p_hora='08:00', p_rotulo='entrada', p_motivo='   '))
check(r and r.get('erro') == 'MOTIVO_OBRIGATORIO', 'motivo em branco é recusado')
st, r = p.chamar('ponto_incluir_batida', dict(base, p_dia=str(ontem), p_hora='12:00', p_rotulo='cafe_saida', p_motivo='teste'))
check(r and r.get('erro') == 'ROTULO_INVALIDO', 'rótulo antigo (café) não pode ser incluído')
st, r = p.chamar('ponto_incluir_batida', dict(base, p_dia=str(hoje + timedelta(days=1)), p_hora='08:00', p_rotulo='entrada', p_motivo='teste'))
check(r and r.get('erro') == 'DATA_FUTURA', 'dia futuro é recusado')
p.sql("insert into esc_ponto_fechamentos (mes, fechado, fechado_em, fechado_por) values (%s, true, now(), 'teste') on conflict (mes) do update set fechado = true", (ontem.strftime('%Y-%m'),))
st, r = p.chamar('ponto_incluir_batida', dict(base, p_dia=str(ontem), p_hora='08:00', p_rotulo='entrada', p_motivo='teste'))
check(r and r.get('erro') == 'MES_FECHADO', 'mês fechado é recusado')
p.sql("delete from esc_ponto_fechamentos where mes=%s", (ontem.strftime('%Y-%m'),))

print('FALHAS:', len(falhas))
sys.exit(1 if falhas else 0)
