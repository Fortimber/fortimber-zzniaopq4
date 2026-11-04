// F2 — o que a sugestão precisa saber sobre o pedido (04/11/2026)
//
// A sugestão casa por cliente + volume + espécie. Mas `pedidos` só guardava
// dados de vínculo: não tinha CLIENTE, nem DESCRIÇÃO DE PRODUTO, nem VOLUME,
// nem DATA DO PEDIDO.
//
// Sem esses campos a sugestão não tem com o que comparar — e o pior sintoma
// seria silencioso: todo pedido cairia em "sem candidato" e alguém concluiria
// que não há contrato correspondente, quando na verdade o dado nunca entrou.
//
// Também guarda a sugestão em si (score + motivos), porque a tela precisa
// mostrar POR QUE o sistema achou que era aquele contrato. Uma sugestão sem
// justificativa é indistinguível de um chute, e ninguém confirma no escuro.
migrate(
  (app) => {
    const pedidos = app.findCollectionByNameOrId('pedidos')
    const f = pedidos.fields

    // ---- o que vem do Omie e alimenta a sugestão ----
    // cliente já existe como cliente_nome (vindo da ingestão); não recria.
    if (!f.getByName('descricao_produto')) {
      f.add(new TextField({ name: 'descricao_produto', max: 500 }))
    }
    if (!f.getByName('especie_pedido')) {
      // a espécie extraída da descrição, para não reprocessar a cada consulta
      f.add(new TextField({ name: 'especie_pedido', max: 120 }))
    }
    if (!f.getByName('volume_pedido')) {
      // o volume do PEDIDO (o que ele pediu), distinto de volume_faturado
      // (o que as notas efetivamente faturaram)
      f.add(new NumberField({ name: 'volume_pedido' }))
    }
    if (!f.getByName('data_pedido')) {
      // data de previsão/emissão do pedido — usada na janela do contrato
      f.add(new DateField({ name: 'data_pedido' }))
    }
    if (!f.getByName('porto_embarque')) {
      f.add(new TextField({ name: 'porto_embarque', max: 80 }))
    }

    // ---- a sugestão (nunca o vínculo) ----
    if (!f.getByName('sugestao_contrato_id')) {
      f.add(
        new RelationField({
          name: 'sugestao_contrato_id',
          collectionId: 'pbc_3710136708',
          maxSelect: 1,
        }),
      )
    }
    if (!f.getByName('sugestao_score')) {
      // 0 a 1 — a tela mostra em %
      f.add(new NumberField({ name: 'sugestao_score' }))
    }
    if (!f.getByName('sugestao_motivo')) {
      f.add(new TextField({ name: 'sugestao_motivo', max: 500 }))
    }
    if (!f.getByName('sugestao_em')) {
      f.add(new DateField({ name: 'sugestao_em' }))
    }
    // rejeição registrada: se o humano recusou a sugestão, ela não volta
    if (!f.getByName('sugestao_rejeitada_em')) {
      f.add(new DateField({ name: 'sugestao_rejeitada_em' }))
    }
    if (!f.getByName('sugestao_rejeitada_por')) {
      f.add(new TextField({ name: 'sugestao_rejeitada_por', max: 120 }))
    }

    app.save(pedidos)

    const idx = pedidos.indexes || []
    if (!idx.some((i) => String(i).includes('idx_pedido_sugestao'))) {
      pedidos.indexes = [
        ...idx,
        'CREATE INDEX idx_pedido_sugestao ON pedidos (sugestao_score)',
        'CREATE INDEX idx_pedido_cliente ON pedidos (cliente_nome)',
      ]
      app.save(pedidos)
    }
  },
  (app) => {
    const pedidos = app.findCollectionByNameOrId('pedidos')
    const f = pedidos.fields
    for (const nome of [
      'descricao_produto',
      'especie_pedido',
      'volume_pedido',
      'data_pedido',
      'porto_embarque',
      'sugestao_contrato_id',
      'sugestao_score',
      'sugestao_motivo',
      'sugestao_em',
      'sugestao_rejeitada_em',
      'sugestao_rejeitada_por',
    ]) {
      const campo = f.getByName(nome)
      if (campo) f.remove(campo)
    }
    app.save(pedidos)
  },
)
