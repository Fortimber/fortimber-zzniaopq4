// F2 — Desdobramento de contrato: mãe → filhos (decidido 04/11/2026).
//
// O QUE A PLANILHA MOSTRA (BASE_V3, 133 contratos reais):
//   Um contrato de 320 m³ é DESDOBRADO em filhos de ~20 m³. Cada filho tem
//   seu próprio código, romaneio, LPCO, container, NF, BL e câmbio — e seu
//   próprio status. IK26-3263 tem 320 m³ na mãe e 16 filhos somando 296,83.
//   A mãe é o COMPROMISSO; o filho é a EXECUÇÃO.
//
// DECISÕES DO VINICIUS:
//   1. O código do filho é GERADO pelo sistema ("fica com mais governança").
//   2. A mãe PODE ser cancelada com filho ativo ("tem que ter essa
//      flexibilidade") — o sistema avisa, não bloqueia.
//
// POR QUE NÃO 88 COLUNAS NUMA TABELA SÓ:
//   Repetir a planilha seria repetir o problema. Aqui:
//     contratos      = mãe (dados comerciais, que não mudam)
//     contrato_filhos = execução (status, volumes, documentos, embarque)
//   Os 88 campos se distribuem: comercial fica na mãe, execução fica no filho.
migrate(
  (app) => {
    // =====================================================================
    // 1. contratos ganha o que é da MÃE e ainda não existe
    // =====================================================================
    const colContratos = app.findCollectionByNameOrId('contratos')

    const existe = (col, nome) => {
      const campos = col.fields || []
      for (let i = 0; i < campos.length; i++) if (campos[i].name === nome) return true
      return false
    }

    const adicionar = (col, campo) => {
      if (!existe(col, campo.name)) col.fields.add(new Field(campo))
    }

    // identificação comercial (da planilha, colunas B..M)
    adicionar(colContratos, { name: 'local', type: 'text', max: 64 }) // BELÉM / MOJÚ
    adicionar(colContratos, { name: 'representante', type: 'text', max: 120 }) // RODRIGO
    adicionar(colContratos, { name: 'importador', type: 'text', max: 200 }) // GWW HOUTIMPORT
    adicionar(colContratos, { name: 'especie', type: 'text', max: 120 }) // ANGELIM VERMELHA
    adicionar(colContratos, { name: 'produto', type: 'text', max: 120 }) // Serrada / Decking
    adicionar(colContratos, { name: 'm3_contrato', type: 'number' })
    adicionar(colContratos, { name: 'dolar_m3', type: 'number' })
    adicionar(colContratos, { name: 'dolar_contrato', type: 'number' })
    adicionar(colContratos, {
      name: 'certificacao',
      type: 'select',
      values: ['FSC', 'NAO_FSC'],
      maxSelect: 1,
    })
    adicionar(colContratos, {
      name: 'cites',
      type: 'select',
      values: ['CITES', 'NAO_CITES'],
      maxSelect: 1,
    })
    adicionar(colContratos, { name: 'qtde_containers', type: 'number', onlyInt: true })
    adicionar(colContratos, { name: 'obs_diversas', type: 'text', max: 2000 })

    // controle do desdobramento
    adicionar(colContratos, {
      name: 'tipo_contrato',
      type: 'select',
      values: ['mae', 'filho'],
      maxSelect: 1,
    })
    adicionar(colContratos, {
      name: 'contrato_mae_id',
      type: 'relation',
      collectionId: colContratos.id,
      maxSelect: 1,
    })
    adicionar(colContratos, { name: 'medida', type: 'text', max: 120 }) // 53X210, 40X200
    // status numerado da planilha (1..30, 25=cancelado) — preserva o número
    // porque é assim que o time lê e fala ("está em 27")
    adicionar(colContratos, { name: 'status_codigo', type: 'number', onlyInt: true })
    adicionar(colContratos, { name: 'setor_atual', type: 'text', max: 64 })
    adicionar(colContratos, { name: 'responsavel_atual', type: 'text', max: 120 })
    adicionar(colContratos, { name: 'data_status', type: 'date' })
    // onde o filho já foi faturado/embarcado (do filho, não da mãe)
    adicionar(colContratos, { name: 'numero_nf', type: 'text', max: 20 })
    adicionar(colContratos, { name: 'data_nf', type: 'date' })
    adicionar(colContratos, { name: 'm3_nf', type: 'number' })
    adicionar(colContratos, { name: 'valor_nf', type: 'number' })
    adicionar(colContratos, { name: 'cancelado_em', type: 'date' })
    adicionar(colContratos, { name: 'cancelado_por', type: 'text', max: 120 })
    adicionar(colContratos, { name: 'motivo_cancelamento', type: 'text', max: 500 })

    colContratos.indexes = [
      'CREATE UNIQUE INDEX idx_contratos_identidade ON contratos (sistema_origem, id_externo, revisao)',
      'CREATE UNIQUE INDEX idx_contratos_codigo ON contratos (codigo)',
      'CREATE INDEX idx_contratos_estado ON contratos (estado_registro)',
      'CREATE INDEX idx_contratos_cliente ON contratos (cliente)',
      'CREATE INDEX idx_contratos_mae ON contratos (contrato_mae_id)',
      'CREATE INDEX idx_contratos_tipo ON contratos (tipo_contrato)',
      'CREATE INDEX idx_contratos_status ON contratos (status_codigo)',
    ]
    app.save(colContratos)

    // =====================================================================
    // 2. PEDIDOS e NOTAS passam a apontar para o FILHO
    // =====================================================================
    // Cada filho tem sua própria NF (medido: NF 618, 619, 620, 621 para os
    // 4 filhos do TP-12223-BC). Então o elo Pedido/NF é com o FILHO.
    const colPedidos = app.findCollectionByNameOrId('pedidos')
    if (!existe(colPedidos, 'contrato_filho_id')) {
      colPedidos.fields.add(
        new Field({
          name: 'contrato_filho_id',
          type: 'relation',
          collectionId: colContratos.id,
          maxSelect: 1,
        }),
      )
      app.save(colPedidos)
    }

    // =====================================================================
    // 3. Regras de acesso
    // =====================================================================
    // Leitura: autenticado. Escrita: só operador/admin (é cadastro de negócio,
    // não dado de carga). Ninguém apaga contrato pela API — cancelar é estado,
    // não exclusão: a planilha real tem contrato cancelado que continua lá.
    const colDepois = app.findCollectionByNameOrId('contratos')
    colDepois.listRule = "@request.auth.id != ''"
    colDepois.viewRule = "@request.auth.id != ''"
    colDepois.createRule =
      "@request.auth.id != '' && (@request.auth.role = 'operador' || @request.auth.role = 'admin')"
    colDepois.updateRule =
      "@request.auth.id != '' && (@request.auth.role = 'operador' || @request.auth.role = 'admin')"
    colDepois.deleteRule = null // cancelar ≠ apagar
    app.save(colDepois)
  },
  (app) => {
    // rollback: remove só os campos criados aqui
    try {
      const col = app.findCollectionByNameOrId('contratos')
      const manter = (col.fields || []).filter(
        (f) =>
          [
            'local',
            'representante',
            'importador',
            'especie',
            'produto',
            'm3_contrato',
            'dolar_m3',
            'dolar_contrato',
            'certificacao',
            'cites',
            'qtde_containers',
            'obs_diversas',
            'tipo_contrato',
            'contrato_mae_id',
            'medida',
            'status_codigo',
            'setor_atual',
            'responsavel_atual',
            'data_status',
            'numero_nf',
            'data_nf',
            'm3_nf',
            'valor_nf',
            'cancelado_em',
            'cancelado_por',
            'motivo_cancelamento',
          ].indexOf(f.name) < 0,
      )
      col.fields = manter
      col.createRule = null
      col.updateRule = null
      app.save(col)
    } catch (_) {}
  },
)
