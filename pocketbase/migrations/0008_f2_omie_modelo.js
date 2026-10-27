// F2 — Conector Omie: modelo canônico de nota fiscal, despesa e recebimento
// (SPEC-F2-01 v5). Âncora = NF (contrato 1:N NFs). Despesa liga-se à NF por
// projeto (confiável) ou código de integração; texto livre NUNCA é vínculo.
// RLS: leitura autenticada; escrita só via hook/superuser (mesmo padrão F1).
migrate(
  (app) => {
    // ---------- notas_fiscais ----------
    const nf = new Collection({
      name: 'notas_fiscais',
      type: 'base',
      listRule: "@request.auth.id != ''",
      viewRule: "@request.auth.id != ''",
      createRule: null,
      updateRule: null,
      deleteRule: null,
      fields: [
        {
          name: 'contrato_id',
          type: 'relation',
          required: true,
          collectionId: 'pbc_3710136708',
          cascadeDelete: false,
          maxSelect: 1,
        },
        { name: 'numero_nf', type: 'text', required: true },
        { name: 'serie', type: 'text' },
        { name: 'valor', type: 'number' },
        { name: 'valor_liquido', type: 'number' },
        { name: 'data_emissao', type: 'date' },
        {
          name: 'status',
          type: 'select',
          values: ['emitida', 'cancelada', 'pendente'],
          maxSelect: 1,
        },
        { name: 'os_omie', type: 'number' },
        { name: 'numero_os', type: 'text' },
        { name: 'codigo_integracao_os', type: 'text' },
        { name: 'projeto_omie', type: 'number' },
        {
          name: 'vinculo_os',
          type: 'select',
          values: ['convencao', 'associado', 'sem_vinculo'],
          maxSelect: 1,
        },
        { name: 'motivo_vinculo', type: 'text' },
        { name: 'created', type: 'autodate', onCreate: true, onUpdate: false },
        { name: 'updated', type: 'autodate', onCreate: true, onUpdate: true },
      ],
      indexes: [
        'CREATE UNIQUE INDEX idx_nf_contrato_numero ON notas_fiscais (contrato_id, numero_nf, serie)',
        'CREATE INDEX idx_nf_vinculo ON notas_fiscais (vinculo_os)',
        'CREATE INDEX idx_nf_os ON notas_fiscais (os_omie)',
      ],
    })
    app.save(nf)
    const nfId = app.findCollectionByNameOrId('notas_fiscais').id

    // ---------- recebimentos ----------
    const rec = new Collection({
      name: 'recebimentos',
      type: 'base',
      listRule: "@request.auth.id != ''",
      viewRule: "@request.auth.id != ''",
      createRule: null,
      updateRule: null,
      deleteRule: null,
      fields: [
        {
          name: 'nota_fiscal_id',
          type: 'relation',
          required: true,
          collectionId: nfId,
          cascadeDelete: true,
          maxSelect: 1,
        },
        { name: 'valor', type: 'number' },
        { name: 'data', type: 'date' },
        { name: 'conta_corrente_omie', type: 'number' },
        { name: 'codigo_baixa_omie', type: 'number' },
        { name: 'codigo_baixa_integracao', type: 'text' },
        { name: 'conciliado', type: 'bool' },
        { name: 'created', type: 'autodate', onCreate: true, onUpdate: false },
        { name: 'updated', type: 'autodate', onCreate: true, onUpdate: true },
      ],
      indexes: ['CREATE UNIQUE INDEX idx_receb_baixa ON recebimentos (codigo_baixa_omie)'],
    })
    app.save(rec)

    // ---------- tipos_despesa (catálogo extensível) ----------
    const tp = new Collection({
      name: 'tipos_despesa',
      type: 'base',
      listRule: "@request.auth.id != ''",
      viewRule: "@request.auth.id != ''",
      createRule: null,
      updateRule: null,
      deleteRule: null,
      fields: [
        { name: 'nome', type: 'text', required: true },
        { name: 'categoria_omie', type: 'text' },
        { name: 'fornecedor_padrao', type: 'text' },
        {
          name: 'recorrencia',
          type: 'select',
          values: ['por_processo', 'por_embarque', 'por_conteiner', 'mensal', 'semanal'],
          maxSelect: 1,
        },
        {
          name: 'base_calculo',
          type: 'select',
          values: ['valor_informado', 'por_conteiner', 'rateio_nfs_mes'],
          maxSelect: 1,
        },
        { name: 'ativo', type: 'bool' },
        { name: 'created', type: 'autodate', onCreate: true, onUpdate: false },
        { name: 'updated', type: 'autodate', onCreate: true, onUpdate: true },
      ],
      indexes: ['CREATE UNIQUE INDEX idx_tipo_despesa_nome ON tipos_despesa (nome)'],
    })
    app.save(tp)
    const tpId = app.findCollectionByNameOrId('tipos_despesa').id

    // ---------- despesas ----------
    const desp = new Collection({
      name: 'despesas',
      type: 'base',
      listRule: "@request.auth.id != ''",
      viewRule: "@request.auth.id != ''",
      createRule: null,
      updateRule: null,
      deleteRule: null,
      fields: [
        {
          name: 'nota_fiscal_id',
          type: 'relation',
          collectionId: nfId,
          cascadeDelete: false,
          maxSelect: 1,
        },
        {
          name: 'tipo_despesa_id',
          type: 'relation',
          collectionId: tpId,
          cascadeDelete: false,
          maxSelect: 1,
        },
        { name: 'valor', type: 'number' },
        { name: 'vencimento', type: 'date' },
        { name: 'data_pagamento', type: 'date' },
        {
          name: 'status',
          type: 'select',
          values: ['emaberto', 'pago', 'parcial', 'cancelado', 'atrasado'],
          maxSelect: 1,
        },
        { name: 'fornecedor_omie', type: 'number' },
        { name: 'categoria_omie', type: 'text' },
        { name: 'projeto_omie', type: 'number' },
        { name: 'codigo_lancamento_omie', type: 'number' },
        { name: 'codigo_lancamento_integracao', type: 'text' },
        {
          name: 'origem_vinculo',
          type: 'select',
          values: ['projeto', 'integracao', 'texto_nao_confiavel'],
          maxSelect: 1,
        },
        { name: 'observacao_original', type: 'text' },
        { name: 'created', type: 'autodate', onCreate: true, onUpdate: false },
        { name: 'updated', type: 'autodate', onCreate: true, onUpdate: true },
      ],
      indexes: [
        'CREATE UNIQUE INDEX idx_desp_lanc_omie ON despesas (codigo_lancamento_omie)',
        'CREATE INDEX idx_desp_nf ON despesas (nota_fiscal_id)',
        'CREATE INDEX idx_desp_vinculo ON despesas (origem_vinculo)',
      ],
    })
    app.save(desp)

    // ---------- projetos_omie (espelho) ----------
    const pr = new Collection({
      name: 'projetos_omie',
      type: 'base',
      listRule: "@request.auth.id != ''",
      viewRule: "@request.auth.id != ''",
      createRule: null,
      updateRule: null,
      deleteRule: null,
      fields: [
        { name: 'codigo', type: 'number', required: true },
        { name: 'cod_int', type: 'text', required: true },
        { name: 'nome', type: 'text' },
        {
          name: 'nota_fiscal_id',
          type: 'relation',
          collectionId: nfId,
          cascadeDelete: false,
          maxSelect: 1,
        },
        { name: 'created', type: 'autodate', onCreate: true, onUpdate: false },
        { name: 'updated', type: 'autodate', onCreate: true, onUpdate: true },
      ],
      indexes: [
        'CREATE UNIQUE INDEX idx_proj_codigo ON projetos_omie (codigo)',
        'CREATE UNIQUE INDEX idx_proj_codint ON projetos_omie (cod_int)',
      ],
    })
    app.save(pr)

    // ---------- execucoes_omie (trilha de toda chamada) ----------
    const ex = new Collection({
      name: 'execucoes_omie',
      type: 'base',
      listRule: "@request.auth.id != ''",
      viewRule: "@request.auth.id != ''",
      createRule: null,
      updateRule: null,
      deleteRule: null,
      fields: [
        { name: 'metodo', type: 'text', required: true },
        { name: 'endpoint', type: 'text' },
        { name: 'direcao', type: 'select', values: ['leitura', 'escrita'], maxSelect: 1 },
        { name: 'iniciado_em', type: 'date' },
        { name: 'finalizado_em', type: 'date' },
        { name: 'resultado', type: 'select', values: ['ok', 'erro', 'bloqueado'], maxSelect: 1 },
        { name: 'registros_lidos', type: 'number' },
        { name: 'registros_aceitos', type: 'number' },
        { name: 'registros_rejeitados', type: 'number' },
        { name: 'mensagem_erro', type: 'text' },
        { name: 'chave_afetada', type: 'text' },
        { name: 'created', type: 'autodate', onCreate: true, onUpdate: false },
        { name: 'updated', type: 'autodate', onCreate: true, onUpdate: true },
      ],
      indexes: [
        'CREATE INDEX idx_exec_metodo ON execucoes_omie (metodo, created)',
        'CREATE INDEX idx_exec_resultado ON execucoes_omie (resultado)',
      ],
    })
    app.save(ex)

    // ---------- divergencias (fila de revisão humana) ----------
    const dv = new Collection({
      name: 'divergencias',
      type: 'base',
      listRule: "@request.auth.id != ''",
      viewRule: "@request.auth.id != ''",
      createRule: null,
      updateRule: "@request.auth.id != ''",
      deleteRule: null,
      fields: [
        {
          name: 'origem',
          type: 'select',
          values: [
            'os_sem_contrato',
            'despesa_sem_nf',
            'valor_divergente',
            'fonte_ausente',
            'outro',
          ],
          maxSelect: 1,
          required: true,
        },
        { name: 'referencia', type: 'text' },
        { name: 'descricao', type: 'text', required: true },
        {
          name: 'estado',
          type: 'select',
          values: ['aberta', 'em_analise', 'resolvida', 'ignorada'],
          maxSelect: 1,
        },
        { name: 'resolucao', type: 'text' },
        { name: 'resolvido_por', type: 'text' },
        { name: 'resolvido_em', type: 'date' },
        { name: 'valor_envolvido', type: 'number' },
        { name: 'created', type: 'autodate', onCreate: true, onUpdate: false },
        { name: 'updated', type: 'autodate', onCreate: true, onUpdate: true },
      ],
      indexes: ['CREATE INDEX idx_div_estado ON divergencias (estado, origem)'],
    })
    app.save(dv)
  },
  (app) => {
    for (const nome of [
      'divergencias',
      'execucoes_omie',
      'projetos_omie',
      'despesas',
      'tipos_despesa',
      'recebimentos',
      'notas_fiscais',
    ]) {
      try {
        app.delete(app.findCollectionByNameOrId(nome))
      } catch (_) {}
    }
  },
)
