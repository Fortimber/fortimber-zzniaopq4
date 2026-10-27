// F2 — corrige o nome de um projeto espelho que ficou com texto de teste ("renomeado").
// O nome do projeto é o que o financeiro reconhece na hora de escolher o projeto da NF;
// um nome de teste na tela de demonstração enfraquece a apresentação.
migrate(
  (app) => {
    try {
      const p = app.findFirstRecordByData('projetos_omie', 'codigo', 5001)
      if (p.getString('nome') === 'renomeado') {
        p.set('nome', 'NF 1234 - FX-001')
        app.save(p)
      }
    } catch (_) {}
    try {
      const p2 = app.findFirstRecordByData('projetos_omie', 'codigo', 5002)
      if (!p2.getString('nome')) {
        p2.set('nome', 'NF 1235 - FX-002')
        app.save(p2)
      }
    } catch (_) {}
  },
  (app) => {},
)
