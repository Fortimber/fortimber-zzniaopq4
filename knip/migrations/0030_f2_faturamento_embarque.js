// F2 — Faturamento e embarque (04/11/2026)
//
// Fecha o ciclo do contrato: o pedido do Omie reencontra o contrato pelo código
// que o financeiro digitou no "Nº do Pedido do Cliente", e o embarque ganha
// identidade (o contêiner) e fatos datados.
//
// IMPORTANTE (armadilha já paga): `$app` NÃO existe em migrations. Usar
// `app.findCollectionByNameOrId` / `app.save` / `app.findRecordsByFilter`.
//
// Idempotência: `fields.getByName` NÃO lança quando o campo falta — ele devolve
// undefined. Por isso a checagem é por `if (!fields.getByName(...))`, nunca por
// try/catch.
migrate(
  (app) => {
    // =====================================================================
    // 1. novos tipos de divergência (a fila precisa nomear o que aconteceu)
    // =====================================================================
    const div = app.findCollectionByNameOrId('divergencias')
    const campoOrigem = div.fields.getByName('origem')
    campoOrigem.values = [
      'os_sem_contrato',
      'despesa_sem_nf',
      'valor_divergente',
      'fonte_ausente',
      'outro',
      // faturamento
      'pedido_sem_contrato',
      'contrato_ambiguo',
      'cliente_divergente',
      'volume_excedido',
      // embarque
      'embarque_sem_faturamento',
      'embarque_desordenado',
      // lpco
      'lpco_vencido',
      'lpco_excedido',
    ]
    app.save(div)

    // =====================================================================
    // 2. pedidos: o que veio do Omie e o que o humano confirmou
    // =====================================================================
    const pedidos = app.findCollectionByNameOrId('pedidos')
    const fp = pedidos.fields

    if (!fp.getByName('casamento_estado')) {
      fp.add(
        new SelectField({
          name: 'casamento_estado',
          maxSelect: 1,
          values: ['unico', 'ambiguo', 'nao_encontrado', 'vazio'],
          required: false,
        }),
      )
    }
    if (!fp.getByName('casamento_motivo')) {
      fp.add(new TextField({ name: 'casamento_motivo', max: 500, required: false }))
    }
    if (!fp.getByName('contrato_confirmado_por')) {
      fp.add(new TextField({ name: 'contrato_confirmado_por', max: 120, required: false }))
    }
    if (!fp.getByName('contrato_confirmado_em')) {
      fp.add(new DateField({ name: 'contrato_confirmado_em', required: false }))
    }
    if (!fp.getByName('volume_faturado')) {
      fp.add(new NumberField({ name: 'volume_faturado', required: false }))
    }
    if (!fp.getByName('volume_faturado_calculado')) {
      // quando o cálculo foi feito — permite saber se envelheceu
      fp.add(new DateField({ name: 'volume_faturado_calculado', required: false }))
    }
    if (!fp.getByName('notas_count')) {
      fp.add(new NumberField({ name: 'notas_count', onlyInt: true, required: false }))
    }
    app.save(pedidos)

    // =====================================================================
    // 3. embarques: entidade própria, porque um contrato pode ter N
    // =====================================================================
    // A planilha guarda UM container/booking por contrato. A realidade é que
    // o filho pode embarcar em mais de um contêiner, e um contêiner pode
    // carregar mais de um contrato. Por isso a entidade separada — mas os
    // campos do contrato continuam existindo como ESPELHO do embarque
    // principal, para não quebrar a tela que já lê dali.
    if (!app.findCollectionByNameOrId('embarques')) {
      const embarques = new Collection({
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
          {
            name: 'tipo',
            type: 'select',
            maxSelect: 1,
            values: ['EXPORTACAO', 'IMPORTACAO'],
            required: false,
          },
          { name: 'booking', type: 'text', max: 60, required: false },
          { name: 'bl_numero', type: 'text', max: 40, required: false },
          { name: 'cia_maritima', type: 'text', max: 120, required: false },
          { name: 'navio', type: 'text', max: 120, required: false },
          { name: 'viagem', type: 'text', max: 40, required: false },
          { name: 'terminal', type: 'text', max: 60, required: false },
          { name: 'porto_origem', type: 'text', max: 80, required: false },
          { name: 'porto_destino', type: 'text', max: 80, required: false },
          { name: 'data_container_porto', type: 'date', required: false },
          { name: 'data_embarque', type: 'date', required: false },
          { name: 'data_chegada_destino', type: 'date', required: false },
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
            required: false,
          },
          {
            name: 'fonte',
            type: 'select',
            maxSelect: 1,
            values: ['api_terminal', 'assistido', 'planilha'],
            required: false,
          },
          { name: 'fonte_em', type: 'date', required: false },
          { name: 'observacao', type: 'text', max: 500, required: false },
          // guarda o payload cru do terminal, para auditoria e reprocessamento
          { name: 'eventos_brutos', type: 'json', maxSize: 200000, required: false },
          { name: 'created', type: 'autodate', onCreate: true, onUpdate: false },
          { name: 'updated', type: 'autodate', onCreate: true, onUpdate: true },
        ],
      })
      app.save(embarques)
    }

    // índices: um contrato pode ter N contêineres, mas não o mesmo duas vezes
    const emb = app.findCollectionByNameOrId('embarques')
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

    // =====================================================================
    // 4. execuções do coletor do terminal (mesma disciplina do Omie)
    // =====================================================================
    // Sem isto, "o coletor rodou" é uma afirmação sem prova. Com isto, cada
    // execução tem início, fim, o que leu, o que aceitou e o que rejeitou.
    if (!app.findCollectionByNameOrId('execucoes_terminal')) {
      const exec = new Collection({
        name: 'execucoes_terminal',
        type: 'base',
        listRule: "@request.auth.role = 'operador' || @request.auth.role = 'admin'",
        viewRule: "@request.auth.role = 'operador' || @request.auth.role = 'admin'",
        createRule: null,
        updateRule: null,
        deleteRule: null,
        fields: [
          { name: 'terminal', type: 'text', max: 40, required: true },
          { name: 'unidade', type: 'text', max: 40, required: false },
          { name: 'iniciado_em', type: 'date', required: false },
          { name: 'terminado_em', type: 'date', required: false },
          {
            name: 'resultado',
            type: 'select',
            maxSelect: 1,
            values: ['ok', 'erro', 'bloqueado'],
            required: false,
          },
          { name: 'periodo_inicio', type: 'text', max: 40, required: false },
          { name: 'periodo_fim', type: 'text', max: 40, required: false },
          { name: 'eventos_lidos', type: 'number', onlyInt: true, required: false },
          { name: 'containers_encontrados', type: 'number', onlyInt: true, required: false },
          { name: 'containers_casados', type: 'number', onlyInt: true, required: false },
          { name: 'embarques_criados', type: 'number', onlyInt: true, required: false },
          { name: 'embarques_atualizados', type: 'number', onlyInt: true, required: false },
          { name: 'nao_reconhecidos', type: 'number', onlyInt: true, required: false },
          { name: 'erro', type: 'text', max: 1000, required: false },
          // "sem credencial" é diferente de "coletou zero" — e isso fica gravado
          { name: 'sem_credencial', type: 'bool', required: false },
          { name: 'acao', type: 'text', max: 300, required: false },
          { name: 'created', type: 'autodate', onCreate: true, onUpdate: false },
          { name: 'updated', type: 'autodate', onCreate: true, onUpdate: true },
        ],
      })
      app.save(exec)
    }

    // =====================================================================
    // 5. contratos: campos de LPCO que faltavam e o espelho do principal
    // =====================================================================
    const contratos = app.findCollectionByNameOrId('contratos')
    const fc = contratos.fields

    // situação do LPCO em enum (hoje é texto livre de 40 chars, e texto livre
    // não permite filtrar "quem está em exigência" com segurança)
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
          required: false,
        }),
      )
    }
    if (!fc.getByName('lpco_quantidade')) {
      fc.add(new NumberField({ name: 'lpco_quantidade', required: false }))
    }
    if (!fc.getByName('lpco_exigencia')) {
      fc.add(new TextField({ name: 'lpco_exigencia', max: 500, required: false }))
    }
    if (!fc.getByName('lpco_atualizado_em')) {
      fc.add(new DateField({ name: 'lpco_atualizado_em', required: false }))
    }
    // espelho do embarque principal (mantém a tela atual funcionando)
    if (!fc.getByName('embarque_principal_id')) {
      fc.add(
        new RelationField({
          name: 'embarque_principal_id',
          collectionId: emb.id,
          maxSelect: 1,
          required: false,
        }),
      )
    }
    app.save(contratos)

    // =====================================================================
    // 6. tipos de despesa do embarque (para a margem não ficar cega)
    // =====================================================================
    // Os tipos reais que o financeiro usa no Omie (print de 29/10/2026).
    // Estão na lista de projetos da conta a pagar; aqui ganham nome próprio
    // para o cálculo de margem não depender de string livre.
    //
    // NOTA: `tipos_despesa` NÃO tem campo `codigo` nem `escopo` — tem `nome`
    // (único), `categoria_omie`, `recorrencia` e `base_calculo`.
    const tipos = app.findCollectionByNameOrId('tipos_despesa')
    const existentes = app.findRecordsByFilter('tipos_despesa', '', '', 200, 0)
    const jaTem = new Set(existentes.map((r) => r.getString('nome')))

    const tiposEmbarque = [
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

    for (const [nome, recorrencia, base] of tiposEmbarque) {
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
    // reversão: as collections criadas e os campos de pedidos
    const emb = app.findCollectionByNameOrId('embarques')
    if (emb) app.delete(emb)
    const exec = app.findCollectionByNameOrId('execucoes_terminal')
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
