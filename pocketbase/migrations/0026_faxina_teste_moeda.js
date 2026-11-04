// Faxina: remove o contrato de teste do multi-moeda (IK26-9901).
//
// Existe porque `contratos.deleteRule = null` — ninguém apaga contrato pela API,
// e isso está CERTO (cancelar é estado, não exclusão). Mas o e2e/manual cria
// registro temporário e precisa limpar. Esta migration remove SÓ a faixa de
// teste, como a faxina do Omie.
migrate(
  (app) => {
    const alvos = app.findRecordsByFilter('contratos', 'codigo = "IK26-9901"', '', 10, 0)
    for (const c of alvos) {
      // valores primeiro (o contrato é o pai)
      const vals = app.findRecordsByFilter('contratos_valores', 'contrato_id = {:c}', '', 100, 0, {
        c: c.id,
      })
      for (const v of vals) app.delete(v)
      app.delete(c)
    }
  },
  (app) => {},
)
