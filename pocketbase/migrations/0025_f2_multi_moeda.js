// F2 — Multi-moeda no contrato (pedido do Vinicius, 04/11/2026).
//
// O NEGÓCIO: exportam em dólar E em euro, e podem existir outras moedas.
// Um contrato pode ter valor em mais de uma moeda ao mesmo tempo — venda em
// EUR, frete em USD, taxas locais em BRL. É o caso real de um contrato de
// exportação.
//
// POR QUE UMA COLLECTION SEPARADA E NÃO CAMPOS FIXOS:
//   `valor_usd`, `valor_eur`, `valor_brl` funcionaria até aparecer o iene.
//   Uma linha por moeda aguenta qualquer moeda nova sem migration.
//
// O QUE ISSO IMPEDE: somar valores de moedas diferentes. Com uma linha por
// moeda, não existe campo único onde "R$ 10.000 + US$ 10.000 = 20.000" caiba.
migrate(
  (app) => {
    // ---------- collection de valores por moeda ----------
    let colValores
    try {
      colValores = app.findCollectionByNameOrId('contratos_valores')
    } catch (_) {
      colValores = null
    }

    if (!colValores) {
      colValores = new Collection({
        name: 'contratos_valores',
        type: 'base',
        listRule: "@request.auth.id != ''",
        viewRule: "@request.auth.id != ''",
        createRule:
          "@request.auth.id != '' && (@request.auth.role = 'operador' || @request.auth.role = 'admin')",
        updateRule:
          "@request.auth.id != '' && (@request.auth.role = 'operador' || @request.auth.role = 'admin')",
        deleteRule: null, // valor de contrato não se apaga: corrige-se
        fields: [
          {
            name: 'contrato_id',
            type: 'relation',
            collectionId: 'pbc_3710136708',
            required: true,
            maxSelect: 1,
          },
          {
            name: 'moeda',
            type: 'select',
            required: true,
            // as 4 primeiras são as reais; as outras, previsão sem custo
            values: ['USD', 'EUR', 'BRL', 'GBP', 'CNY', 'JPY'],
            maxSelect: 1,
          },
          { name: 'valor', type: 'number', required: true },
          { name: 'preco_unitario', type: 'number' },
          // só uma linha por contrato pode ser a principal
          { name: 'principal', type: 'bool' },
          // taxa para converter em BRL; vazia até o fechamento do câmbio
          { name: 'taxa_para_brl', type: 'number' },
          { name: 'observacao', type: 'text', max: 300 },
          { name: 'created', type: 'autodate', onCreate: true, onUpdate: false },
          { name: 'updated', type: 'autodate', onCreate: true, onUpdate: true },
        ],
        indexes: [
          // a mesma moeda não se repete no mesmo contrato — é a regra que
          // impede o total dobrar sem ninguém ver
          'CREATE UNIQUE INDEX idx_contrato_valor_moeda ON contratos_valores (contrato_id, moeda)',
          'CREATE INDEX idx_contrato_valor_contrato ON contratos_valores (contrato_id)',
        ],
      })
      app.save(colValores)
    }

    // ---------- contratos: campos do formulário de cadastro ----------
    const col = app.findCollectionByNameOrId('contratos')
    const existe = (nome) => {
      const campos = col.fields || []
      for (let i = 0; i < campos.length; i++) if (campos[i].name === nome) return true
      return false
    }
    const adicionar = (campo) => {
      if (!existe(campo.name)) col.fields.add(new Field(campo))
    }

    // o cadastro precisa destes para não depender da planilha
    adicionar({ name: 'codigo_cliente_omie', type: 'number' })
    adicionar({ name: 'processo_etapa', type: 'text', max: 64 }) // recebido/analisado/aprovado
    adicionar({ name: 'analisado_por', type: 'text', max: 120 })
    adicionar({ name: 'analisado_em', type: 'date' })
    adicionar({ name: 'aprovado_por', type: 'text', max: 120 })
    adicionar({ name: 'aprovado_em', type: 'date' })
    adicionar({ name: 'enviado_producao_em', type: 'date' })
    adicionar({ name: 'observacao_aprovacao', type: 'text', max: 500 })

    app.save(col)

    // ---------- guarda-corpo ----------
    const depois = app.findCollectionByNameOrId('contratos_valores')
    const nomes = (depois.fields || []).map((f) => f.name)
    if (nomes.indexOf('moeda') < 0 || nomes.indexOf('valor') < 0) {
      throw new Error('contratos_valores não tem os campos de moeda/valor — o formulário quebraria')
    }
  },
  (app) => {
    try {
      app.delete(app.findCollectionByNameOrId('contratos_valores'))
    } catch (_) {}
    try {
      const col = app.findCollectionByNameOrId('contratos')
      const remover = [
        'codigo_cliente_omie',
        'processo_etapa',
        'analisado_por',
        'analisado_em',
        'aprovado_por',
        'aprovado_em',
        'enviado_producao_em',
        'observacao_aprovacao',
      ]
      col.fields = (col.fields || []).filter((f) => remover.indexOf(f.name) < 0)
      app.save(col)
    } catch (_) {}
  },
)
