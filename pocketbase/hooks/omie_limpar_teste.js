// F2 — rota de manutenção: apagar registros criados por teste/e2e.
//
// POR QUE EXISTE: as collections de negócio têm `deleteRule = null` (só
// superuser apaga) — e isso é CERTO: ninguém deve apagar despesa ou nota pela
// API do dia a dia. Mas o e2e precisa limpar o que ele mesmo criou, senão o
// dado de demonstração fica contaminado e o teste seguinte falha por sujeira
// do anterior.
//
// Quem pode: SOMENTE admin. Operador não apaga (é quem lança), leitor nem vê.
// O que pode: apenas registros marcados como de teste, por prefixo conhecido.
// Isto NÃO é um "delete genérico" — é uma faxina de ambiente, com escopo.
routerAdd(
  'POST',
  '/backend/v1/omie/limpar-teste',
  (e) => {
    const auth = e.auth
    const role = auth ? auth.getString('role') : ''
    if (role !== 'admin') {
      if (auth) $app.logger().warn('omie: limpeza negada', 'ator', auth.id, 'papel', role)
      return e.forbiddenError('Apenas administradores podem limpar dados de teste.')
    }

    const apagados = { pedidos: 0, notas: 0, despesas: 0, vinculos: 0, execucoes: 0 }
    const erros = []

    // prefixos/faixas reservados para teste (não colidem com dado real)
    const COD_PEDIDO_TESTE = 990000 // faixa 990000..990999
    const NID_NF_TESTE = 990000
    const OMIE_DESP_TESTE = 9910000

    const apagar = (colecao, filtro, params, contador) => {
      let lista = []
      try {
        lista = $app.findRecordsByFilter(colecao, filtro, '', 500, 0, params || {})
      } catch (_) {
        return
      }
      for (let i = 0; i < lista.length; i++) {
        try {
          $app.delete(lista[i])
          apagados[contador]++
        } catch (err) {
          erros.push(colecao + ': ' + String(err).slice(0, 100))
        }
      }
    }

    // vínculos primeiro (dependem de despesa e nota)
    const despesasTeste = $app.findRecordsByFilter(
      'despesas',
      'codigo_lancamento_omie >= {:a} && codigo_lancamento_omie <= {:b}',
      '',
      500,
      0,
      { a: OMIE_DESP_TESTE, b: OMIE_DESP_TESTE + 999 },
    )
    for (let i = 0; i < despesasTeste.length; i++) {
      const d = despesasTeste[i]
      apagar('despesa_notas', 'despesa_id = {:d}', { d: d.id }, 'vinculos')
    }

    apagar(
      'despesas',
      'codigo_lancamento_omie >= {:a} && codigo_lancamento_omie <= {:b}',
      { a: OMIE_DESP_TESTE, b: OMIE_DESP_TESTE + 999 },
      'despesas',
    )
    apagar(
      'notas_fiscais',
      'n_id_nf >= {:a} && n_id_nf <= {:b}',
      { a: NID_NF_TESTE, b: NID_NF_TESTE + 999 },
      'notas',
    )
    apagar(
      'pedidos',
      'codigo_pedido >= {:a} && codigo_pedido <= {:b}',
      { a: COD_PEDIDO_TESTE, b: COD_PEDIDO_TESTE + 999 },
      'pedidos',
    )

    return e.json(200, { apagados: apagados, erros: erros })
  },
  $apis.requireAuth(),
)
