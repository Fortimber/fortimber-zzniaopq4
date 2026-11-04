// F2 — Passo 2 da SPEC-F2-01 v6: migração do modelo para a âncora no PEDIDO DE VENDA.
//
// O que muda e por quê:
//  1. `notas_fiscais.os_omie` (com índice ÚNICO) sai. A OS não é a âncora: o
//     financeiro abre PEDIDO DE VENDA. Pior: um pedido pode ser faturado em
//     PARTES (pedido parcial), gerando N notas — o índice único por OS
//     sobrescreveria nota com nota em produção.
//  2. Nova collection `pedidos`: é o registro de entrada, com identidade
//     `codigo_pedido` + `sequencial`.
//  3. Nova collection `despesa_notas` (N:N): uma despesa pode citar VÁRIAS NFs
//     na observação ("NF 5246 5247"). O vínculo e seu estado moram no PAR.
//  4. `projetos_omie` ganha `escopo` (receita|despesa): são dois cadastros
//     distintos no Omie usando o MESMO campo "Projeto". Sem o escopo, a margem
//     por linha (que era a tese da v5) mistura os dois namespaces.
//  5. `despesas.origem_vinculo` sai da despesa: o estado do vínculo é por par.
//
// Os dados de demonstração da v5 (OS-2026-0001..0003) são convertidos para o
// formato v6 e um pedido de amostra é criado no formato real do Omie.
migrate(
  (app) => {
    // =====================================================================
    // 1. Nova collection: pedidos (a âncora v6)
    // =====================================================================
    const pedidos = new Collection({
      name: 'pedidos',
      type: 'base',
      listRule: "@request.auth.id != ''",
      viewRule: "@request.auth.id != ''",
      createRule: null,
      updateRule: null,
      deleteRule: null,
      fields: [
        // --- identidade (pedido + sequencial) ---
        { name: 'codigo_pedido', type: 'number', required: true, onlyInt: true },
        { name: 'sequencial', type: 'text', max: 4 }, // vazio = pedido original; "2" = parcial 2
        { name: 'numero_pedido', type: 'text', max: 15 }, // gerado pelo Omie
        { name: 'codigo_pedido_integracao', type: 'text', max: 60 },

        // --- o que liga ao negócio ---
        { name: 'contrato_codigo', type: 'text', max: 30 }, // ← numero_pedido_cliente
        { name: 'linha_negocio', type: 'text', max: 120 }, // ← codProj (1.1.x)
        { name: 'categoria_receita', type: 'text', max: 120 }, // ← codigo_categoria
        { name: 'contrato_id', type: 'relation', collectionId: 'pbc_3710136708', maxSelect: 1 },

        // --- estado do pedido ---
        { name: 'etapa', type: 'text', max: 4 },
        {
          name: 'status_pedido',
          type: 'select',
          values: ['FATURADO', 'CANCELADO', 'AUTORIZADO', 'DENEGADO', 'DEVOLVIDO'],
          maxSelect: 1,
        },
        { name: 'faturado', type: 'bool' },
        { name: 'data_faturamento', type: 'date' },
        { name: 'valor_total', type: 'number' },
        { name: 'cliente_nome', type: 'text', max: 200 },
        { name: 'cliente_codigo', type: 'number', onlyInt: true },

        { name: 'created', type: 'autodate', onCreate: true, onUpdate: false },
        { name: 'updated', type: 'autodate', onCreate: true, onUpdate: true },
      ],
      indexes: [
        // identidade real: pedido + sequencial (o parcial tem o mesmo código)
        'CREATE UNIQUE INDEX idx_pedido_identidade ON pedidos (codigo_pedido, sequencial)',
        'CREATE INDEX idx_pedido_contrato ON pedidos (contrato_codigo)',
        'CREATE INDEX idx_pedido_linha ON pedidos (linha_negocio)',
        'CREATE INDEX idx_pedido_status ON pedidos (status_pedido)',
      ],
    })
    app.save(pedidos)

    // =====================================================================
    // 2. notas_fiscais: sai os_omie (único), entra pedido + chave da NF
    // =====================================================================
    const nfCol = app.findCollectionByNameOrId('notas_fiscais')

    // remove a OS e os campos que só existiam por causa dela
    for (const nome of ['os_omie', 'numero_os', 'codigo_integracao_os', 'vinculo_os']) {
      try {
        nfCol.fields.removeByName(nome)
      } catch (_) {
        /* já não existe */
      }
    }

    nfCol.fields.add(
      new Field({ name: 'pedido_id', type: 'relation', collectionId: pedidos.id, maxSelect: 1 }),
    )
    nfCol.fields.add(new Field({ name: 'sequencial', type: 'text', max: 4 }))
    nfCol.fields.add(new Field({ name: 'chave_nfe', type: 'text', max: 44 }))
    nfCol.fields.add(new Field({ name: 'pedido_numero', type: 'text', max: 15 }))
    nfCol.fields.add(new Field({ name: 'contrato_codigo', type: 'text', max: 30 }))
    nfCol.fields.add(new Field({ name: 'linha_negocio', type: 'text', max: 120 }))
    nfCol.fields.add(new Field({ name: 'n_id_nf', type: 'number', onlyInt: true }))

    // índices: a unicidade sai da OS e passa para a identidade da NOTA
    nfCol.indexes = [
      // uma NF existe uma vez — pela chave de acesso quando houver
      'CREATE UNIQUE INDEX idx_nf_chave ON notas_fiscais (chave_nfe) WHERE chave_nfe != ""',
      'CREATE UNIQUE INDEX idx_nf_id_omie ON notas_fiscais (n_id_nf) WHERE n_id_nf > 0',
      'CREATE INDEX idx_nf_pedido ON notas_fiscais (pedido_id)',
      'CREATE INDEX idx_nf_contrato_codigo ON notas_fiscais (contrato_codigo)',
      'CREATE INDEX idx_nf_numero ON notas_fiscais (numero_nf)',
    ]
    app.save(nfCol)

    // =====================================================================
    // 3. Nova collection: despesa_notas (N:N, com estado por PAR)
    // =====================================================================
    const despesaNotas = new Collection({
      name: 'despesa_notas',
      type: 'base',
      listRule: "@request.auth.id != ''",
      viewRule: "@request.auth.id != ''",
      createRule: null,
      updateRule: null,
      deleteRule: null,
      fields: [
        {
          name: 'despesa_id',
          type: 'relation',
          collectionId: 'pbc_864190091',
          required: true,
          maxSelect: 1,
        },
        { name: 'nota_fiscal_id', type: 'relation', collectionId: 'pbc_423607009', maxSelect: 1 },
        {
          name: 'estado',
          type: 'select',
          required: true,
          // os 5 estados do núcleo omie6.ts — inclui sem_vinculo (despesa sem
          // nenhuma referência a nota), que não é o mesmo que indeterminado
          // (tem referência, mas ilegível)
          values: ['sugerido', 'confirmado', 'divergente', 'indeterminado', 'sem_vinculo'],
          maxSelect: 1,
        },
        {
          name: 'criterio',
          type: 'select',
          values: ['texto', 'manual', 'documento_fiscal'],
          maxSelect: 1,
        },
        // rastreabilidade: o trecho que sustentou a leitura
        { name: 'trecho', type: 'text', max: 300 },
        { name: 'numero_nf_citado', type: 'number', onlyInt: true },
        { name: 'motivo', type: 'text', max: 300 },
        // confirmação humana (obrigatória para valer)
        { name: 'confirmado_por', type: 'text', max: 120 },
        { name: 'confirmado_em', type: 'date' },

        { name: 'created', type: 'autodate', onCreate: true, onUpdate: false },
        { name: 'updated', type: 'autodate', onCreate: true, onUpdate: true },
      ],
      indexes: [
        // um par despesa↔nota existe uma vez
        'CREATE UNIQUE INDEX idx_desp_nf_par ON despesa_notas (despesa_id, nota_fiscal_id)',
        'CREATE INDEX idx_desp_nf_estado ON despesa_notas (estado)',
        'CREATE INDEX idx_desp_nf_numero ON despesa_notas (numero_nf_citado)',
      ],
    })
    app.save(despesaNotas)

    // =====================================================================
    // 4. projetos_omie ganha escopo (os dois namespaces do Omie)
    // =====================================================================
    const projCol = app.findCollectionByNameOrId('projetos_omie')
    projCol.fields.add(
      new Field({
        name: 'escopo',
        type: 'select',
        values: ['receita', 'despesa'],
        maxSelect: 1,
      }),
    )
    // inserir a nota fiscal deixa de ser o papel do projeto (a NF vem do pedido)
    try {
      projCol.fields.removeByName('nota_fiscal_id')
    } catch (_) {}
    projCol.indexes = [
      'CREATE UNIQUE INDEX idx_proj_escopo_codigo ON projetos_omie (escopo, codigo)',
    ]
    app.save(projCol)

    // =====================================================================
    // 5. despesas: o estado do vínculo sai daqui (vai para despesa_notas)
    // =====================================================================
    const despCol = app.findCollectionByNameOrId('despesas')
    for (const nome of ['origem_vinculo', 'nota_fiscal_id']) {
      try {
        despCol.fields.removeByName(nome)
      } catch (_) {}
    }
    despCol.fields.add(new Field({ name: 'tipo_projeto_despesa', type: 'text', max: 120 }))
    despCol.indexes = [
      'CREATE UNIQUE INDEX idx_desp_lanc_omie ON despesas (codigo_lancamento_omie)',
      'CREATE INDEX idx_desp_tipo_projeto ON despesas (tipo_projeto_despesa)',
    ]
    app.save(despCol)

    // =====================================================================
    // 6. Converte os dados de demonstração da v5 para o formato v6
    // =====================================================================
    const contratos = app.findRecordsByFilter('contratos', '', '', 500, 0)
    const contratoIdPorCodigo = {}
    for (const c of contratos) contratoIdPorCodigo[c.getString('codigo')] = c.id

    // Pedido de amostra no formato REAL do Omie: contrato em numero_pedido_cliente
    const pedidoAmostra = new Record(pedidos)
    pedidoAmostra.set('codigo_pedido', 1001)
    pedidoAmostra.set('sequencial', '')
    pedidoAmostra.set('numero_pedido', '78367')
    pedidoAmostra.set('contrato_codigo', 'TP-12223-BC')
    pedidoAmostra.set('linha_negocio', '1.1.5 Venda Exportação')
    pedidoAmostra.set('categoria_receita', '1.1 Vendas de Madeira')
    pedidoAmostra.set('etapa', '50')
    pedidoAmostra.set('status_pedido', 'FATURADO')
    pedidoAmostra.set('faturado', true)
    pedidoAmostra.set('valor_total', 16950.5)
    pedidoAmostra.set('cliente_nome', 'GUILLEMETTE')
    if (contratoIdPorCodigo['FX-001'])
      pedidoAmostra.set('contrato_id', contratoIdPorCodigo['FX-001'])
    app.save(pedidoAmostra)

    // as 3 NFs de demonstração passam a apontar para o pedido
    let seq = 1
    for (const nf of app.findRecordsByFilter('notas_fiscais', '', 'created', 100, 0)) {
      nf.set('pedido_id', pedidoAmostra.id)
      nf.set('sequencial', String(seq))
      nf.set('contrato_codigo', 'TP-12223-BC')
      nf.set('linha_negocio', '1.1.5 Venda Exportação')
      nf.set('pedido_numero', '78367')
      nf.set('n_id_nf', 9000 + seq)
      if (!nf.getString('numero_nf')) nf.set('numero_nf', '497' + (7 + seq))
      try {
        nf.set('status', 'emitida')
      } catch (_) {}
      app.save(nf)
      seq++
    }
  },
  (app) => {
    // rollback: as collections novas somem; as alteradas voltam ao mínimo viável
    try {
      app.delete(app.findCollectionByNameOrId('despesa_notas'))
    } catch (_) {}
    try {
      app.delete(app.findCollectionByNameOrId('pedidos'))
    } catch (_) {}
  },
)
