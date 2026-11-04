// F2 — volume faturado por nota (04/11/2026)
//
// BUG QUE ISTO CORRIGE: `notas_fiscais` não tinha campo de VOLUME. O hook de
// faturamento somava `n.get('volume')`, que devolve null num campo inexistente
// — silenciosamente. O resultado seria `volume_faturado = 0` em toda nota, e o
// saldo do contrato apareceria como "nada faturado" mesmo com NF emitida.
//
// É o tipo de defeito que não quebra nada visível: a tela abre, o número
// aparece, e está errado. Por isso o campo é criado aqui, com o volume em m³
// (a unidade de todo o resto do sistema).
migrate(
  (app) => {
    const nf = app.findCollectionByNameOrId('notas_fiscais')
    const f = nf.fields

    // volume em m³ que a nota faturou — o elo entre a NF e o saldo do contrato
    if (!f.getByName('volume')) {
      f.add(new NumberField({ name: 'volume' }))
    }
    // quantidade de itens da nota, quando o Omie devolver (ajuda a detectar
    // nota de serviço faturada no lugar da nota de mercadoria)
    if (!f.getByName('itens_count')) {
      f.add(new NumberField({ name: 'itens_count', onlyInt: true }))
    }
    app.save(nf)

    // índice por pedido+volume ajuda o consolidado por contrato
    const idx = nf.indexes || []
    if (!idx.some((i) => String(i).includes('idx_nf_status'))) {
      nf.indexes = [...idx, 'CREATE INDEX idx_nf_status ON notas_fiscais (status)']
      app.save(nf)
    }
  },
  (app) => {
    const nf = app.findCollectionByNameOrId('notas_fiscais')
    const f = nf.fields
    for (const nome of ['volume', 'itens_count']) {
      const campo = f.getByName(nome)
      if (campo) f.remove(campo)
    }
    app.save(nf)
  },
)
