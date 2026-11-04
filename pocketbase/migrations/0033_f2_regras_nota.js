// F2 — regra de criação de nota fiscal (04/11/2026)
//
// TERCEIRO defeito da mesma família, encontrado pelo e2e: `notas_fiscais` tinha
// createRule e updateRule NULOS.
//
// A ingestão do Omie grava por hook ($app bypassa regra), então o furo não
// aparecia na automação. Mas:
//
//  - o e2e do faturamento não consegue criar uma nota para provar o cálculo de
//    volume faturado, e o resultado era `volume_faturado = 0` — o número
//    aparecia na tela, formatado, e estava errado;
//  - pior: se a ingestão do Omie falhar para uma nota específica, não há como
//    um humano lançar essa nota à mão. O conector vira a única porta, e porta
//    única é ponto único de falha.
//
// A matriz é a mesma do resto: leitor lê, operador lança, admin apaga.
migrate(
  (app) => {
    const nf = app.findCollectionByNameOrId('notas_fiscais')
    nf.createRule = "@request.auth.role = 'operador' || @request.auth.role = 'admin'"
    nf.updateRule = "@request.auth.role = 'operador' || @request.auth.role = 'admin'"
    nf.deleteRule = "@request.auth.role = 'admin'"
    app.save(nf)
  },
  (app) => {
    const nf = app.findCollectionByNameOrId('notas_fiscais')
    nf.createRule = null
    nf.updateRule = null
    nf.deleteRule = null
    app.save(nf)
  },
)
