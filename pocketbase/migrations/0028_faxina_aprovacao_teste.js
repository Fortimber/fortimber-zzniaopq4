// Faxina final: remove os contratos de teste da verificação de aprovação/edição.
migrate(
  (app) => {
    const alvos = app.findRecordsByFilter('contratos', 'codigo ~ "IK26-99"', '', 200, 0)
    // filhos primeiro (apontam para a mãe), depois as mães
    const filhos = alvos.filter((c) => c.getString('tipo_contrato') === 'filho')
    const maes = alvos.filter((c) => c.getString('tipo_contrato') !== 'filho')
    for (const f of filhos) {
      try {
        app.delete(f)
      } catch (_) {}
    }
    for (const m of maes) {
      try {
        for (const v of app.findRecordsByFilter(
          'contratos_valores',
          'contrato_id = {:c}',
          '',
          100,
          0,
          { c: m.id },
        )) {
          app.delete(v)
        }
        app.delete(m)
      } catch (_) {}
    }
  },
  (app) => {},
)
