// F2 — FATURAMENTO: o pedido do Omie reencontra o contrato.
//
// POST /backend/v1/faturamento/reconciliar
//
// O QUE ESTE HOOK FAZ
//
// O contrato nasce AQUI; o pedido nasce no Omie no faturamento. O elo é o
// código que o financeiro digita no "Nº do Pedido do Cliente" — que a ingestão
// guarda em `pedidos.contrato_codigo`.
//
// A ingestão já tenta casar pelo código exato. Este hook faz o que ela NÃO
// pode: olhar o catálogo inteiro e decidir quando há ambiguidade. O caso real
// que motiva tudo: o financeiro digita o código da MÃE num contrato que foi
// desdobrado em 4 filhos. O código existe, casa perfeitamente — e faturar na
// mãe perde o vínculo com o filho que produziu. A resposta honesta é
// "ambíguo", com os filhos listados, para um humano dizer qual.
//
// A lógica pura está em `faturamento.ts` (88 provas). Este arquivo é a porta.
//
// GARANTIAS:
//  1. Confirmação humana NUNCA é sobrescrita pelo recálculo.
//  2. Não cria contrato. Código desconhecido vira pendência, não dado novo.
//  3. Não escolhe entre candidatos. Ambiguidade fica ambígua.
routerAdd(
  'POST',
  '/backend/v1/faturamento/reconciliar',
  (e) => {
    const auth = e.auth
    const role = auth ? auth.getString('role') : ''
    if (role !== 'operador' && role !== 'admin') {
      if (auth) $app.logger().warn('faturamento: acesso negado', 'ator', auth.id, 'papel', role)
      return e.forbiddenError('Acesso restrito a operadores autorizados.')
    }

    // ---- normalização (espelha normalizarContrato/omie6.ts) ----
    const norm = (v) =>
      String(v == null ? '' : v)
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toUpperCase()
        .trim()
        .replace(/\s+/g, '')

    const num = (v) => {
      if (v == null) return null
      if (typeof v === 'number') return isFinite(v) ? v : null
      const s = String(v).trim()
      if (!s) return null
      const limpo = s.indexOf(',') >= 0 ? s.replace(/\./g, '').replace(',', '.') : s
      const n = Number(limpo)
      return isFinite(n) ? n : null
    }

    const arred = (v, casas) => {
      const f = Math.pow(10, casas)
      return Math.round(v * f) / f
    }

    // ---- catálogo de contratos ----
    const contratos = $app.findRecordsByFilter('contratos', '', 'codigo', 2000, 0)
    const catalogo = []
    const porId = {}
    for (let i = 0; i < contratos.length; i++) {
      const c = contratos[i]
      const maeId = c.getString('contrato_mae_id')
      let maeCodigo = null
      if (maeId && porId[maeId]) maeCodigo = porId[maeId].codigo
      const registro = {
        id: c.id,
        codigo: c.getString('codigo'),
        maeId: maeId || null,
        maeCodigo: maeCodigo,
        cliente: c.getString('cliente'),
        m3: num(c.get('m3_contrato')),
        cancelado: !!c.getString('cancelado_em'),
      }
      catalogo.push(registro)
      porId[c.id] = registro
    }
    // segunda passada: mães resolvem o codigo do filho que veio antes na ordem
    for (const c of catalogo) {
      if (c.maeId && porId[c.maeId]) c.maeCodigo = porId[c.maeId].codigo
    }

    // ---- casamento (espelha casarContrato/faturamento.ts) ----
    const casar = (bruto) => {
      const cod = String(bruto == null ? '' : bruto).trim()
      if (!cod) {
        return {
          estado: 'vazio',
          motivo:
            'o pedido está sem "Nº do Pedido do Cliente" — sem ele não há como saber a qual contrato pertence',
        }
      }
      const alvo = norm(cod)

      // 0. é uma mãe com filho ativo? ambíguo ANTES da igualdade exata
      const comoMae = catalogo.filter((c) => !c.maeId && norm(c.codigo) === alvo)
      for (const m of comoMae) {
        const filhosAtivos = catalogo.filter(
          (c) => c.maeId && c.maeCodigo && norm(c.maeCodigo) === norm(m.codigo) && !c.cancelado,
        )
        if (filhosAtivos.length > 0) {
          return {
            estado: 'ambiguo',
            motivo:
              '"' +
              cod +
              '" é o contrato MÃE e tem ' +
              filhosAtivos.length +
              ' filho(s) ativo(s). ' +
              'Faturar na mãe não diz qual filho produziu — informe o código do filho',
            candidatos: filhosAtivos.map((c) => c.codigo),
          }
        }
      }

      // 1. igualdade exata
      const exatos = catalogo.filter((c) => norm(c.codigo) === alvo)
      if (exatos.length === 1) {
        return { estado: 'unico', contrato: exatos[0] }
      }
      if (exatos.length > 1) {
        return {
          estado: 'ambiguo',
          motivo:
            'o código "' +
            cod +
            '" existe em ' +
            exatos.length +
            ' contratos — corrija a duplicidade',
          candidatos: exatos.map((c) => c.codigo),
        }
      }

      // 2. é a mãe sem filho ativo
      if (comoMae.length === 1) {
        return { estado: 'unico', contrato: comoMae[0] }
      }

      return {
        estado: 'nao_encontrado',
        motivo:
          'nenhum contrato com o código "' +
          cod +
          '" — provável erro de digitação, ou o contrato não foi cadastrado aqui',
      }
    }

    // ---- notas por pedido ----
    const notas = $app.findRecordsByFilter('notas_fiscais', '', 'numero_nf', 5000, 0)
    const notasPorPedido = {}
    for (const n of notas) {
      const pid = n.getString('pedido_id')
      if (!pid) continue
      if (!notasPorPedido[pid]) notasPorPedido[pid] = []
      notasPorPedido[pid].push(n)
    }

    const pedidos = $app.findRecordsByFilter('pedidos', '', 'codigo_pedido', 3000, 0)
    const relatorio = {
      total: pedidos.length,
      unico: 0,
      ambiguo: 0,
      nao_encontrado: 0,
      vazio: 0,
      confirmados_preservados: 0,
      atualizados: 0,
      criados: 0,
      pendentes: [],
    }

    for (const p of pedidos) {
      const codigo = p.getString('contrato_codigo')
      const resultado = casar(codigo)

      // ---- confirmação humana é intocável ----
      const confirmadoPor = p.getString('contrato_confirmado_por')
      if (confirmadoPor) {
        relatorio.confirmados_preservados++
        // só atualiza a MEDIÇÃO, nunca o vínculo
        let volume = 0
        const lista = notasPorPedido[p.id] || []
        for (const n of lista) {
          const st = String(n.getString('status') || 'emitida').toLowerCase()
          if (st === 'cancelada' || st === 'denegada') continue
          const v = num(n.get('volume'))
          if (v != null && v > 0) volume += v
        }
        try {
          p.set('volume_faturado', arred(volume, 3))
          p.set('volume_faturado_calculado', new Date().toISOString().replace('T', ' '))
          p.set('notas_count', lista.length)
          $app.save(p)
          relatorio.atualizados++
        } catch (err) {
          relatorio.pendentes.push({
            pedido: p.id,
            motivo: 'falha ao gravar medição: ' + String(err).slice(0, 120),
          })
        }
        continue
      }

      // ---- casamento normal ----
      if (resultado.estado === 'unico') {
        relatorio.unico++
        const contrato = resultado.contrato
        let volume = 0
        const lista = notasPorPedido[p.id] || []
        let canceladas = 0
        for (const n of lista) {
          const st = String(n.getString('status') || 'emitida').toLowerCase()
          if (st === 'cancelada' || st === 'denegada') {
            canceladas++
            continue
          }
          const v = num(n.get('volume'))
          if (v != null && v > 0) volume += v
        }

        try {
          p.set('contrato_id', contrato.id)
          const ehFilho = !!contrato.maeId
          if (ehFilho) {
            p.set('contrato_filho_id', contrato.id)
          } else {
            p.set('contrato_filho_id', '')
          }
          p.set('casamento_estado', 'unico')
          p.set('casamento_motivo', '')
          p.set('volume_faturado', arred(volume, 3))
          p.set('volume_faturado_calculado', new Date().toISOString().replace('T', ' '))
          p.set('notas_count', lista.length)
          $app.save(p)
          relatorio.atualizados++
          if (canceladas > 0) {
            relatorio.pendentes.push({
              pedido: p.id,
              motivo: canceladas + ' nota(s) cancelada(s)/denegada(s) não entram no volume',
            })
          }
        } catch (err) {
          relatorio.pendentes.push({
            pedido: p.id,
            motivo: 'falha ao gravar: ' + String(err).slice(0, 120),
          })
        }
        continue
      }

      // ---- pendência: grava o ESTADO, nunca um vínculo inventado ----
      relatorio[resultado.estado] = (relatorio[resultado.estado] || 0) + 1
      try {
        p.set('casamento_estado', resultado.estado)
        p.set('casamento_motivo', String(resultado.motivo || '').slice(0, 500))
        // contrato_id NÃO é tocado: se havia um vínculo, ele fica; se não, fica vazio
        $app.save(p)
        relatorio.atualizados++
      } catch (err) {
        relatorio.pendentes.push({
          pedido: p.id,
          motivo: 'falha ao gravar pendência: ' + String(err).slice(0, 120),
        })
      }

      // a fila de divergências: só abre uma por pedido, e reaproveita a aberta
      try {
        const origem =
          resultado.estado === 'ambiguo'
            ? 'contrato_ambiguo'
            : resultado.estado === 'vazio'
              ? 'pedido_sem_contrato'
              : 'pedido_sem_contrato'
        const existentes = $app.findRecordsByFilter(
          'divergencias',
          'origem = "' + origem + '" && referencia = "' + p.id + '" && estado = "aberta"',
          '',
          1,
          0,
        )
        if (existentes.length === 0) {
          const d = new Record($app.findCollectionByNameOrId('divergencias'))
          d.set('origem', origem)
          d.set('referencia', p.id)
          d.set('descricao', 'Pedido ' + p.getString('codigo_pedido') + ': ' + resultado.motivo)
          d.set('estado', 'aberta')
          $app.save(d)
        }
      } catch (err) {
        relatorio.pendentes.push({
          pedido: p.id,
          motivo: 'falha ao abrir divergência: ' + String(err).slice(0, 120),
        })
      }
    }

    return e.json(200, { ok: true, relatorio: relatorio })
  },
  $apis.requireAuth(),
)
