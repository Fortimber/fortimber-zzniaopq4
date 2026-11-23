// F2-T40 — detecção de divergências ao fim de cada execução (SPEC-F2-12)
//
// POST /backend/v1/divergencias/detectar
//
// POR QUE UMA ROTA E NÃO UM GATILHO DE COLLECTION
//
// Divergência é o resultado de comparar o estado INTEIRO depois de uma carga,
// não de olhar um registro que acabou de nascer. Um gatilho por registro não
// vê "este pedido não casou com nenhum contrato" — vê só que o pedido existe.
// Por isso a detecção roda por invocação, no fim da execução.
//
// OS SEIS TIPOS E O QUE CADA UM QUER DIZER
//
//   1. pedido_sem_contrato — pedido do Omie que não achou contrato e não foi
//      arquivado. É o trabalho da fila de faturamento.
//   2. contrato_ambiguo — o pedido casaria com mais de um contrato e a margem
//      de confiança não separa. Não é erro: é decisão humana pendente.
//   3. volume_excedido — a soma das notas ligadas passa do volume contratado.
//      Passar é permitido (tolerância), mas alguém precisa saber.
//   4. contrato_sem_volume — contrato ativo sem volume: saldo não calculável.
//      Fica invisível na lista se ninguém contar.
//   5. fonte_atrasada — fonte integrada cujo último sucesso passou da janela.
//   6. nota_sem_pedido — nota do Omie sem vínculo com pedido. A maioria nunca
//      vai ligar (34% das notas têm nIdPedido na origem), então este tipo é
//      sempre informativo, nunca dá para exigir resolução.
//
// IDEMPOTÊNCIA: rodar duas vezes não duplica. A chave é (origem, referencia):
// se já existe divergência aberta com a mesma referência, não cria outra. Sem
// isso a fila viraria uma parede de repetições e ninguém a usaria.
routerAdd(
  'POST',
  '/backend/v1/divergencias/detectar',
  (e) => {
    const auth = e.auth
    const role = auth ? auth.getString('role') : ''
    if (role !== 'operador' && role !== 'admin') {
      return e.forbiddenError('Acesso restrito a operadores autorizados.')
    }

    const col = $app.findCollectionByNameOrId('divergencias')
    const criadas = {}
    const abertasPorChave = {}

    // índice do que já está aberto, para não duplicar
    let existentes = []
    try {
      existentes = $app.findRecordsByFilter(
        'divergencias',
        'estado != "resolvida" && estado != "ignorada"',
        '',
        5000,
        0,
      )
    } catch (err) {
      existentes = []
    }
    for (const r of existentes) {
      abertasPorChave[r.getString('origem') + '::' + r.getString('referencia')] = r.id
    }

    const registrar = (origem, referencia, descricao, valor) => {
      const chave = origem + '::' + referencia
      if (abertasPorChave[chave]) return false // já existe aberta
      try {
        const rec = new Record(col)
        rec.set('origem', origem)
        rec.set('referencia', referencia)
        rec.set('descricao', descricao)
        rec.set('estado', 'aberta')
        if (valor != null) rec.set('valor_envolvido', valor)
        $app.save(rec)
        abertasPorChave[chave] = rec.id
        criadas[origem] = (criadas[origem] || 0) + 1
        return true
      } catch (err) {
        return false
      }
    }

    // ---------------------------------------------------------------
    // 1 + 2. Pedidos sem contrato e pedidos ambíguos
    // ---------------------------------------------------------------
    let pedidos = []
    try {
      pedidos = $app.findRecordsByFilter(
        'pedidos',
        'contrato_id = "" && contrato_confirmado_por = "" && sugestao_rejeitada_em = ""',
        '-codigo_pedido',
        5000,
        0,
      )
    } catch (err) {
      pedidos = []
    }

    for (const p of pedidos) {
      const num = String(p.get('numero_pedido') || p.get('codigo_pedido') || '')
      const temSugestao = String(p.getString('sugestao_contrato_id') || '') !== ''
      const score = p.get('sugestao_score')
      const cli = p.getString('cliente_nome')
      if (temSugestao && score != null && score < 0.9) {
        registrar(
          'contrato_ambiguo',
          'pedido:' + num,
          'Pedido ' +
            num +
            ' (' +
            cli +
            ') tem sugestão fraca (' +
            Math.round(score * 100) +
            '%) — precisa de escolha humana',
          p.get('valor_total'),
        )
      } else if (!temSugestao) {
        registrar(
          'pedido_sem_contrato',
          'pedido:' + num,
          'Pedido ' + num + ' (' + cli + ') não encontrou contrato compatível',
          p.get('valor_total'),
        )
      }
    }

    // ---------------------------------------------------------------
    // 3. Volume excedido: notas ligadas passam do contratado
    // ---------------------------------------------------------------
    let contratos = []
    try {
      contratos = $app.findRecordsByFilter('contratos', 'cancelado_em = ""', '', 2000, 0)
    } catch (err) {
      contratos = []
    }

    for (const c of contratos) {
      const m3 = c.get('m3_contrato')
      if (m3 == null || m3 <= 0) continue
      let somaNotas = 0
      let temNota = false
      try {
        const itens = $app.findRecordsByFilter('contratos_itens', 'contrato_id = {:c}', '', 1, 0, {
          c: c.id,
        })
        if (itens.length === 0) {
          // sem item: o volume faturado vem das notas ligadas aos pedidos
          const peds = $app.findRecordsByFilter('pedidos', 'contrato_id = {:c}', '', 200, 0, {
            c: c.id,
          })
          for (const p of peds) {
            try {
              const nfs = $app.findRecordsByFilter(
                'notas_fiscais',
                'pedido_id = {:p} && status != "cancelada"',
                '',
                200,
                0,
                { p: p.id },
              )
              for (const n of nfs) {
                const v = n.get('volume')
                if (v != null && v > 0) {
                  somaNotas += v
                  temNota = true
                }
              }
            } catch (err) {
              /* sem notas */
            }
          }
        }
      } catch (err) {
        /* sem itens */
      }

      if (temNota && somaNotas > m3 * 1.02) {
        registrar(
          'volume_excedido',
          'contrato:' + c.getString('codigo'),
          'Contrato ' +
            c.getString('codigo') +
            ': ' +
            Math.round(somaNotas * 1000) / 1000 +
            ' m³ faturados contra ' +
            m3 +
            ' m³ contratados (+' +
            Math.round(((somaNotas - m3) / m3) * 1000) / 10 +
            '%)',
          somaNotas - m3,
        )
      }
    }

    // ---------------------------------------------------------------
    // 4. Contrato ativo sem volume — saldo não calculável
    // ---------------------------------------------------------------
    for (const c of contratos) {
      const m3 = c.get('m3_contrato')
      if (m3 == null || m3 <= 0) {
        registrar(
          'fonte_ausente',
          'contrato-sem-volume:' + c.getString('codigo'),
          'Contrato ' +
            c.getString('codigo') +
            ' (' +
            c.getString('cliente') +
            ') sem volume informado — saldo não calculável',
          null,
        )
      }
    }

    // ---------------------------------------------------------------
    // 5. Fonte atrasada — último sucesso fora da janela
    // ---------------------------------------------------------------
    let fontes = []
    try {
      fontes = $app.findRecordsByFilter('fontes', 'situacao = "integrada"', '', 50, 0)
    } catch (err) {
      fontes = []
    }
    const agora = new Date()
    for (const f of fontes) {
      const ultimo = f.getString('ultimo_sucesso')
      if (!ultimo) {
        registrar(
          'fonte_ausente',
          'fonte-sem-sucesso:' + f.getString('nome'),
          'Fonte ' + f.getString('nome') + ' está integrada mas nunca registrou sucesso',
          null,
        )
        continue
      }
      const t = Date.parse(ultimo.replace(' ', 'T'))
      if (isFinite(t)) {
        const dias = Math.floor((agora.getTime() - t) / 86400000)
        if (dias > 7) {
          registrar(
            'fonte_ausente',
            'fonte-atrasada:' + f.getString('nome'),
            'Fonte ' + f.getString('nome') + ' sem sucesso há ' + dias + ' dias',
            null,
          )
        }
      }
    }

    // ---------------------------------------------------------------
    // 6. Nota sem pedido — informativo, nunca exigível
    // ---------------------------------------------------------------
    let semPedido = 0
    try {
      semPedido = $app.countRecords('notas_fiscais', 'pedido_id = ""')
    } catch (err) {
      semPedido = 0
    }
    if (semPedido > 0) {
      registrar(
        'nota_sem_pedido',
        'notas-sem-pedido:total',
        semPedido +
          ' nota(s) sem vínculo com pedido. A maioria não tem nIdPedido na origem (Omie) e nunca vai ligar — este item é informativo.',
        semPedido,
      )
    }

    const total = Object.keys(criadas).reduce((s, k) => s + criadas[k], 0)
    $app.logger().info('divergencias: detecção concluída', 'ator', auth.id, 'criadas', total)

    return e.json(200, { ok: true, criadas: criadas, total_novas: total })
  },
  $apis.requireAuth(),
)
