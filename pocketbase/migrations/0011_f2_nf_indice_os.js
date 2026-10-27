// F2 — ajuste de índice em notas_fiscais.
// A ingestão chegou por OS primeiro (ListarOS) e só depois a NFS-e traz o número.
// O índice único (contrato_id, numero_nf, serie) colidiria em duas OS do mesmo
// contrato antes da NF chegar. A identidade real da linha é a OS do Omie.
migrate(
  (app) => {
    const col = app.findCollectionByNameOrId('notas_fiscais')
    try {
      col.removeIndex('idx_nf_contrato_numero')
    } catch (_) {}
    col.addIndex('idx_nf_os_unica', true, 'os_omie', 'os_omie > 0')
    col.addIndex('idx_nf_numero', false, 'numero_nf', '')
    col.addIndex('idx_nf_contrato', false, 'contrato_id', '')
    app.save(col)
  },
  (app) => {
    const col = app.findCollectionByNameOrId('notas_fiscais')
    try {
      col.removeIndex('idx_nf_os_unica')
    } catch (_) {}
    try {
      col.removeIndex('idx_nf_numero')
    } catch (_) {}
    try {
      col.removeIndex('idx_nf_contrato')
    } catch (_) {}
    col.addIndex('idx_nf_contrato_numero', true, 'contrato_id, numero_nf, serie', '')
    app.save(col)
  },
)
