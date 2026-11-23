// F2 — escrita em itens e eventos por operador (Onda 0)
//
// DEFEITO REAL: `contratos_itens.createRule` e `contratos_eventos.createRule`
// estavam null. A carga CSV grava por hook ($app bypassa regra), então o furo
// passava despercebido — mas ninguém consegue criar um item ou um evento pela
// API. Isso bloqueia:
//
//   • a prova do CA-F2-01 (fixture de contrato multifonte);
//   • o registro manual de um evento quando a fonte não integrada devolve o
//     dado por outro caminho — que é exatamente o caso do ROM vindo do SysApp.
//
// A matriz é a mesma do resto: leitor lê, operador lança, admin apaga.
migrate(
  (app) => {
    const REGRA_ESCRITA = "@request.auth.role = 'operador' || @request.auth.role = 'admin'"

    for (const nome of ['contratos_itens', 'contratos_eventos']) {
      const col = app.findCollectionByNameOrId(nome)
      if (!col.createRule) col.createRule = REGRA_ESCRITA
      if (!col.updateRule) col.updateRule = REGRA_ESCRITA
      if (!col.deleteRule) col.deleteRule = "@request.auth.role = 'admin'"
      app.save(col)
    }
  },
  (app) => {
    for (const nome of ['contratos_itens', 'contratos_eventos']) {
      const col = app.findCollectionByNameOrId(nome)
      col.createRule = null
      col.updateRule = null
      col.deleteRule = null
      app.save(col)
    }
  },
)
