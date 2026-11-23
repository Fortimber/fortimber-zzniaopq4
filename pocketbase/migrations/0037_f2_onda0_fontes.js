// F2-T01 + F2-T21 + F2-T24 — campos da Onda 0 (SPEC-F2-01, F2-07, F2-08)
//
// 1. `contratos_itens.fontes_resumo` e `divergencia_fontes`: sem eles a tela não
//    consegue mostrar QUAIS fontes reportaram a entrega, e o saldo em
//    divergência fica sem explicação visível.
//
// 2. Coleção `fontes`: as fontes de dado cadastradas, com situação e frequência.
//    É o que permite à tela Fontes distinguir "integrada" de "lacuna" com dado,
//    em vez de lista fixa no código.
//
// 3. Coleção `execucoes_fonte`: registro de cada sincronização com contagens,
//    checksum e horário. Sem isso, "a carga rodou" é afirmação sem prova.
migrate(
  (app) => {
    const achar = (nome) => {
      try {
        return app.findCollectionByNameOrId(nome)
      } catch (e) {
        return null
      }
    }

    // ---------------------------------------------------------------
    // 1. itens: resumo por fonte e marca de divergência
    // ---------------------------------------------------------------
    const itens = app.findCollectionByNameOrId('contratos_itens')
    const fi = itens.fields
    if (!fi.getByName('fontes_resumo')) {
      // JSON: { "excel-controle": 50, "omie": 50 }
      fi.add(new JSONField({ name: 'fontes_resumo', maxSize: 20000 }))
    }
    if (!fi.getByName('divergencia_fontes')) {
      fi.add(new BoolField({ name: 'divergencia_fontes' }))
    }
    app.save(itens)

    // ---------------------------------------------------------------
    // 2. fontes — cadastro das fontes de dado
    // ---------------------------------------------------------------
    if (!achar('fontes')) {
      app.save(
        new Collection({
          name: 'fontes',
          type: 'base',
          listRule: "@request.auth.id != ''",
          viewRule: "@request.auth.id != ''",
          createRule: "@request.auth.role = 'admin'",
          updateRule: "@request.auth.role = 'admin'",
          deleteRule: null,
          fields: [
            { name: 'nome', type: 'text', max: 120, required: true },
            {
              name: 'tipo',
              type: 'select',
              maxSelect: 1,
              values: ['api', 'arquivo', 'banco', 'manual'],
            },
            {
              name: 'situacao',
              type: 'select',
              maxSelect: 1,
              values: ['integrada', 'lacuna', 'em_avaliacao', 'descartada'],
            },
            { name: 'dono', type: 'text', max: 120 },
            { name: 'frequencia', type: 'text', max: 60 },
            { name: 'observacao', type: 'text', max: 500 },
            { name: 'ultimo_sucesso', type: 'date' },
            { name: 'ordem', type: 'number', onlyInt: true },
            { name: 'created', type: 'autodate', onCreate: true, onUpdate: false },
            { name: 'updated', type: 'autodate', onCreate: true, onUpdate: true },
          ],
        }),
      )
    }

    // as sete lacunas da decisão de escopo de 23/11/2026, mais as duas integradas
    const fontes = app.findCollectionByNameOrId('fontes')
    const existentes = app.findRecordsByFilter('fontes', '', '', 200, 0)
    const jaTem = new Set(existentes.map((r) => r.getString('nome')))

    const catalogo = [
      [
        'Omie (faturamento)',
        'api',
        'integrada',
        'Fábio Pimentel',
        'sob demanda',
        1,
        'Somente leitura. Pedidos, notas, clientes, contas a pagar e projetos.',
      ],
      [
        'Carga CSV (BASE_V3)',
        'arquivo',
        'integrada',
        'Champion',
        'por carga',
        2,
        'Carga auditável da Fase 1: pré-validar, publicar, reverter.',
      ],
      [
        'Siscomex (LPCO)',
        'api',
        'lacuna',
        'TI Fortimber',
        '—',
        3,
        'API restrita: exige contrato Serpro e certificado e-CNPJ.',
      ],
      [
        'Santos Brasil (porto)',
        'api',
        'lacuna',
        'TI Fortimber',
        '—',
        4,
        'API gratuita de cliente; depende de credencial do Portal do Cliente.',
      ],
      [
        'SISAP',
        'banco',
        'lacuna',
        'TI Fortimber',
        '—',
        5,
        'Cópia somente leitura em negociação com o fornecedor.',
      ],
      [
        'Dolphin',
        'banco',
        'lacuna',
        'Produção Fortimber',
        '—',
        6,
        'Sistema de transformação industrial; mecanismo de integração não confirmado.',
      ],
      [
        'SysApp (produção)',
        'manual',
        'lacuna',
        'Produção Fortimber',
        '—',
        7,
        'Não tem API. A produção é registrada pelo ROM que ela devolve.',
      ],
      [
        'Sysflora',
        'arquivo',
        'lacuna',
        'TI Fortimber',
        '—',
        8,
        'Sem API. Documento florestal por relatório exportado.',
      ],
      [
        'Área de dados (Postgres)',
        'banco',
        'lacuna',
        'Fábio Pimentel',
        '—',
        9,
        'Acesso de leitura depende da TI; fora do escopo por decisão de 23/11/2026.',
      ],
    ]

    for (const [nome, tipo, situacao, dono, frequencia, ordem, observacao] of catalogo) {
      if (jaTem.has(nome)) continue
      const r = new Record(fontes)
      r.set('nome', nome)
      r.set('tipo', tipo)
      r.set('situacao', situacao)
      r.set('dono', dono)
      r.set('frequencia', frequencia)
      r.set('ordem', ordem)
      r.set('observacao', observacao)
      app.save(r)
    }

    // ---------------------------------------------------------------
    // 3. execucoes_fonte — prova de que a sincronização aconteceu
    // ---------------------------------------------------------------
    if (!achar('execucoes_fonte')) {
      app.save(
        new Collection({
          name: 'execucoes_fonte',
          type: 'base',
          listRule: "@request.auth.id != ''",
          viewRule: "@request.auth.id != ''",
          createRule: null, // só hook grava
          updateRule: null,
          deleteRule: "@request.auth.role = 'admin'",
          fields: [
            { name: 'fonte', type: 'text', max: 120, required: true },
            {
              name: 'tipo',
              type: 'select',
              maxSelect: 1,
              values: ['sincronizacao', 'carga_arquivo', 'manual'],
            },
            { name: 'iniciado_em', type: 'date' },
            { name: 'terminado_em', type: 'date' },
            {
              name: 'resultado',
              type: 'select',
              maxSelect: 1,
              values: ['ok', 'erro', 'parcial'],
            },
            { name: 'registros_lidos', type: 'number', onlyInt: true },
            { name: 'registros_aceitos', type: 'number', onlyInt: true },
            { name: 'registros_rejeitados', type: 'number', onlyInt: true },
            { name: 'checksum', type: 'text', max: 100 },
            { name: 'extraido_em', type: 'date' },
            { name: 'erro', type: 'text', max: 1000 },
            { name: 'created', type: 'autodate', onCreate: true, onUpdate: false },
            { name: 'updated', type: 'autodate', onCreate: true, onUpdate: true },
          ],
        }),
      )
    }
    const exec = app.findCollectionByNameOrId('execucoes_fonte')
    const idx = exec.indexes || []
    if (!idx.some((i) => String(i).includes('idx_execucao_fonte'))) {
      exec.indexes = [...idx, 'CREATE INDEX idx_execucao_fonte ON execucoes_fonte (fonte, created)']
      app.save(exec)
    }
  },
  (app) => {
    const itens = app.findCollectionByNameOrId('contratos_itens')
    const fi = itens.fields
    for (const nome of ['fontes_resumo', 'divergencia_fontes']) {
      const f = fi.getByName(nome)
      if (f) fi.remove(f)
    }
    app.save(itens)
  },
)
