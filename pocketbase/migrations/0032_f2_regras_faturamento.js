// F2 — regras de acesso que faltavam (04/11/2026)
//
// DOIS DEFEITOS REAIS que o e2e do faturamento encontrou:
//
// 1. `pedidos.createRule = null`. A ingestão grava via hook ($app bypassa
//    regra), então o furo passava despercebido na automação — mas NINGUÉM
//    consegue criar um pedido pela API. O financeiro conferindo um pedido que
//    não veio do Omie, ou o e2e, batia em 403.
//
// 2. `pedidos.updateRule = null`. Este é o grave: o sistema foi desenhado para
//    um HUMANO confirmar o vínculo quando o código é ambíguo (a mãe tem filhos).
//    Com a regra nula, essa confirmação é IMPOSSÍVEL — a fila de faturamento
//    fica decorativa, exatamente como já aconteceu com `despesa_notas` na v0.0.50.
//
// 3. `contratos.deleteRule = null`. Excluir contrato é destrutivo e deve ser
//    restrito — mas sem nenhuma saída, um cadastro de teste fica para sempre.
//    Admin pode apagar; operador não.
//
// A matriz é a mesma da F1-T06: leitor só lê, operador opera, admin decide.
migrate(
  (app) => {
    const pedidos = app.findCollectionByNameOrId('pedidos')
    // criar/editar pedido é trabalho de operação (inclui confirmar o vínculo)
    pedidos.createRule = "@request.auth.role = 'operador' || @request.auth.role = 'admin'"
    pedidos.updateRule = "@request.auth.role = 'operador' || @request.auth.role = 'admin'"
    // apagar pedido é destrutivo: só admin (e serve para limpar teste)
    pedidos.deleteRule = "@request.auth.role = 'admin'"
    app.save(pedidos)

    const contratos = app.findCollectionByNameOrId('contratos')
    contratos.deleteRule = "@request.auth.role = 'admin'"
    app.save(contratos)

    // a fila de divergências precisa ser alimentável por quem opera
    const div = app.findCollectionByNameOrId('divergencias')
    div.createRule = "@request.auth.role = 'operador' || @request.auth.role = 'admin'"
    app.save(div)
  },
  (app) => {
    const pedidos = app.findCollectionByNameOrId('pedidos')
    pedidos.createRule = null
    pedidos.updateRule = null
    pedidos.deleteRule = null
    app.save(pedidos)

    const contratos = app.findCollectionByNameOrId('contratos')
    contratos.deleteRule = null
    app.save(contratos)

    const div = app.findCollectionByNameOrId('divergencias')
    div.createRule = null
    app.save(div)
  },
)
