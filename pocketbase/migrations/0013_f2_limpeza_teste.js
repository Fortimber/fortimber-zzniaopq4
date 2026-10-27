// F2 — limpeza de dados de teste do e2e.
// As execuções de prova criam OS com cNumOS "OS-TESTE-<aleatório>" para demonstrar
// que a divergência é criada e deduplicada. Elas não fazem parte do dataset de
// demonstração (OS-2026-0001..0003 / despesas 8800001..8800004) e ficam sendo
// acumuladas a cada rodada. Esta migration remove SÓ esses registros de teste.
migrate(
  (app) => {
    // 1) OS de teste e suas divergências
    const nfs = app.findRecordsByFilter('notas_fiscais', 'numero_os ~ "OS-TESTE-"', '', 200, 0)
    const refs = []
    for (const nf of nfs) {
      refs.push(nf.getString('numero_os'))
      try {
        app.delete(nf)
      } catch (_) {}
    }
    for (const ref of refs) {
      try {
        const dv = app.findFirstRecordByData('divergencias', 'referencia', ref)
        app.delete(dv)
      } catch (_) {}
    }
    // 2) divergências duplicadas de coletas antigas (mesma origem+referência:
    //    mantém a mais antiga, remove as repetidas) — resíduo do hook pré-dedup.
    const todas = app.findRecordsByFilter('divergencias', '', 'created', 500, 0)
    const vistos = {}
    for (const dv of todas) {
      const chave = dv.getString('origem') + '|' + dv.getString('referencia')
      if (vistos[chave]) {
        try {
          app.delete(dv)
        } catch (_) {}
      } else {
        vistos[chave] = true
      }
    }
  },
  (app) => {
    // sem rollback: limpeza de dados de teste
  },
)
