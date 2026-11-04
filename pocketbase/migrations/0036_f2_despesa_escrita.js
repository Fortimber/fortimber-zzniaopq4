// F2 — despesa: operador pode lançar (04/11/2026)
//
// DEFEITO REAL: `despesas.createRule` era null. A ingestão grava por hook
// ($app bypassa regra), então o furo passava despercebido — mas um humano NÃO
// conseguia lançar uma despesa pela API nem pela tela.
//
// POR QUE ISSO IMPORTA: a despesa é o lado que fecha a margem. Se a ingestão
// do Omie falhar para uma conta a pagar específica, sem escrita manual a margem
// fica permanentemente errada e ninguém consegue corrigir. Conector como porta
// única é ponto único de falha.
//
// A matriz é a mesma do resto: leitor lê, operador lança, admin apaga.
migrate(
  (app) => {
    const d = app.findCollectionByNameOrId('despesas')
    if (!d.createRule) {
      d.createRule = "@request.auth.role = 'operador' || @request.auth.role = 'admin'"
    }
    if (!d.updateRule) {
      d.updateRule = "@request.auth.role = 'operador' || @request.auth.role = 'admin'"
    }
    if (!d.deleteRule) {
      d.deleteRule = "@request.auth.role = 'admin'"
    }
    app.save(d)

    // o vínculo despesa↔nota também precisa ser criável por quem opera:
    // é a confirmação humana que faz a despesa entrar na margem
    const v = app.findCollectionByNameOrId('despesa_notas')
    if (!v.createRule) {
      v.createRule = "@request.auth.role = 'operador' || @request.auth.role = 'admin'"
    }
    app.save(v)
  },
  (app) => {
    const d = app.findCollectionByNameOrId('despesas')
    d.createRule = null
    d.updateRule = null
    d.deleteRule = null
    app.save(d)
    const v = app.findCollectionByNameOrId('despesa_notas')
    v.createRule = null
    app.save(v)
  },
)
