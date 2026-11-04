// Produção → ROM → CoC → Faturamento (fluxo confirmado 04/11/2026).
//
// O QUE ENTRA AQUI: os dados que provam que a produção aconteceu, e os que a
// cadeia de custódia acrescenta. O controle de produção NÃO vem para cá — ele
// roda no SysApp, que não tem API. O sistema registra o que a produção devolve.
//
// ROM É POR FILHO (decidido por Vinicius): cada contrato filho tem seu próprio
// ROM, seu próprio volume produzido e sua própria CoC. A mãe não tem ROM —
// ela é o compromisso comercial, o filho é a execução.
migrate(
  (app) => {
    const col = app.findCollectionByNameOrId('contratos')
    const existe = (nome) => {
      const campos = col.fields || []
      for (let i = 0; i < campos.length; i++) if (campos[i].name === nome) return true
      return false
    }
    const add = (campo) => {
      if (!existe(campo.name)) col.fields.add(new Field(campo))
    }

    // ---------- ROM (a volta do SysApp) ----------
    add({ name: 'rom', type: 'text', max: 40 })
    add({ name: 'volume_rom', type: 'number' })
    add({ name: 'data_rom', type: 'date' })

    // ---------- CoC (cadeia de custódia) ----------
    add({ name: 'coc', type: 'text', max: 60 })
    add({ name: 'data_coc_despachante', type: 'date' })
    add({ name: 'coc_aprovada', type: 'bool' })
    add({ name: 'autef', type: 'text', max: 40 })

    // ---------- etapa do trecho (derivada, mas gravada para consulta rápida) ----------
    add({
      name: 'etapa_producao',
      type: 'select',
      values: [
        'aguardando_producao',
        'rom_recebido',
        'coc_em_elaboracao',
        'coc_aprovada',
        'faturado',
      ],
      maxSelect: 1,
    })

    // ---------- LPCO / embarque (o que vem depois da CoC) ----------
    add({ name: 'lpco_numero', type: 'text', max: 40 })
    add({ name: 'lpco_protocolo_em', type: 'date' })
    add({ name: 'lpco_validade', type: 'date' })
    add({ name: 'lpco_status', type: 'text', max: 40 })
    add({ name: 'cites_numero', type: 'text', max: 60 })
    add({ name: 'cia_maritima', type: 'text', max: 60 })
    add({ name: 'navio', type: 'text', max: 120 })
    add({ name: 'booking', type: 'text', max: 60 })
    add({ name: 'container', type: 'text', max: 40 })
    add({ name: 'bl_numero', type: 'text', max: 40 })
    add({ name: 'data_embarque', type: 'date' })
    add({ name: 'data_chegada_destino', type: 'date' })

    // ---------- câmbio / financeiro do embarque ----------
    add({ name: 'taxa_cambio', type: 'number' })
    add({ name: 'valor_recebido_brl', type: 'number' })
    add({ name: 'invoice_numero', type: 'text', max: 40 })
    add({ name: 'banco', type: 'text', max: 60 })

    col.indexes = [
      'CREATE UNIQUE INDEX idx_contratos_identidade ON contratos (sistema_origem, id_externo, revisao)',
      'CREATE UNIQUE INDEX idx_contratos_codigo ON contratos (codigo)',
      'CREATE INDEX idx_contratos_estado ON contratos (estado_registro)',
      'CREATE INDEX idx_contratos_cliente ON contratos (cliente)',
      'CREATE INDEX idx_contratos_mae ON contratos (contrato_mae_id)',
      'CREATE INDEX idx_contratos_tipo ON contratos (tipo_contrato)',
      'CREATE INDEX idx_contratos_status ON contratos (status_codigo)',
      'CREATE INDEX idx_contratos_etapa_prod ON contratos (etapa_producao)',
      'CREATE INDEX idx_contratos_rom ON contratos (rom)',
    ]
    app.save(col)

    // ---------- guarda-corpo ----------
    const depois = app.findCollectionByNameOrId('contratos')
    const nomes = (depois.fields || []).map((f) => f.name)
    if (nomes.indexOf('rom') < 0 || nomes.indexOf('coc') < 0) {
      throw new Error('campos de ROM/CoC não foram criados — a tela de produção quebraria')
    }
  },
  (app) => {
    try {
      const col = app.findCollectionByNameOrId('contratos')
      const remover = [
        'rom',
        'volume_rom',
        'data_rom',
        'coc',
        'data_coc_despachante',
        'coc_aprovada',
        'autef',
        'etapa_producao',
        'lpco_numero',
        'lpco_protocolo_em',
        'lpco_validade',
        'lpco_status',
        'cites_numero',
        'cia_maritima',
        'navio',
        'booking',
        'container',
        'bl_numero',
        'data_embarque',
        'data_chegada_destino',
        'taxa_cambio',
        'valor_recebido_brl',
        'invoice_numero',
        'banco',
      ]
      col.fields = (col.fields || []).filter((f) => remover.indexOf(f.name) < 0)
      app.save(col)
    } catch (_) {}
  },
)
