// F2 — numero_nf deixa de ser obrigatório em notas_fiscais.
// A ingestão chega primeiro por OS (ListarOS) e só depois a NFS-e traz o número.
// Exigir o número na OS impediria de registrar a OS e a fila de divergências —
// justamente o caso que precisa ser visível. A linha nasce como "OS sem NF ainda"
// e é completada quando a NFS-e chega (status 'pendente' → 'emitida').
migrate(
  (app) => {
    const col = app.findCollectionByNameOrId('notas_fiscais')
    col.fields.getByName('numero_nf').required = false
    app.save(col)
  },
  (app) => {
    const col = app.findCollectionByNameOrId('notas_fiscais')
    col.fields.getByName('numero_nf').required = true
    app.save(col)
  },
)
