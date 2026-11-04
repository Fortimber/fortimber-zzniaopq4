// Faxina: remove valores de teste criados durante a verificação da tela.
//
// `contratos_valores.deleteRule = null` — valor de contrato não se apaga pela
// API, e isso está certo (corrige-se, não se apaga). Mas a verificação manual
// criou linhas temporárias e elas precisam sair.
migrate(
  (app) => {
    // remove SOMENTE o valor de teste óbvio: USD 1000 marcado manualmente
    const alvos = app.findRecordsByFilter(
      'contratos_valores',
      'moeda = "USD" && valor = 1000 && observacao = ""',
      '',
      50,
      0,
    )
    for (const v of alvos) {
      // só apaga se o contrato de origem for da base real (não do formulário)
      try {
        const c = app.findRecordById('contratos', v.getString('contrato_id'))
        if (c && c.getString('sistema_origem') === 'base_v3') {
          app.delete(v)
        }
      } catch (_) {}
    }
  },
  (app) => {},
)
