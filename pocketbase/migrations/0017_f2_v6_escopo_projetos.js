// F2 — Passo 2c: fecha a lacuna de escopo em projetos_omie.
//
// A 0016 fez backfill pelo NOME do projeto ("EXPORT…" / "1.1.x…"). Os dois
// projetos de demonstração da v5 têm nomes como "NF 1234 - FX-001", que não
// casam com nenhum padrão — ficaram sem escopo.
//
// Projeto sem escopo é pior que projeto errado: ele não entra em nenhuma
// comparação e o vínculo com a nota passa a ser ambíguo. Aqui os dois são
// classificados como `despesa` (eram usados em conta a pagar na demonstração)
// e, no fim, o script FALHA ALTO se ainda sobrar algum sem escopo — melhor
// quebrar a migration do que deixar dado ambíguo passar despercebido.
migrate(
  (app) => {
    for (const p of app.findRecordsByFilter('projetos_omie', 'escopo = ""', '', 500, 0)) {
      const nome = p.getString('nome') || ''
      const up = nome
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toUpperCase()
      let escopo = ''
      if (/^EXPORT\b/.test(up) || up.indexOf('DESPESAS DIVERSAS') >= 0) escopo = 'despesa'
      else if (/^\d+(\.\d+)+\s/.test(nome)) escopo = 'receita'
      // projetos legados da demonstração: só eram usados em conta a pagar
      else if (/^NF\s*\d+/i.test(nome)) escopo = 'despesa'
      if (escopo) {
        p.set('escopo', escopo)
        app.save(p)
      }
    }

    // guarda-corpo: nenhum projeto pode ficar sem escopo
    const restantes = app.findRecordsByFilter('projetos_omie', 'escopo = ""', '', 500, 0)
    if (restantes.length > 0) {
      const nomes = []
      for (const r of restantes) nomes.push(r.getString('nome'))
      throw new Error(
        'projetos sem escopo após o backfill: ' +
          nomes.join(' | ') +
          ' — classifique manualmente; sem escopo o vínculo com a NF é ambíguo',
      )
    }
  },
  (app) => {
    // rollback: deixa os antigos sem escopo de novo (estado anterior)
  },
)
