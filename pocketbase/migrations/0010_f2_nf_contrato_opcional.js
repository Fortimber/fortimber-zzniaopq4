// F2 — ajuste de modelo: NF sem vínculo precisa existir.
// Uma NF cujo contrato não foi identificado (vinculo_os = 'sem_vinculo') deve
// ser gravada e aparecer na fila de divergências — não pode ser descartada nem
// bloquear a ingestão. Portanto contrato_id deixa de ser obrigatório e o
// estado do vínculo passa a ser a fonte da verdade (SPEC-F2-01 v5 §7).
migrate(
  (app) => {
    const col = app.findCollectionByNameOrId('notas_fiscais')
    const campo = col.fields.getByName('contrato_id')
    campo.required = false
    app.save(col)
  },
  (app) => {
    const col = app.findCollectionByNameOrId('notas_fiscais')
    const campo = col.fields.getByName('contrato_id')
    campo.required = true
    app.save(col)
  },
)
