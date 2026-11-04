// F2 — Passo 2b (SPEC-F2-01 v6): deixa os dados de demonstração COERENTES com
// o modelo novo.
//
// Por que existe: a 0015 mudou o esquema, mas os dados antigos ficaram no
// formato da v5 (observações como "certificado fitossanitario - contrato
// FX-001", projetos sem escopo, nenhum vínculo despesa→NF). Uma tela que mostra
// dado incoerente é pior que uma tela vazia: ensina errado.
//
// Aqui os dados passam a refletir o processo REAL, tirado dos prints do Omie:
//   - projeto de receita: 1.1.5 Venda Exportação (codProj do pedido)
//   - projeto de despesa: EXPORT Fretes Containers, EXPORT Despachante, …
//   - observação da despesa: "NF 4978 GUILLEMETTE"
//   - contrato em numero_pedido_cliente: TP-12223-BC
//
// O vínculo despesa→NF é criado como SUGERIDO (nunca confirmado por migration:
// confirmação é ato humano, com nome e data).
migrate(
  (app) => {
    // =====================================================================
    // 0. Corrige o enum de `estado` de despesa_notas.
    // A 0015 criou o campo sem `sem_vinculo`, mas o núcleo (omie6.ts) tem 5
    // estados: sugerido, confirmado, divergente, indeterminado e sem_vinculo.
    // Um estado que existe no código e não existe no banco viraria erro em
    // runtime — melhor consertar aqui, onde a lacuna aparece.
    // (A 0015 também foi corrigida, para instalações novas já nascerem certas.)
    // =====================================================================
    try {
      const vinCol0 = app.findCollectionByNameOrId('despesa_notas')
      const campoEstado = vinCol0.fields.getByName('estado')
      if (campoEstado) {
        const valores = ['sugerido', 'confirmado', 'divergente', 'indeterminado', 'sem_vinculo']
        campoEstado.values = valores
        app.save(vinCol0)
      }
    } catch (e) {
      $app.logger().warn('0016: não foi possível ajustar o enum de estado', 'erro', String(e))
    }

    // =====================================================================
    // 1. Backfill do escopo dos projetos (os dois namespaces do Omie)
    // =====================================================================
    const projCol = app.findCollectionByNameOrId('projetos_omie')
    for (const p of app.findRecordsByFilter('projetos_omie', '', '', 500, 0)) {
      const nome = p.getString('nome') || ''
      const up = nome
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toUpperCase()
      let escopo = ''
      if (/^EXPORT\b/.test(up) || up.indexOf('DESPESAS DIVERSAS') >= 0) escopo = 'despesa'
      else if (/^\d+(\.\d+)+\s/.test(nome)) escopo = 'receita'
      if (escopo && !p.getString('escopo')) {
        p.set('escopo', escopo)
        app.save(p)
      }
    }

    // Projetos que o print do Omie mostra (receita e despesa, listas distintas)
    const projetosSeed = [
      { codigo: 1105, nome: '1.1.5 Venda Exportação', escopo: 'receita' },
      { codigo: 1101, nome: '1.1.1 Venda Madeira Serrada', escopo: 'receita' },
      { codigo: 1104, nome: '1.1.4 Venda Resíduos (lenha, serragem, casca)', escopo: 'receita' },
      { codigo: 9101, nome: 'EXPORT Despachante', escopo: 'despesa' },
      { codigo: 9102, nome: 'EXPORT Fretes Containers', escopo: 'despesa' },
      { codigo: 9103, nome: 'EXPORT Scanner', escopo: 'despesa' },
      { codigo: 9104, nome: 'EXPORT Taxas Locais', escopo: 'despesa' },
      { codigo: 9105, nome: 'EXPORT Taxa CITES (Ibama)', escopo: 'despesa' },
      { codigo: 9106, nome: 'EXPORT Certificado de Origem', escopo: 'despesa' },
      { codigo: 9107, nome: 'EXPORT Expurgo/Fumigação', escopo: 'despesa' },
    ]
    for (const seed of projetosSeed) {
      let existe = null
      try {
        existe = app.findFirstRecordByFilter('projetos_omie', 'codigo = {:c} && escopo = {:e}', {
          c: seed.codigo,
          e: seed.escopo,
        })
      } catch (_) {
        existe = null
      }
      // código pode já existir no outro escopo: a identidade é (escopo, codigo)
      if (!existe) {
        const r = new Record(projCol)
        r.set('codigo', seed.codigo)
        r.set('cod_int', 'ADE-' + seed.codigo)
        r.set('nome', seed.nome)
        r.set('escopo', seed.escopo)
        try {
          app.save(r)
        } catch (_) {
          /* colisão de cod_int: já existe */
        }
      }
    }

    // =====================================================================
    // 2. Contrato de demonstração no formato real (TP-12223-BC)
    // =====================================================================
    let contratoId = ''
    try {
      contratoId = app.findFirstRecordByFilter('contratos', 'codigo = "TP-12223-BC"').id
    } catch (_) {
      const col = app.findCollectionByNameOrId('contratos')
      const c = new Record(col)
      c.set('codigo', 'TP-12223-BC')
      c.set('sistema_origem', 'adapta')
      c.set('id_externo', 'TP-12223-BC')
      c.set('empresa_filial', 'Fortimber Matriz')
      c.set('numero_contrato', 'TP-12223-BC')
      c.set('mercado', 'internacional')
      c.set('cliente', 'GUILLEMETTE')
      c.set('trade', 'GUILLEMETTE')
      c.set('estado_registro', 'vigente')
      c.set('moeda', 'USD')
      c.set('preco_unitario', 0)
      c.set('revisao', 1)
      c.set('observacao', 'Contrato de demonstração — formato real (numero_pedido_cliente)')
      app.save(c)
      contratoId = c.id
    }

    // =====================================================================
    // 3. Pedido real: contrato em numero_pedido_cliente, linha no codProj
    // =====================================================================
    const pedidoCol = app.findCollectionByNameOrId('pedidos')
    let pedido = null
    try {
      pedido = app.findFirstRecordByFilter('pedidos', 'codigo_pedido = 1001 && sequencial = ""')
    } catch (_) {
      pedido = null
    }
    if (!pedido) pedido = new Record(pedidoCol)
    pedido.set('codigo_pedido', 1001)
    pedido.set('sequencial', '')
    pedido.set('numero_pedido', '78367')
    pedido.set('contrato_codigo', 'TP-12223-BC')
    pedido.set('linha_negocio', '1.1.5 Venda Exportação')
    pedido.set('categoria_receita', '1.1 Vendas de Madeira')
    pedido.set('etapa', '50')
    pedido.set('status_pedido', 'FATURADO')
    pedido.set('faturado', true)
    pedido.set('valor_total', 24150.5)
    pedido.set('cliente_nome', 'GUILLEMETTE')
    pedido.set('cliente_codigo', 880011)
    if (contratoId) pedido.set('contrato_id', contratoId)
    app.save(pedido)

    // pedido PARCIAL (prova que a identidade é pedido+sequencial)
    let pedidoParcial = null
    try {
      pedidoParcial = app.findFirstRecordByFilter(
        'pedidos',
        'codigo_pedido = 1001 && sequencial = "2"',
      )
    } catch (_) {
      pedidoParcial = null
    }
    if (!pedidoParcial) pedidoParcial = new Record(pedidoCol)
    pedidoParcial.set('codigo_pedido', 1001)
    pedidoParcial.set('sequencial', '2')
    pedidoParcial.set('numero_pedido', '78368')
    pedidoParcial.set('contrato_codigo', 'TP-12223-BC')
    pedidoParcial.set('linha_negocio', '1.1.5 Venda Exportação')
    pedidoParcial.set('categoria_receita', '1.1 Vendas de Madeira')
    pedidoParcial.set('etapa', '50')
    pedidoParcial.set('status_pedido', 'FATURADO')
    pedidoParcial.set('faturado', true)
    pedidoParcial.set('valor_total', 9000)
    pedidoParcial.set('cliente_nome', 'GUILLEMETTE')
    if (contratoId) pedidoParcial.set('contrato_id', contratoId)
    app.save(pedidoParcial)

    // =====================================================================
    // 4. NFs: uma por pedido/parcial, com número, série e chave
    // =====================================================================
    const nfCol = app.findCollectionByNameOrId('notas_fiscais')
    for (const nf of app.findRecordsByFilter('notas_fiscais', '', '', 200, 0)) {
      try {
        app.delete(nf)
      } catch (_) {}
    }

    const notasSeed = [
      { nIdNF: 9001, numero: '4978', serie: '1', valor: 12000, pedido: pedido, seq: '', dia: '10' },
      {
        nIdNF: 9002,
        numero: '5209',
        serie: '1',
        valor: 3150.5,
        pedido: pedido,
        seq: '',
        dia: '18',
      },
      {
        nIdNF: 9003,
        numero: '5210',
        serie: '1',
        valor: 9000,
        pedido: pedidoParcial,
        seq: '2',
        dia: '22',
      },
    ]
    const idPorNumero = {}
    notasSeed.forEach((s, i) => {
      const nf = new Record(nfCol)
      nf.set('n_id_nf', s.nIdNF)
      nf.set('numero_nf', s.numero)
      nf.set('serie', s.serie)
      nf.set('valor', s.valor)
      nf.set('valor_liquido', s.valor)
      nf.set('data_emissao', '2026-09-' + s.dia + ' 00:00:00.000Z')
      nf.set('status', 'emitida')
      nf.set('pedido_id', s.pedido.id)
      nf.set('sequencial', s.seq)
      nf.set('pedido_numero', s.pedido.getString('numero_pedido'))
      nf.set('contrato_codigo', 'TP-12223-BC')
      nf.set('linha_negocio', '1.1.5 Venda Exportação')
      if (contratoId) nf.set('contrato_id', contratoId)
      // Chave de acesso de 44 dígitos, fictícia mas ÚNICA POR CONSTRUÇÃO:
      // 30 dígitos fixos (UF/ano/CNPJ/modelo/série) + 14 dígitos que variam
      // com o índice. Não depende de sorte nem de recorte de string.
      const prefixo = '352609123456780001995500100000' // 30 dígitos
      const sufixo = String(10000000000000 + i) // 14 dígitos
      nf.set('chave_nfe', prefixo + sufixo)
      app.save(nf)
      idPorNumero[s.numero] = nf.id
    })

    // =====================================================================
    // 5. Despesas no formato REAL (observação com NF + importador)
    // =====================================================================
    const despCol = app.findCollectionByNameOrId('despesas')
    for (const d of app.findRecordsByFilter('despesas', '', '', 200, 0)) {
      try {
        app.delete(d)
      } catch (_) {}
    }

    const despesasSeed = [
      {
        omie: 8800001,
        integ: '',
        valor: 1850,
        venc: '2026-09-25',
        status: 'pago',
        tipoProjeto: 'EXPORT Taxas Locais',
        categoria: 'Despesas com Exportação',
        fornecedor: 991001,
        obs: 'NF 4978 GUILLEMETTE',
      },
      {
        omie: 8800002,
        integ: '',
        valor: 640,
        venc: '2026-09-28',
        status: 'emaberto',
        tipoProjeto: 'EXPORT Scanner',
        categoria: 'Despesas com Exportação',
        fornecedor: 991002,
        obs: 'NF 4978 GUILLEMETTE',
      },
      {
        omie: 8800003,
        integ: '',
        valor: 300,
        venc: '2026-09-25',
        status: 'pago',
        tipoProjeto: 'EXPORT Certificado de Origem',
        categoria: 'Despesas com Exportação',
        fornecedor: 991003,
        obs: 'NFS 5209 5210 GUILLEMETTE',
      },
      {
        omie: 8800004,
        integ: '',
        valor: 12000,
        venc: '2026-09-30',
        status: 'emaberto',
        tipoProjeto: 'EXPORT Fretes Containers',
        categoria: 'Despesas com Exportação',
        fornecedor: 991004,
        obs: 'FRETE SEMANAL EMBARQUES EXPORTACAO MATRIZ - NF 4978 GUILLEMETTE; NF 5209 5210',
      },
      {
        omie: 8800005,
        integ: '',
        valor: 2400,
        venc: '2026-10-05',
        status: 'emaberto',
        tipoProjeto: 'EXPORT Despachante',
        categoria: 'Despesas com Exportação',
        fornecedor: 991005,
        obs: 'FAT 76/2026 GUILLEMETTE', // FATURA: não é NF → indeterminado
      },
      {
        omie: 8800006,
        integ: '',
        valor: 900,
        venc: '2026-10-08',
        status: 'atrasado',
        tipoProjeto: 'EXPORT Expurgo/Fumigação',
        categoria: 'Despesas com Exportação',
        fornecedor: 991006,
        obs: 'servico avulso sem referencia', // SEM_VINCULO declarado
      },
    ]

    const despesaIds = []
    for (const d of despesasSeed) {
      const r = new Record(despCol)
      r.set('codigo_lancamento_omie', d.omie)
      r.set('codigo_lancamento_integracao', d.integ)
      r.set('valor', d.valor)
      r.set('vencimento', d.venc + ' 00:00:00.000Z')
      r.set('status', d.status)
      r.set('tipo_projeto_despesa', d.tipoProjeto)
      r.set('categoria_omie', d.categoria)
      r.set('fornecedor_omie', d.fornecedor)
      r.set('observacao_original', d.obs)
      app.save(r)
      despesaIds.push(r)
    }

    // =====================================================================
    // 6. Vínculos despesa↔NF — como SUGERIDO (a confirmação é humana)
    // =====================================================================
    const vinCol = app.findCollectionByNameOrId('despesa_notas')
    for (const v of app.findRecordsByFilter('despesa_notas', '', '', 200, 0)) {
      try {
        app.delete(v)
      } catch (_) {}
    }

    // leitura mínima da observação (mesma regra do núcleo omie6.ts)
    function lerNFs(obs) {
      const t = String(obs || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toUpperCase()
      const achadas = []
      const re = /(?:NFS|NFE|NF)\s*[:.]?\s*([0-9]{3,9})\b/g
      let m
      while ((m = re.exec(t)) !== null) {
        const n = parseInt(m[1], 10)
        if (achadas.indexOf(n) < 0) achadas.push(n)
        const janela = t.slice(m.index + m[0].length, m.index + m[0].length + 30)
        const reSolto = /(?<![\d/])([0-9]{3,9})(?![\d/])/g
        let m2
        while ((m2 = reSolto.exec(janela)) !== null) {
          const n2 = parseInt(m2[1], 10)
          if (n2 >= 100 && achadas.indexOf(n2) < 0) achadas.push(n2)
        }
      }
      return achadas
    }

    let criados = 0
    for (const despesa of despesaIds) {
      const obs = despesa.getString('observacao_original')
      const nfs = lerNFs(obs)
      const up = String(obs).toUpperCase()

      if (nfs.length === 0) {
        // indeterminado (fatura) ou sem vínculo declarado
        const soFatura = /\bFAT\b/.test(up) && !/\bNF/.test(up)
        const v = new Record(vinCol)
        v.set('despesa_id', despesa.id)
        v.set('estado', soFatura ? 'indeterminado' : 'sem_vinculo')
        v.set('criterio', 'texto')
        v.set('trecho', String(obs).slice(0, 300))
        v.set(
          'motivo',
          soFatura
            ? 'cita apenas FATURA (não é nota fiscal) — precisa de conferência'
            : 'observação sem número de nota fiscal',
        )
        app.save(v)
        criados++
        continue
      }

      for (const numero of nfs) {
        const nfId = idPorNumero[String(numero)]
        const v = new Record(vinCol)
        v.set('despesa_id', despesa.id)
        v.set('numero_nf_citado', numero)
        v.set('criterio', 'texto')
        v.set('trecho', String(obs).slice(0, 300))
        if (nfId) {
          v.set('nota_fiscal_id', nfId)
          v.set('estado', 'sugerido') // ← nunca 'confirmado' por migration
        } else {
          v.set('estado', 'divergente')
          v.set(
            'motivo',
            'NF ' + numero + ' citada na observação não existe entre as notas conhecidas',
          )
        }
        app.save(v)
        criados++
      }
    }
  },
  (app) => {
    for (const nome of ['despesa_notas']) {
      try {
        app.delete(app.findCollectionByNameOrId(nome))
      } catch (_) {}
    }
  },
)
