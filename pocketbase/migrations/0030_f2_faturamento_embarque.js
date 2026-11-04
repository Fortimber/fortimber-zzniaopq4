// F2 — Faturamento e embarque (04/11/2026)
//
// Fecha o ciclo do contrato: o pedido do Omie reencontra o contrato pelo código
// digitado no "Nº do Pedido do Cliente", e o embarque ganha identidade própria
// (o contêiner) com fatos datados.
//
// ARMADILHAS JÁ PAGAS, para não repetir:
//  - `$app` NÃO existe em migrations (só em hooks).
//  - `fields.getByName` NÃO lança quando falta: devolve undefined.
migrate(
  (app) => {
    // `findCollectionByNameOrId` LANÇA quando a collection não existe (devolve
    // "sql: no rows in result set"), então não serve como teste de existência.
    // Este helper é a forma segura — a mesma lição do `getByName`, que devolve
    // undefined em vez de lançar.
    const achar = (nome) => {
      try {
        return app.findCollectionByNameOrId(nome)
      } catch (e) {
        return null
      }
    }

    // 1. novos tipos de divergência (a fila precisa nomear o que aconteceu)
    const div = app.findCollectionByNameOrId('divergencias')
    div.fields.getByName('origem').values = [
      'os_sem_contrato',
      'despesa_sem_nf',
      'valor_divergente',
      'fonte_ausente',
      'outro',
      'pedido_sem_contrato',
      'contrato_ambiguo',
      'cliente_divergente',
      'volume_excedido',
      'embarque_sem_faturamento',
      'embarque_desordenado',
      'lpco_vencido',
      'lpco_excedido',
    ]
    app.save(div)

    // 2. pedidos: o que veio do Omie e o que o humano confirmou
    const pedidos = app.findCollectionByNameOrId('pedidos')
    const fp = pedidos.fields
    if (!fp.getByName('casamento_estado')) {
      fp.add(
        new SelectField({
          name: 'casamento_estado',
          maxSelect: 1,
          values: ['unico', 'ambiguo', 'nao_encontrado', 'vazio'],
        }),
      )
    }
    if (!fp.getByName('casamento_motivo'))
      fp.add(new TextField({ name: 'casamento_motivo', max: 500 }))
    if (!fp.getByName('contrato_confirmado_por'))
      fp.add(new TextField({ name: 'contrato_confirmado_por', max: 120 }))
    if (!fp.getByName('contrato_confirmado_em'))
      fp.add(new DateField({ name: 'contrato_confirmado_em' }))
    if (!fp.getByName('volume_faturado')) fp.add(new NumberField({ name: 'volume_faturado' }))
    if (!fp.getByName('volume_faturado_calculado'))
      fp.add(new DateField({ name: 'volume_faturado_calculado' }))
    if (!fp.getByName('notas_count'))
      fp.add(new NumberField({ name: 'notas_count', onlyInt: true }))
    app.save(pedidos)

    // 3. embarques: entidade própria (um filho pode ter N contêineres)
    if (!achar('embarques')) {
      app.save(
        new Collection({
          name: 'embarques',
          type: 'base',
          listRule: "@request.auth.id != ''",
          viewRule: "@request.auth.id != ''",
          createRule: "@request.auth.role = 'operador' || @request.auth.role = 'admin'",
          updateRule: "@request.auth.role = 'operador' || @request.auth.role = 'admin'",
          deleteRule: null,
          fields: [
            {
              name: 'contrato_id',
              type: 'relation',
              collectionId: 'pbc_3710136708',
              maxSelect: 1,
              required: true,
            },
            { name: 'container', type: 'text', max: 40, required: true },
            { name: 'tipo', type: 'select', maxSelect: 1, values: ['EXPORTACAO', 'IMPORTACAO'] },
            { name: 'booking', type: 'text', max: 60 },
            { name: 'bl_numero', type: 'text', max: 40 },
            { name: 'cia_maritima', type: 'text', max: 120 },
            { name: 'navio', type: 'text', max: 120 },
            { name: 'viagem', type: 'text', max: 40 },
            { name: 'terminal', type: 'text', max: 60 },
            { name: 'porto_origem', type: 'text', max: 80 },
            { name: 'porto_destino', type: 'text', max: 80 },
            { name: 'data_container_porto', type: 'date' },
            { name: 'data_embarque', type: 'date' },
            { name: 'data_chegada_destino', type: 'date' },
            {
              name: 'etapa',
              type: 'select',
              maxSelect: 1,
              values: [
                'aguardando_booking',
                'aguardando_container',
                'container_no_porto',
                'em_transito',
                'navio_no_destino',
              ],
            },
            {
              name: 'fonte',
              type: 'select',
              maxSelect: 1,
              values: ['api_terminal', 'assistido', 'planilha'],
            },
            { name: 'fonte_em', type: 'date' },
            { name: 'observacao', type: 'text', max: 500 },
            { name: 'eventos_brutos', type: 'json', maxSize: 200000 },
            { name: 'created', type: 'autodate', onCreate: true, onUpdate: false },
            { name: 'updated', type: 'autodate', onCreate: true, onUpdate: true },
          ],
        }),
      )
    }
    const emb = achar('embarques')
    const idx = emb.indexes || []
    if (!idx.some((i) => String(i).includes('idx_embarque_contrato_container'))) {
      emb.indexes = [
        ...idx,
        'CREATE UNIQUE INDEX idx_embarque_contrato_container ON embarques (contrato_id, container)',
        'CREATE INDEX idx_embarque_container ON embarques (container)',
        'CREATE INDEX idx_embarque_etapa ON embarques (etapa)',
      ]
      app.save(emb)
    }

    // 4. execuções do coletor do terminal ("rodou" precisa de prova)
    if (!achar('execucoes_terminal')) {
      app.save(
        new Collection({
          name: 'execucoes_terminal',
          type: 'base',
          listRule: "@request.auth.role = 'operador' || @request.auth.role = 'admin'",
          viewRule: "@request.auth.role = 'operador' || @request.auth.role = 'admin'",
          createRule: null,
          updateRule: null,
          deleteRule: null,
          fields: [
            { name: 'terminal', type: 'text', max: 40, required: true },
            { name: 'unidade', type: 'text', max: 40 },
            { name: 'iniciado_em', type: 'date' },
            { name: 'terminado_em', type: 'date' },
            {
              name: 'resultado',
              type: 'select',
              maxSelect: 1,
              values: ['ok', 'erro', 'bloqueado'],
            },
            { name: 'periodo_inicio', type: 'text', max: 40 },
            { name: 'periodo_fim', type: 'text', max: 40 },
            { name: 'eventos_lidos', type: 'number', onlyInt: true },
            { name: 'containers_encontrados', type: 'number', onlyInt: true },
            { name: 'containers_casados', type: 'number', onlyInt: true },
            { name: 'embarques_criados', type: 'number', onlyInt: true },
            { name: 'embarques_atualizados', type: 'number', onlyInt: true },
            { name: 'nao_reconhecidos', type: 'number', onlyInt: true },
            { name: 'erro', type: 'text', max: 1000 },
            { name: 'sem_credencial', type: 'bool' },
            { name: 'acao', type: 'text', max: 300 },
            { name: 'created', type: 'autodate', onCreate: true, onUpdate: false },
            { name: 'updated', type: 'autodate', onCreate: true, onUpdate: true },
          ],
        }),
      )
    }

    // 5. contratos: LPCO em enum + espelho do embarque principal
    const contratos = app.findCollectionByNameOrId('contratos')
    const fc = contratos.fields
    if (!fc.getByName('lpco_situacao')) {
      fc.add(
        new SelectField({
          name: 'lpco_situacao',
          maxSelect: 1,
          values: [
            'nao_protocolado',
            'protocolado',
            'em_analise',
            'exigencia',
            'deferido',
            'indeferido',
            'cancelado',
          ],
        }),
      )
    }
    if (!fc.getByName('lpco_quantidade')) fc.add(new NumberField({ name: 'lpco_quantidade' }))
    if (!fc.getByName('lpco_exigencia')) fc.add(new TextField({ name: 'lpco_exigencia', max: 500 }))
    if (!fc.getByName('lpco_atualizado_em')) fc.add(new DateField({ name: 'lpco_atualizado_em' }))
    if (!fc.getByName('embarque_principal_id')) {
      fc.add(
        new RelationField({ name: 'embarque_principal_id', collectionId: emb.id, maxSelect: 1 }),
      )
    }
    app.save(contratos)

    // 6. tipos de despesa reais do Omie (print de 29/10/2026)
    // `tipos_despesa` tem nome (único), categoria_omie, recorrencia, base_calculo.
    const tipos = app.findCollectionByNameOrId('tipos_despesa')
    const jaTem = new Set(
      app.findRecordsByFilter('tipos_despesa', '', '', 200, 0).map((r) => r.getString('nome')),
    )
    const lista = [
      ['EXPORT Despachante', 'por_processo', 'valor_informado'],
      ['EXPORT Fretes Containers', 'por_conteiner', 'por_conteiner'],
      ['EXPORT Scanner', 'por_conteiner', 'por_conteiner'],
      ['EXPORT Taxas Locais', 'por_embarque', 'valor_informado'],
      ['EXPORT Taxa CITES (Ibama)', 'por_processo', 'valor_informado'],
      ['EXPORT Certificado de Origem', 'por_processo', 'valor_informado'],
      ['EXPORT Expurgo/Fumigação', 'por_conteiner', 'por_conteiner'],
      ['EXPORT Edição Contrato Câmbio e Liquidação', 'por_processo', 'valor_informado'],
      ['EXPORT Remessa Emissão Ordem de Pagamento', 'por_processo', 'valor_informado'],
    ]
    for (const [nome, recorrencia, base] of lista) {
      if (jaTem.has(nome)) continue
      const r = new Record(tipos)
      r.set('nome', nome)
      r.set('categoria_omie', 'Despesas com Exportação')
      r.set('recorrencia', recorrencia)
      r.set('base_calculo', base)
      r.set('ativo', true)
      app.save(r)
    }
  },
  (app) => {
    const emb = achar('embarques')
    if (emb) app.delete(emb)
    const exec = achar('execucoes_terminal')
    if (exec) app.delete(exec)
    const pedidos = app.findCollectionByNameOrId('pedidos')
    const fp = pedidos.fields
    for (const nome of [
      'casamento_estado',
      'casamento_motivo',
      'contrato_confirmado_por',
      'contrato_confirmado_em',
      'volume_faturado',
      'volume_faturado_calculado',
      'notas_count',
    ]) {
      const f = fp.getByName(nome)
      if (f) fp.remove(f)
    }
    app.save(pedidos)
  },
)
