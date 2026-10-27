// F2 — carga inicial do catálogo de tipos de despesa (SPEC-F2-01 v5 §5).
// Os 7 tipos mapeados no fluxo de exportação. `categoria_omie` fica VAZIO de
// propósito: cada tipo só opera depois que o financeiro criar a categoria
// correspondente no Omie (cadastro pendente = bloqueio explícito, nunca chute).
migrate(
  (app) => {
    const col = app.findCollectionByNameOrId('tipos_despesa')
    const tipos = [
      {
        nome: 'Taxa da LPCO',
        fornecedor_padrao: 'despachante',
        recorrencia: 'por_processo',
        base_calculo: 'valor_informado',
      },
      {
        nome: 'Taxas locais do embarque',
        fornecedor_padrao: 'despachante',
        recorrencia: 'por_embarque',
        base_calculo: 'valor_informado',
      },
      {
        nome: 'Taxas do terminal',
        fornecedor_padrao: 'santos-brasil',
        recorrencia: 'por_conteiner',
        base_calculo: 'valor_informado',
      },
      {
        nome: 'Taxas adicionais (fitossanitário, Ibama, movimentação)',
        fornecedor_padrao: 'santos-brasil',
        recorrencia: 'por_conteiner',
        base_calculo: 'valor_informado',
      },
      {
        nome: 'Certificados',
        fornecedor_padrao: '',
        recorrencia: 'por_processo',
        base_calculo: 'valor_informado',
      },
      {
        nome: 'Despachante mensal',
        fornecedor_padrao: 'despachante',
        recorrencia: 'mensal',
        base_calculo: 'rateio_nfs_mes',
      },
      {
        nome: 'Frete',
        fornecedor_padrao: 'transportador',
        recorrencia: 'semanal',
        base_calculo: 'por_conteiner',
      },
    ]
    for (const t of tipos) {
      let existente = null
      try {
        existente = app.findFirstRecordByData('tipos_despesa', 'nome', t.nome)
      } catch (_) {
        existente = null
      }
      const rec = existente || new Record(col)
      rec.set('nome', t.nome)
      rec.set('fornecedor_padrao', t.fornecedor_padrao)
      rec.set('recorrencia', t.recorrencia)
      rec.set('base_calculo', t.base_calculo)
      rec.set('ativo', true)
      app.save(rec)
    }
  },
  (app) => {
    for (const nome of [
      'Taxa da LPCO',
      'Taxas locais do embarque',
      'Taxas do terminal',
      'Taxas adicionais (fitossanitário, Ibama, movimentação)',
      'Certificados',
      'Despachante mensal',
      'Frete',
    ]) {
      try {
        app.delete(app.findFirstRecordByData('tipos_despesa', 'nome', nome))
      } catch (_) {}
    }
  },
)
